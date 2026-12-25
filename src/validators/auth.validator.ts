/**
 * Authentication Validation Schemas
 * Using Zod for runtime validation
 */

import { z } from "zod";

/**
 * Password validation requirements:
 * - Minimum 8 characters
 * - At least one uppercase letter
 * - At least one lowercase letter
 * - At least one number
 * - At least one special character
 */
export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter")
  .regex(/[0-9]/, "Password must contain at least one number")
  .regex(/[^A-Za-z0-9]/, "Password must contain at least one special character");

/**
 * Email validation
 */
const emailSchema = z.email("Invalid email format");

/**
 * Register validation schema
 */
export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  fullName: z.string().min(2, "Full name must be at least 2 characters").max(100),
  phoneNumber: z.string().optional(),
});

/**
 * Login validation schema
 */
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required"),
  /** Stay signed in for 30 days instead of 7 (spec 071 §6). */
  rememberMe: z.boolean().optional(),
});

/**
 * Verify email validation schema
 */
export const verifyEmailSchema = z.object({
  token: z.string().min(1, "Verification token is required"),
});

/**
 * Request password reset validation schema
 */
export const requestPasswordResetSchema = z.object({
  email: emailSchema,
});

/**
 * Reset password validation schema
 */
export const resetPasswordSchema = z.object({
  token: z.string().min(1, "Reset token is required"),
  password: passwordSchema,
});

/**
 * Refresh token validation schema
 */
export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1, "Refresh token is required"),
});

/** `rotate`: the caller can save a new refresh token and wants one (spec 071 §3). */
export const refreshSessionSchema = refreshTokenSchema.extend({
  rotate: z.boolean().optional().default(false),
});

/**
 * Change password validation schema (for authenticated users)
 */
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: passwordSchema,
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type RequestPasswordResetInput = z.infer<typeof requestPasswordResetSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
/** Spec 065: the one-time code of a Google sign-in (32 random bytes, base64url: 43 characters). */
export const oauthExchangeSchema = z.object({
  code: z.string().min(20, "Code is required").max(100, "Code is too long"),
});

export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;
export type RefreshSessionInput = z.infer<typeof refreshSessionSchema>;
export type OauthExchangeInput = z.infer<typeof oauthExchangeSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** Account deletion. A Google account has no password and sends no body at all. */
export const deleteAccountSchema = z.object({ password: z.string().optional() }).prefault({});

export type DeleteAccountData = z.infer<typeof deleteAccountSchema>;
