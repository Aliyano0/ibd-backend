/**
 * Authentication Service
 * Handles user registration, login, email verification, password reset
 */

import bcrypt from "bcryptjs";
import crypto, { randomUUID } from "crypto";
import { prisma } from "@config/database.js";
import { generateTokenPair } from "@config/jwt.js";
import {
  BadRequestError,
  UnauthorizedError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from "@utils/errors.js";
import type { AuthUser } from "@/src/types/express.js";
import type { User } from "@prisma/client";
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
} from "@services/email.service.js";
import {
  validateEmailForRegistration,
  isSuspiciousName,
  isSuspiciousPhoneNumber,
} from "@utils/emailValidation.js";
import { hashToken } from "@utils/token-hash.js";
import { setCachedSessionLive } from "@utils/auth-user-cache.js";
import { hasOtherActiveAdmin } from "@services/last-admin.service.js";
import { revokeUserTokens } from "@services/token-revocation.service.js";

const BCRYPT_ROUNDS = 12;
const SESSION_LIFETIME = 7 * 24 * 60 * 60 * 1000; // 7 days
const VERIFICATION_TOKEN_EXPIRY = 24 * 60 * 60 * 1000; // 24 hours
const PASSWORD_RESET_TOKEN_EXPIRY = 60 * 60 * 1000; // 1 hour
// Spec 053 §4 / owner decision 2: the IP + email limiter is the first stop, so a
// shared IP cannot let one person lock another account after five wrong guesses.
const MAX_FAILED_LOGIN_ATTEMPTS = 10;
const ACCOUNT_LOCKOUT_DURATION = 15 * 60 * 1000; // 15 minutes
const PASSWORD_HISTORY_LIMIT = 3;
const VERIFICATION_EMAIL_RATE_LIMIT = 3; // per hour
const PASSWORD_RESET_RATE_LIMIT = 5; // per day

interface RegisterData {
  email: string;
  password: string;
  fullName: string;
  phoneNumber?: string | undefined;
}

interface LoginData {
  email: string;
  password: string;
}

/**
 * Generate a secure random token with HMAC signature
 * Format: {token}.{timestamp}.{signature}
 * @returns Token string in format: token.timestamp.signature
 */
const generateSecureToken = (): string => {
  const token = crypto.randomBytes(32).toString("hex");
  const timestamp = Date.now().toString();
  const signature = crypto
    .createHmac("sha256", process.env.JWT_SECRET!)
    .update(`${token}:${timestamp}`)
    .digest("hex");

  return `${token}.${timestamp}.${signature}`;
};

/**
 * Verify token signature and format
 * @param tokenString - Token string in format: token.timestamp.signature
 * @returns True if signature is valid, false otherwise
 */
const verifyTokenSignature = (tokenString: string): boolean => {
  try {
    const parts = tokenString.split(".");
    if (parts.length !== 3) {
      return false;
    }

    const [token, timestamp, signature] = parts;
    if (!token || !timestamp || !signature) {
      return false;
    }

    const expectedSignature = crypto
      .createHmac("sha256", process.env.JWT_SECRET!)
      .update(`${token}:${timestamp}`)
      .digest("hex");

    // Use timing-safe comparison to prevent timing attacks
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
  } catch {
    return false;
  }
};

/**
 * Check if user can send verification email (rate limiting)
 * Limits: 3 emails per hour per email address
 */
const canSendVerificationEmail = async (email: string): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

  const recentTokens = await prisma.verificationToken.count({
    where: {
      user: { email: email.toLowerCase() },
      createdAt: { gte: oneHourAgo },
    },
  });

  if (recentTokens >= VERIFICATION_EMAIL_RATE_LIMIT) {
    throw new BadRequestError(
      `Too many verification emails requested. Please try again in an hour.`,
    );
  }
};

/**
 * Check if user can send password reset email (rate limiting)
 * Limits: 5 emails per day per email address
 */
