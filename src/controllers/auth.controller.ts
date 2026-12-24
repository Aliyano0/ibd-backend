/**
 * Authentication Controller
 * Handles HTTP requests and responses for authentication
 */

import type { Request, Response, NextFunction } from "express";
import * as authService from "@services/auth.service.js";
import { refreshAccessToken } from "@services/session-refresh.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import type {
  ChangePasswordInput,
  LoginInput,
  RefreshSessionInput,
  RefreshTokenInput,
  RegisterInput,
  RequestPasswordResetInput,
  ResetPasswordInput,
  VerifyEmailInput,
  DeleteAccountData,
} from "@validators/auth.validator.js";

/**
 * POST /api/v1/auth/register
 * Register a new user
 */
export const register = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await authService.register(req.body as RegisterInput);
    sendCreated(res, result, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/verify-email
 * Verify email with token
 */
export const verifyEmail = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { token } = req.body as VerifyEmailInput;
    const result = await authService.verifyEmail(token);
    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/resend-verification
 * Resend verification email
 */
export const resendVerificationEmail = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email } = req.body as RequestPasswordResetInput;
    const result = await authService.resendVerificationEmail(email);
    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/login
 * Login user
 */
export const login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const result = await authService.login(req.body as LoginInput);
    sendSuccess(res, result, "Login successful");
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/refresh
 * Refresh access token
 */
export const refreshToken = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { refreshToken, rotate } = req.body as RefreshSessionInput;
    const result = await refreshAccessToken(refreshToken, { rotate });
    sendSuccess(res, result, "Token refreshed successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/logout
 * Logout (invalidate refresh token)
 */
export const logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { refreshToken } = req.body as RefreshTokenInput;
    const result = await authService.logout(refreshToken);
    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/logout-all
 * Logout from all devices
 */
export const logoutAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.id;
    const result = await authService.logoutAll(userId);
    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/request-password-reset
 * Request password reset email
 */
export const requestPasswordReset = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email } = req.body as RequestPasswordResetInput;
    const result = await authService.requestPasswordReset(email);
    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/reset-password
 * Reset password with token
 */
export const resetPassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { token, password } = req.body as ResetPasswordInput;
    const result = await authService.resetPassword(token, password);
    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/v1/auth/change-password
 * Change password (authenticated users)
 */
export const changePassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const { currentPassword, newPassword } = req.body as ChangePasswordInput;
    const result = await authService.changePassword(userId, currentPassword, newPassword);
    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/v1/auth/me
 * Get current user info
 */
export const getCurrentUser = (req: Request, res: Response, next: NextFunction): void => {
  try {
    // User is already attached by auth middleware
    const user = req.user!;
    sendSuccess(res, user, "User info retrieved successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/v1/auth/account
 * Delete user account (soft delete)
 */
export const deleteAccount = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const { password } = req.body as DeleteAccountData;
    const result = await authService.deleteAccount(userId, password);
    sendSuccess(res, null, result.message);
  } catch (error) {
    next(error);
  }
};
