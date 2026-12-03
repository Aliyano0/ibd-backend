import { randomBytes, timingSafeEqual } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { prisma } from "@config/database.js";
import { generateTokenPair } from "@config/jwt.js";
import { InternalServerError, BadRequestError, ForbiddenError } from "@utils/errors.js";
import type { User, Prisma } from "@prisma/client";
import type { AuthUser } from "@/src/types/express.js";
import type { GoogleAuthOptions } from "../types/common.js";
import { hashToken } from "@utils/token-hash.js";

/**
 * Spec 060: Google sign-in uses `google-auth-library` directly. The `googleapis` package (204 MB, type
 * definitions for every Google API) was imported only for this flow and made the TypeScript build need more
 * memory than a 2 GB server has.
 */
export const GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo";

/** The fields of Google's v2 userinfo answer this flow reads. */
interface GoogleUserInfo {
  id?: string | null;
  email?: string | null;
  verified_email?: boolean | null;
  name?: string | null;
  picture?: string | null;
}

// Initialize OAuth2 client
const getOAuth2Client = () => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const callbackUrl = process.env.GOOGLE_CALLBACK_URL;

  if (!clientId || !clientSecret || !callbackUrl) {
    throw new InternalServerError(
      "Google OAuth is not configured. Please set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_CALLBACK_URL",
    );
  }

  return new OAuth2Client({ clientId, clientSecret, redirectUri: callbackUrl });
};

/**
 * Spec 059 (D-04): sign-in `state` = base64url JSON `{ n: nonce, r: returnTo }`. The controller also puts the nonce
 * in an HttpOnly cookie, and the callback accepts Google's answer only when both match, so an attacker cannot sign a
 * victim's browser into the attacker's account with a crafted callback link (login CSRF).
 */
export const OAUTH_STATE_COOKIE = "oauth_state";

/** 32 random bytes, base64url (43 characters). */
export const newOAuthNonce = (): string => randomBytes(32).toString("base64url");

/** Only a path on the storefront: anything else (another site, `//host`) becomes "/". */
export const safeReturnPath = (value: unknown): string => {
  if (typeof value !== "string") return "/";
  const v = value.trim();
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused here
  if (!v.startsWith("/") || v.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(v)) return "/";
  return v.slice(0, 512);
};

export const encodeOAuthState = (nonce: string, returnTo: string): string =>
  Buffer.from(JSON.stringify({ n: nonce, r: returnTo })).toString("base64url");

/** The return path from a state whose nonce matches the cookie, or null when it does not. */
export const verifyOAuthState = (state: unknown, cookieNonce: unknown): string | null => {
  if (typeof state !== "string" || typeof cookieNonce !== "string" || cookieNonce.length < 32) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(state, "base64url").toString("utf-8"));
  } catch {
    return null;
  }
  const { n, r } = (parsed ?? {}) as { n?: unknown; r?: unknown };
  if (typeof n !== "string" || n.length !== cookieNonce.length) return null;
  if (!timingSafeEqual(Buffer.from(n), Buffer.from(cookieNonce))) return null;
  return safeReturnPath(r);
};

/**
 * Generate Google OAuth authorization URL
 * @param state - From `encodeOAuthState` (nonce + return path)
 * @returns Authorization URL
 */
export const getAuthorizationUrl = (state: string): string => {
  const oauth2Client = getOAuth2Client();

  const authUrlOptions: GoogleAuthOptions = {
    access_type: "offline",
    scope: [
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
    ],
    state,
  };

  return oauth2Client.generateAuthUrl(authUrlOptions);
};

/**
 * Handle Google OAuth callback
 * @param code - Authorization code from Google
 * @param returnTo - Return path already checked against the state cookie (verifyOAuthState)
 * @returns User data and JWT tokens
 */
export const handleGoogleCallback = async (
  code: string,
  returnTo: string,
): Promise<{
  user: Omit<User, "password">;
  accessToken: string;
  refreshToken: string;
  returnTo: string;
}> => {
  const oauth2Client = getOAuth2Client();

  // Exchange authorization code for tokens
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);

  // Fetch user profile from Google
  // Spec 060: the same endpoint `googleapis`' oauth2.userinfo.get() called, through google-auth-library alone.
  const { data: googleProfile } = await oauth2Client.request<GoogleUserInfo>({
    url: GOOGLE_USERINFO_URL,
  });

  if (!googleProfile.email) {
    throw new BadRequestError("Failed to retrieve email from Google");
  }

  if (!googleProfile.id) {
    throw new BadRequestError("Failed to retrieve user ID from Google");
  }

  // Find or create user
  let user = await prisma.user.findUnique({
    where: { email: googleProfile.email },
  });

  if (user) {
    // User exists - link Google account if not already linked
    if (!user.googleId) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          googleId: googleProfile.id,
          emailVerified: true, // Auto-verify email for Google users
          // Update profile picture only if user hasn't set their own
          profilePicture: user.profilePicture || googleProfile.picture || null,
        },
      });
    }
  } else {
    // Create new user with Google account
    const newUserData: Prisma.UserCreateInput = {
      email: googleProfile.email,
      googleId: googleProfile.id,
      fullName: (googleProfile.name || googleProfile.email.split("@")[0]) as string,
      emailVerified: true, // Auto-verify email for Google users
      role: "USER",
      isActive: true,
    };

    // Add profile picture only if available
    if (googleProfile.picture) {
      newUserData.profilePicture = googleProfile.picture;
    }

    user = await prisma.user.create({
      data: newUserData,
    });
  }

  if (!user.isActive) {
    throw new ForbiddenError("Your account has been deactivated. Please contact support.");
  }

  // Generate JWT tokens
  const authUser: AuthUser = {
    id: user.id,
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion,
  };

  const { accessToken, refreshToken } = generateTokenPair(authUser);

  // Store refresh token in database
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
  await prisma.session.create({
    data: {
      userId: user.id,
      refreshToken: null,
      refreshTokenHash: hashToken(refreshToken),
      expiresAt,
    },
  });

  // Remove password from response
  const { password: _, ...userWithoutPassword } = user;

  return {
    user: userWithoutPassword,
    accessToken,
    refreshToken,
    returnTo,
  };
};