const canSendPasswordResetEmail = async (email: string): Promise<void> => {
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const recentTokens = await prisma.passwordResetToken.count({
    where: {
      user: { email: email.toLowerCase() },
      createdAt: { gte: oneDayAgo },
    },
  });

  if (recentTokens >= PASSWORD_RESET_RATE_LIMIT) {
    throw new BadRequestError(`Too many password reset requests. Please try again tomorrow.`);
  }
};

/**
 * Hash password with bcrypt
 */
const hashPassword = async (password: string): Promise<string> => {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
};

/**
 * Compare password with hash
 */
const comparePassword = async (password: string, hash: string): Promise<boolean> => {
  return bcrypt.compare(password, hash);
};

/**
 * Check if password was used before (last 3 passwords)
 */
const isPasswordReused = async (userId: string, newPassword: string): Promise<boolean> => {
  const passwordHistory = await prisma.passwordHistory.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: PASSWORD_HISTORY_LIMIT,
  });

  for (const record of passwordHistory) {
    const isMatch = await comparePassword(newPassword, record.password);
    if (isMatch) {
      return true;
    }
  }

  return false;
};

/**
 * Add password to history
 */
const addToPasswordHistory = async (userId: string, passwordHash: string): Promise<void> => {
  await prisma.passwordHistory.create({
    data: {
      userId,
      password: passwordHash,
    },
  });

  // Keep only last 3 passwords
  const allHistory = await prisma.passwordHistory.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
  });

  if (allHistory.length > PASSWORD_HISTORY_LIMIT) {
    const toDelete = allHistory.slice(PASSWORD_HISTORY_LIMIT);
    await prisma.passwordHistory.deleteMany({
      where: {
        id: {
          in: toDelete.map((h: { id: string }) => h.id),
        },
      },
    });
  }
};

/**
 * Register a new user
 */
export const register = async (data: RegisterData) => {
  const { email, password, fullName, phoneNumber } = data;

  // Bot protection: Validate email domain
  const emailValidation = validateEmailForRegistration(email);
  if (!emailValidation.valid) {
    throw new BadRequestError(emailValidation.reason || "Invalid email address");
  }

  // Bot protection: Validate full name
  if (isSuspiciousName(fullName)) {
    throw new BadRequestError("Please provide a valid name");
  }

  // Bot protection: Validate phone number
  if (phoneNumber && isSuspiciousPhoneNumber(phoneNumber)) {
    throw new BadRequestError("Please provide a valid phone number");
  }

  // Check if user already exists
  const existingUser = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
  });

  if (existingUser) {
    // If user exists but not verified, check rate limit before allowing resend
    if (!existingUser.emailVerified) {
      await canSendVerificationEmail(email);
    }
    throw new ConflictError("User with this email already exists");
  }

  // Hash password
  const passwordHash = await hashPassword(password);

  // Create user
  const user = await prisma.user.create({
    data: {
      email: email.toLowerCase(),
      password: passwordHash,
      fullName,
      phoneNumber: phoneNumber || null,
      emailVerified: false,
      role: "USER",
    },
  });

  // Add to password history
  await addToPasswordHistory(user.id, passwordHash);

  // Generate verification token
  const verificationToken = generateSecureToken();
  const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_EXPIRY);

  await prisma.verificationToken.create({
    data: {
      userId: user.id,
      token: hashToken(verificationToken),
      expiresAt,
    },
  });

  // Send verification email
  await sendVerificationEmail(user.email, verificationToken);

  return {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      emailVerified: user.emailVerified,
    },
    message: "Registration successful. Please check your email to verify your account.",
  };
};

/**
 * Verify email with token
 */
