/**
 * Authentication Service
 * Handles user registration, login, email verification, password reset
 */

import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from '@config/database.js';
import { generateTokenPair } from '@config/jwt.js';
import {
  BadRequestError,
  UnauthorizedError,
  ConflictError,
  NotFoundError,
} from '@utils/errors.js';
import type { AuthUser } from '@/src/types/express.js';
import {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendWelcomeEmail,
} from '@services/email.service.js';

const BCRYPT_ROUNDS = 12;
const VERIFICATION_TOKEN_EXPIRY = 24 * 60 * 60 * 1000; // 24 hours
const PASSWORD_RESET_TOKEN_EXPIRY = 60 * 60 * 1000; // 1 hour
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const ACCOUNT_LOCKOUT_DURATION = 15 * 60 * 1000; // 15 minutes
const PASSWORD_HISTORY_LIMIT = 3;

interface RegisterData {
  email: string;
  password: string;
  fullName: string;
  phoneNumber?: string;
}

interface LoginData {
  email: string;
  password: string;
}

/**
 * Generate a secure random token
 */
const generateSecureToken = (): string => {
  return crypto.randomBytes(32).toString('hex');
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
    orderBy: { createdAt: 'desc' },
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
    orderBy: { createdAt: 'desc' },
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

  // Check if user already exists
  const existingUser = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
  });

  if (existingUser) {
    throw new ConflictError('User with this email already exists');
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
      role: 'USER',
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
      token: verificationToken,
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
    message: 'Registration successful. Please check your email to verify your account.',
  };
};

/**
 * Verify email with token
 */
export const verifyEmail = async (token: string) => {
  // Find valid verification token
  const verificationToken = await prisma.verificationToken.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!verificationToken) {
    throw new BadRequestError('Invalid or expired verification token');
  }

  // Check if token expired
  if (verificationToken.expiresAt < new Date()) {
    await prisma.verificationToken.delete({
      where: { id: verificationToken.id },
    });
    throw new BadRequestError('Verification token has expired. Please request a new one.');
  }

  // Update user email verification status
  const updatedUser = await prisma.user.update({
    where: { id: verificationToken.userId },
    data: { emailVerified: true },
  });

  // Delete used token
  await prisma.verificationToken.delete({
    where: { id: verificationToken.id },
  });

  // Send welcome email
  await sendWelcomeEmail(updatedUser.email, updatedUser.fullName);

  return {
    message: 'Email verified successfully. You can now log in.',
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
    throw new NotFoundError('User not found');
  }

  if (user.emailVerified) {
    throw new BadRequestError('Email is already verified');
  }

  // Delete existing verification tokens
  await prisma.verificationToken.deleteMany({
    where: { userId: user.id },
  });

  // Generate new verification token
  const verificationToken = generateSecureToken();
  const expiresAt = new Date(Date.now() + VERIFICATION_TOKEN_EXPIRY);

  await prisma.verificationToken.create({
    data: {
      userId: user.id,
      token: verificationToken,
      expiresAt,
    },
  });

  // Send verification email
  await sendVerificationEmail(user.email, verificationToken);

  return {
    message: 'Verification email sent. Please check your inbox.',
  };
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
    throw new UnauthorizedError('Invalid email or password');
  }

  // Check if user registered via Google OAuth (no password set)
  if (!user.password) {
    throw new UnauthorizedError(
      'This account was created using Google Sign-In. Please use "Sign in with Google" to log in.'
    );
  }

  // Check if account is locked
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const remainingTime = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
    throw new UnauthorizedError(
      `Account is locked due to too many failed login attempts. Please try again in ${remainingTime} minutes.`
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
        'Account locked due to too many failed login attempts. Please try again in 15 minutes.'
      );
    }

    throw new UnauthorizedError('Invalid email or password');
  }

  // Check if email is verified (skip in development for testing)
  if (!user.emailVerified && process.env.NODE_ENV !== 'development') {
    throw new UnauthorizedError('Please verify your email before logging in');
  }

  // Check if account is active
  if (!user.isActive) {
    throw new UnauthorizedError('Account is deactivated. Please contact support.');
  }

  // Reset failed login attempts
  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });

  // Generate tokens
  const authUser: AuthUser = {
    id: user.id,
    email: user.email,
    role: user.role,
  };

  const { accessToken, refreshToken } = generateTokenPair(authUser);

  // Store refresh token in database
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
  await prisma.session.create({
    data: {
      userId: user.id,
      refreshToken,
      expiresAt,
    },
  });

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
  // Find session with refresh token
  const session = await prisma.session.findUnique({
    where: { refreshToken },
    include: { user: true },
  });

  if (!session) {
    throw new UnauthorizedError('Invalid refresh token');
  }

  // Check if token expired
  if (session.expiresAt < new Date()) {
    await prisma.session.delete({
      where: { id: session.id },
    });
    throw new UnauthorizedError('Refresh token has expired. Please log in again.');
  }

  // Check if user is still active
  if (!session.user.isActive) {
    throw new UnauthorizedError('Account is deactivated');
  }

  // Generate new access token
  const authUser: AuthUser = {
    id: session.user.id,
    email: session.user.email,
    role: session.user.role,
  };

  const { accessToken } = generateTokenPair(authUser);

  return {
    accessToken,
  };
};

