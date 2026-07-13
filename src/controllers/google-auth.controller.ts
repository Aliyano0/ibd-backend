/**
 * Google OAuth Controller
 * Handles Google OAuth authentication endpoints
 */

import type { Request, Response, NextFunction } from 'express';
import * as googleAuthService from '@services/google-auth.service.js';
import { BadRequestError } from '@utils/errors.js';

/**
 * GET /api/v1/auth/google/login
 * Initiates Google OAuth flow
 * Query params: returnTo (optional) - URL to redirect after successful login
 */
export const initiateGoogleLogin = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { returnTo } = req.query;
    const authUrl = googleAuthService.getAuthorizationUrl(returnTo as string | undefined);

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
  next: NextFunction
): Promise<void> => {
  try {
    const { code, state, error } = req.query;

    // Handle OAuth errors (user denied access, etc.)
    if (error) {
      // Redirect to frontend login page with error
      const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
      res.redirect(`${frontendUrl}/login?error=oauth_denied`);
      return;
    }

    if (!code || typeof code !== 'string') {
      throw new BadRequestError('Authorization code is required');
    }

    // Exchange code for tokens and get user data
    const result = await googleAuthService.handleGoogleCallback(
      code,
      state as string | undefined
    );

    // Set temporary OAuth cookies (5 min expiry) for frontend to consume
    // These are NOT the final session cookies - NextAuth will manage those
    const isProduction = process.env.NODE_ENV === 'production';
    const tempCookieOptions = {
      httpOnly: false, // Must be readable by client JS
      secure: isProduction,
      sameSite: isProduction ? ('none' as const) : ('lax' as const),
      maxAge: 5 * 60 * 1000, // 5 minutes - short lived temp tokens
      path: '/',
    };

    // Store tokens in temporary OAuth-prefixed cookies
    res.cookie('oauth_temp_accessToken', result.accessToken, tempCookieOptions);
    res.cookie('oauth_temp_refreshToken', result.refreshToken, tempCookieOptions);

    // Store user data as JSON string
    res.cookie('oauth_temp_user', JSON.stringify(result.user), tempCookieOptions);

    // Redirect to frontend callback page
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const callbackUrl = `${frontendUrl}/auth/google/callback?returnTo=${encodeURIComponent(result.returnTo)}`;
    res.redirect(callbackUrl);
  } catch (error) {
    next(error);
  }
};