export const verifyEmail = async (token: string) => {
  // Verify token signature first (prevents tampered tokens from hitting database)
  if (!verifyTokenSignature(token)) {
    throw new BadRequestError("Invalid verification token");
  }

  // Extract the actual token part (before first dot) for database lookup
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0]) {
    throw new BadRequestError("Invalid verification token");
  }
  const tokenPart: string = parts[0];

  // Find valid verification token
  // Spec 053 §3: new rows store a SHA-256 hash; pre-deploy rows still hold the
  // raw `token.timestamp.signature` value and are found by its first part.
  const verificationToken = await prisma.verificationToken.findFirst({
    where: {
      OR: [{ token: hashToken(token) }, { token: { startsWith: tokenPart } }],
    },
    include: { user: true },
  });

  if (!verificationToken) {
    throw new BadRequestError("Invalid or expired verification token");
  }

  // Check if token expired
  if (verificationToken.expiresAt < new Date()) {
    await prisma.verificationToken.delete({
      where: { id: verificationToken.id },
    });
    throw new BadRequestError("Verification token has expired. Please request a new one.");
  }

  // Update user email verification status
  const updatedUser = await prisma.user.update({
    where: { id: verificationToken.userId },
    data: { emailVerified: true },
  });

  // Delete used token (token invalidation - prevents reuse)
  await prisma.verificationToken.delete({
    where: { id: verificationToken.id },
  });

  // Send welcome email
  await sendWelcomeEmail(updatedUser.email, updatedUser.fullName);

  return {
    message: "Email verified successfully. You can now log in.",
  };
};

/**
 * Resend verification email
 */
export const resendVerificationEmail = async (email: string) => {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  if (user.emailVerified) {
    throw new BadRequestError("Email is already verified");
  }

  // Check rate limit before proceeding
  await canSendVerificationEmail(email);

  // Delete only expired verification tokens (keep recent ones for rate limiting)
  await prisma.verificationToken.deleteMany({
    where: {
      userId: user.id,
      expiresAt: { lt: new Date() },
    },
  });

  // Generate new verification token
  const verificationToken = generateSecureToken();
  const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_EXPIRY);

  await prisma.verificationToken.create({
    data: {
      userId: user.id,
      token: hashToken(verificationToken),
      expiresAt,
    },
  });

  // Send verification email
  await sendVerificationEmail(user.email, verificationToken);

  return {
    message: "Verification email sent. Please check your inbox.",
  };
};

/**
 * Start a signed-in session: every sign-in, by password or by Google, comes through here (spec 061 B3).
 * Spec 053 §3: the raw refresh token goes only to the client; the session stores its hash.
 */
export const startSession = async (
  user: Pick<User, "id" | "email" | "role" | "tokenVersion">,
): Promise<{ accessToken: string; refreshToken: string }> => {
  const sessionId = randomUUID(); // in the access token too, so logging out ends it (spec 071)
  const authUser: AuthUser = {
    id: user.id,
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion,
    sessionId,
  };
  const tokens = generateTokenPair(authUser);
  await prisma.session.create({
    data: {
      id: sessionId,
      userId: user.id,
      refreshToken: null,
      refreshTokenHash: hashToken(tokens.refreshToken),
      expiresAt: new Date(Date.now() + SESSION_LIFETIME),
    },
  });
  return tokens;
};

/**
 * Login user
 */
export const login = async (data: LoginData) => {
  const { email, password } = data;

  // Find user
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
  });

  if (!user) {
    throw new UnauthorizedError("Invalid email or password");
  }

  // Check if user registered via Google OAuth (no password set)
  if (!user.password) {
    throw new UnauthorizedError(
      'This account was created using Google Sign-In. Please use "Sign in with Google" to log in.',
    );
  }

  // Check if account is locked
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const remainingTime = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    throw new UnauthorizedError(
      `Account is locked due to too many failed login attempts. Please try again in ${remainingTime} minutes.`,
    );
  }

  // Verify password
  const isPasswordValid = await comparePassword(password, user.password);

  if (!isPasswordValid) {
    // Increment failed login attempts
    const failedAttempts = user.failedLoginAttempts + 1;
    const updateData: { failedLoginAttempts: number; lockedUntil?: Date } = {
      failedLoginAttempts: failedAttempts,
    };

    // Lock account if max attempts reached
    if (failedAttempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
      updateData.lockedUntil = new Date(Date.now() + ACCOUNT_LOCKOUT_DURATION);
    }

    await prisma.user.update({
      where: { id: user.id },
      data: updateData,
    });

    if (failedAttempts >= MAX_FAILED_LOGIN_ATTEMPTS) {
      throw new UnauthorizedError(
        "Account locked due to too many failed login attempts. Please try again in 15 minutes.",
      );
    }

    throw new UnauthorizedError("Invalid email or password");
  }

  // Check if email is verified (skip in development for testing)
  if (!user.emailVerified && process.env.NODE_ENV !== "development") {
    throw new UnauthorizedError("Please verify your email before logging in");
  }

  // Check if account is active
  if (!user.isActive) {
    throw new UnauthorizedError("Account is deactivated. Please contact support.");
  }

  // Reset failed login attempts
  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });

  const { accessToken, refreshToken } = await startSession(user);

  return {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    },
    accessToken,
    refreshToken,
  };
};