/**
 * Logout (invalidate refresh token)
 */
export const logout = async (refreshToken: string) => {
  await prisma.session.deleteMany({
    where: { refreshToken },
  });

  return {
    message: 'Logged out successfully',
  };
};

/**
 * Logout from all devices
 */
export const logoutAll = async (userId: string) => {
  await prisma.session.deleteMany({
    where: { userId },
  });

  return {
    message: 'Logged out from all devices successfully',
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
      message: 'If an account exists with this email, a password reset link has been sent.',
    };
  }

  // Delete existing password reset tokens
  await prisma.passwordResetToken.deleteMany({
    where: { userId: user.id },
  });

  // Generate reset token
  const resetToken = generateSecureToken();
  const expiresAt = new Date(Date.now() + PASSWORD_RESET_TOKEN_EXPIRY);

  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      token: resetToken,
      expiresAt,
    },
  });

  // Send password reset email
  await sendPasswordResetEmail(user.email, resetToken);

  return {
    message: 'If an account exists with this email, a password reset link has been sent.',
  };
};

/**
 * Reset password with token
 */
export const resetPassword = async (token: string, newPassword: string) => {
  // Find valid reset token
  const resetToken = await prisma.passwordResetToken.findUnique({
    where: { token },
    include: { user: true },
  });

  if (!resetToken) {
    throw new BadRequestError('Invalid or expired reset token');
  }

  // Check if token expired
  if (resetToken.expiresAt < new Date()) {
    await prisma.passwordResetToken.delete({
      where: { id: resetToken.id },
    });
    throw new BadRequestError('Reset token has expired. Please request a new one.');
  }

  // Check if password was used before
  const isReused = await isPasswordReused(resetToken.userId, newPassword);
  if (isReused) {
    throw new BadRequestError('Cannot reuse any of your last 3 passwords');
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

  // Delete used token
  await prisma.passwordResetToken.delete({
    where: { id: resetToken.id },
  });

  // Invalidate all sessions (logout from all devices)
  await prisma.session.deleteMany({
    where: { userId: resetToken.userId },
  });

  return {
    message: 'Password reset successfully. Please log in with your new password.',
  };
};

/**
 * Change password (for authenticated users)
 */
export const changePassword = async (
  userId: string,
  currentPassword: string,
  newPassword: string
) => {
  // Get user
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new NotFoundError('User not found');
  }

  // Check if user registered via OAuth (no password)
  if (!user.password) {
    throw new BadRequestError(
      'Cannot change password for OAuth accounts. Your account was created using Google Sign-In.'
    );
  }

  // Verify current password
  const isPasswordValid = await comparePassword(currentPassword, user.password);
  if (!isPasswordValid) {
    throw new UnauthorizedError('Current password is incorrect');
  }

  // Check if password was used before
  const isReused = await isPasswordReused(userId, newPassword);
  if (isReused) {
    throw new BadRequestError('Cannot reuse any of your last 3 passwords');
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

  // Invalidate all other sessions (keep current session)
  // This would require passing the current refresh token to exclude it
  // For now, we'll keep all sessions active

  return {
    message: 'Password changed successfully',
  };
};
