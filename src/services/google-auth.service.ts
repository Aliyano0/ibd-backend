import { google } from "googleapis";
import { prisma } from "@config/database.js";
import { generateTokenPair } from "@config/jwt.js";
import { InternalServerError, BadRequestError, ForbiddenError } from "@utils/errors.js";
import type { User, Prisma } from "@prisma/client";
import type { AuthUser } from "@/src/types/express.js";
import type { GoogleAuthOptions } from "../types/common.js";
import { hashToken } from "@utils/token-hash.js";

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

  return new google.auth.OAuth2(clientId, clientSecret, callbackUrl);
};

/**
 * Generate Google OAuth authorization URL
 * @param returnTo - URL to redirect user after successful login
 * @returns Authorization URL
 */
export const getAuthorizationUrl = (returnTo?: string): string => {
  const oauth2Client = getOAuth2Client();

  // State parameter to remember where user came from
  const authUrlOptions: GoogleAuthOptions = {
    access_type: "offline",
    scope: [
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
    ],
  };

  // Add state only if returnTo is provided
  if (returnTo) {
    authUrlOptions.state = Buffer.from(returnTo).toString("base64");
  }

  const authUrl = oauth2Client.generateAuthUrl(authUrlOptions);

  return authUrl;
};

/**
 * Handle Google OAuth callback
 * @param code - Authorization code from Google
 * @param state - State parameter (encoded returnTo URL)
 * @returns User data and JWT tokens
 */
export const handleGoogleCallback = async (
  code: string,
  state?: string,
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
  const oauth2 = google.oauth2({ version: "v2", auth: oauth2Client });
  const { data: googleProfile } = await oauth2.userinfo.get();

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

  // Decode returnTo URL from state
  const returnTo = state ? Buffer.from(state, "base64").toString("utf-8") : "/";

  // Remove password from response
  const { password: _, ...userWithoutPassword } = user;

  return {
    user: userWithoutPassword,
    accessToken,
    refreshToken,
    returnTo,
  };
};