/**
 * Refresh access token
 */
export const refreshAccessToken = async (refreshToken: string) => {
  // Spec 053 §3: look up by hash first, then by the plain column for sessions made before the deploy.
  const session = await prisma.session.findFirst({
    where: {
      OR: [{ refreshTokenHash: hashToken(refreshToken) }, { refreshToken }],
    },
    include: { user: true },
  });

  if (!session) {
    throw new UnauthorizedError("Invalid refresh token");
  }

  // Check if token expired
  if (session.expiresAt < new Date()) {
    await prisma.session.delete({
      where: { id: session.id },
    });
    throw new UnauthorizedError("Refresh token has expired. Please log in again.");
  }

  // Check if user is still active
  if (!session.user.isActive) {
    throw new UnauthorizedError("Account is deactivated");
  }

  // Generate new access token
  const authUser: AuthUser = {
    id: session.user.id,
    email: session.user.email,
    role: session.user.role,
    tokenVersion: session.user.tokenVersion,
    sessionId: session.id,
  };

  const { accessToken } = generateTokenPair(authUser);

  return {
    accessToken,
  };
};

/**
 * Logout of one device: its refresh token and its access tokens stop working (spec 071)
 */
export const logout = async (refreshToken: string) => {
  const ended = await prisma.session.findMany({
    where: {
      OR: [{ refreshTokenHash: hashToken(refreshToken) }, { refreshToken }],
    },
    select: { id: true },
  });
  const ids = ended.map((session) => session.id);
  await prisma.session.deleteMany({ where: { id: { in: ids } } });
  // The access tokens of this login stop now, not when they run out (spec 071)
  ids.forEach((id) => setCachedSessionLive(id, false));

  return {
    message: "Logged out successfully",
  };
};

/**
 * Logout from all devices
 */
export const logoutAll = async (userId: string) => {
  await revokeUserTokens(userId);

  return {
    message: "Logged out from all devices successfully",
  };
};

/**
 * Request password reset
 */
export const requestPasswordReset = async (email: string) => {
  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
  });

  // Don't reveal if user exists or not (security best practice)
  if (!user) {
    return {
      message: "If an account exists with this email, a password reset link has been sent.",
    };
  }

  // Check rate limit (only for existing users to prevent email enumeration)
  await canSendPasswordResetEmail(email);

  // Delete only expired password reset tokens (keep recent ones for rate limiting)
  await prisma.passwordResetToken.deleteMany({
    where: {
      userId: user.id,
      expiresAt: { lt: new Date() },
    },
  });

  // Generate reset token
  const resetToken = generateSecureToken();
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TOKEN_EXPIRY);

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      token: hashToken(resetToken),
      expiresAt,
    },
  });

  // Send password reset email
  await sendPasswordResetEmail(user.email, resetToken);

  return {
    message: "If an account exists with this email, a password reset link has been sent.",
  };
};

/**
 * Reset password with token
 */
