/**
 * Google OAuth Controller
 * Handles Google OAuth authentication endpoints
 */

import type { Request, Response, NextFunction } from "express";
import * as googleAuthService from "@services/google-auth.service.js";
import * as oauthHandoffService from "@services/oauth-handoff.service.js";
import { sendSuccess } from "@utils/response.js";
import type { OauthExchangeInput } from "@validators/auth.validator.js";
import { BadRequestError } from "@utils/errors.js";
import { APP_CONFIG } from "@utils/constants.js";

/** HttpOnly, sent back on Google's top-level GET redirect (SameSite=Lax), only to the Google auth routes. */
const oauthStateCookieOptions = (maxAge = 10 * 60 * 1000) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: `/api/${process.env.API_VERSION || APP_CONFIG.API_VERSION}/auth/google`,
  maxAge,
});

/**
 * GET /api/v1/auth/google/login
 * Initiates Google OAuth flow
 * Query params: returnTo (optional) - URL to redirect after successful login
 */
export const initiateGoogleLogin = (req: Request, res: Response, next: NextFunction): void => {
  try {
    // Spec 059 (D-04): a fresh nonce in an HttpOnly cookie and in `state`; the callback checks they match.
    const nonce = googleAuthService.newOAuthNonce();
    res.cookie(googleAuthService.OAUTH_STATE_COOKIE, nonce, oauthStateCookieOptions());
    const returnTo = googleAuthService.safeReturnPath(req.query.returnTo);
    const authUrl = googleAuthService.getAuthorizationUrl(
      googleAuthService.encodeOAuthState(nonce, returnTo),
    );

    // Redirect user to Google's consent screen
    res.redirect(authUrl);
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/auth/google/callback
 * Handles Google OAuth callback
 * Query params: code (required), state (optional)
 */
export const handleGoogleCallback = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { code, state, error } = req.query;

    // Handle OAuth errors (user denied access, etc.)
    if (error) {
      // Redirect to frontend login page with error
      const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
      res.redirect(`${frontendUrl}/login?error=oauth_denied`);
      return;
    }

    if (!code || typeof code !== "string") {
      throw new BadRequestError("Authorization code is required");
    }

    // Spec 059 (D-04): the answer must belong to a sign-in this browser started. The cookie is single-use.
    const returnTo = googleAuthService.verifyOAuthState(
      state,
      req.cookies?.[googleAuthService.OAUTH_STATE_COOKIE],
    );
    res.clearCookie(googleAuthService.OAUTH_STATE_COOKIE, oauthStateCookieOptions(0));
    if (returnTo === null) {
      const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
      res.redirect(`${frontendUrl}/login?error=oauth_state`);
      return;
    }

    // Exchange code for the Google profile and find or create the user (no session yet)
    const result = await googleAuthService.handleGoogleCallback(code, returnTo);

    // Spec 065: the storefront lives on another host, so it cannot read cookies set here. Send the browser to it with a
    // one-time code; its server trades the code for the session (`POST /auth/oauth/exchange`).
    const handoffCode = await oauthHandoffService.createOAuthHandoff(
      result.user.id,
      result.returnTo,
    );
    const frontendUrl = process.env.FRONTEND_URL || "http://localhost:3000";
    const callbackUrl =
      `${frontendUrl}/auth/google/callback` +
      `?code=${encodeURIComponent(handoffCode)}&returnTo=${encodeURIComponent(result.returnTo)}`;
    res.redirect(callbackUrl);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/oauth/exchange
 * Spec 065: the storefront's server trades the one-time code of a Google sign-in for the session. Under /auth/oauth/,
 * not /auth/google/: the second prefix is exempt from the request signature because browsers go there, and this call
 * must come from the storefront's server only.
 */
export const exchangeOAuthCode = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { code } = req.body as OauthExchangeInput;
    const result = await oauthHandoffService.exchangeOAuthHandoff(code);
    res.set("Cache-Control", "no-store");
    sendSuccess(res, result, "Signed in with Google");
  } catch (error) {
    next(error);
  }
};