export const resetPassword = async (token: string, newPassword: string) => {
  // Verify token signature first (prevents tampered tokens from hitting database)
  if (!verifyTokenSignature(token)) {
    throw new BadRequestError("Invalid reset token");
  }

  // Extract the actual token part (before first dot) for database lookup
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0]) {
    throw new BadRequestError("Invalid reset token");
  }
  const tokenPart: string = parts[0];

  // Find valid reset token
  // Spec 053 §3: new rows store a hash; old rows are found by the raw token's first part.
  const resetToken = await prisma.passwordResetToken.findFirst({
    where: {
      OR: [{ token: hashToken(token) }, { token: { startsWith: tokenPart } }],
    },
    include: { user: true },
  });

  if (!resetToken) {
    throw new BadRequestError("Invalid or expired reset token");
  }

  // Check if token expired
  if (resetToken.expiresAt < new Date()) {
    await prisma.passwordResetToken.delete({
      where: { id: resetToken.id },
    });
    throw new BadRequestError("Reset token has expired. Please request a new one.");
  }

  // Check if password was used before
  const isReused = await isPasswordReused(resetToken.userId, newPassword);
  if (isReused) {
    throw new BadRequestError("Cannot reuse any of your last 3 passwords");
  }

  // Hash new password
  const passwordHash = await hashPassword(newPassword);

  // Update user password
  await prisma.user.update({
    where: { id: resetToken.userId },
    data: {
      password: passwordHash,
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });

  // Add to password history
  await addToPasswordHistory(resetToken.userId, passwordHash);

  // Delete used token (token invalidation - prevents reuse)
  await prisma.passwordResetToken.delete({
    where: { id: resetToken.id },
  });

  // Spec 053 §3: end every login, including access tokens still inside their 15 minutes.
  await revokeUserTokens(resetToken.userId);

  return {
    message: "Password reset successfully. Please log in with your new password.",
  };
};

/**
 * Change password (for authenticated users)
 */
export const changePassword = async (
  userId: string,
  currentPassword: string,
  newPassword: string,
) => {
  // Get user
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  // Check if user registered via OAuth (no password)
  if (!user.password) {
    throw new BadRequestError(
      "Cannot change password for OAuth accounts. Your account was created using Google Sign-In.",
    );
  }

  // Verify current password
  const isPasswordValid = await comparePassword(currentPassword, user.password);
  if (!isPasswordValid) {
    throw new UnauthorizedError("Current password is incorrect");
  }

  // Check if password was used before
  const isReused = await isPasswordReused(userId, newPassword);
  if (isReused) {
    throw new BadRequestError("Cannot reuse any of your last 3 passwords");
  }

  // Hash new password
  const passwordHash = await hashPassword(newPassword);

  // Update user password
  await prisma.user.update({
    where: { id: userId },
    data: { password: passwordHash },
  });

  // Add to password history
  await addToPasswordHistory(userId, passwordHash);

  // Spec 053 §3 / owner decision 2: a password change signs out every device,
  // including the current one. The storefront sends the person back to login.
  await revokeUserTokens(userId);

  return {
    message: "Password changed successfully",
  };
};

/**
 * Delete user account (soft delete)
 * Sets isActive to false to preserve order history and data integrity
 */
export const deleteAccount = async (userId: string, password?: string) => {
  // Get user
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      orders: true,
    },
  });

  if (!user) {
    throw new NotFoundError("User not found");
  }

  // If user has a password (not OAuth), verify it
  if (user.password && password) {
    const isPasswordValid = await comparePassword(password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedError("Password is incorrect");
    }
  } else if (user.password && !password) {
    throw new BadRequestError("Password is required to delete your account");
  }

  // Soft delete: set isActive to false
  await prisma.$transaction(async (tx) => {
    // The same rule as for demoting and deactivating: the shop always keeps an admin (spec 071)
    if (user.role === "ADMIN" && !(await hasOtherActiveAdmin(tx, userId))) {
      throw new ForbiddenError(
        "You are the only admin. Make someone else an admin before you delete this account.",
      );
    }
    await tx.user.update({
      where: { id: userId },
      data: { isActive: false },
    });
  });

  // Invalidate every login, not just the refresh sessions.
  await revokeUserTokens(userId);

  return {
    message: "Account deleted successfully",
    ordersCount: user.orders.length,
  };
};
