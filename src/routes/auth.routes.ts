/**
 * Authentication Routes
 * All routes related to user authentication
 */

import { Router } from "express";
import * as authController from "@controllers/auth.controller.js";
import * as googleAuthController from "@controllers/google-auth.controller.js";
import { validateBody } from "@middleware/validate.middleware.js";
import { authenticate } from "@middleware/auth.middleware.js";
import { registerRateLimiter, authRateLimiter } from "@middleware/rateLimit.middleware.js";
import {
  changePasswordLimiter,
  loginEmailLimiter,
  loginIpLimiter,
  oauthExchangeLimiter,
  refreshLimiter,
  resetPasswordLimiter,
  verifyEmailLimiter,
} from "@middleware/rateLimiter.js";
import { trackRegistration } from "@middleware/registrationTracking.middleware.js";
import {
  registerSchema,
  loginSchema,
  verifyEmailSchema,
  requestPasswordResetSchema,
  resetPasswordSchema,
  refreshSessionSchema,
  refreshTokenSchema,
  changePasswordSchema,
  deleteAccountSchema,
  oauthExchangeSchema,
} from "@validators/auth.validator.js";

const router = Router();

/**
 * Public routes (no authentication required)
 */

// Google OAuth routes
router.get("/google/login", googleAuthController.initiateGoogleLogin);
router.get("/google/callback", googleAuthController.handleGoogleCallback);
// Spec 065: the storefront's server trades the callback's one-time code for the session. Signed (not under /google/).
router.post(
  "/oauth/exchange",
  validateBody(oauthExchangeSchema),
  oauthExchangeLimiter,
  googleAuthController.exchangeOAuthCode,
);

// Register new user - PROTECTED WITH PATTERN TRACKING AND STRICT RATE LIMITING
router.post(
  "/register",
  trackRegistration,
  registerRateLimiter,
  validateBody(registerSchema),
  authController.register,
);

// Verify email
router.post(
  "/verify-email",
  verifyEmailLimiter,
  validateBody(verifyEmailSchema),
  authController.verifyEmail,
);

// Resend verification email
router.post(
  "/resend-verification",
  authRateLimiter,
  validateBody(requestPasswordResetSchema),
  authController.resendVerificationEmail,
);

// Login
router.post(
  "/login",
  loginEmailLimiter,
  loginIpLimiter,
  validateBody(loginSchema),
  authController.login,
);

// Refresh access token
router.post(
  "/refresh",
  validateBody(refreshSessionSchema),
  refreshLimiter,
  authController.refreshToken,
);

// Request password reset
router.post(
  "/request-password-reset",
  authRateLimiter,
  validateBody(requestPasswordResetSchema),
  authController.requestPasswordReset,
);

// Alias for forgot-password (more intuitive name)
router.post(
  "/forgot-password",
  authRateLimiter,
  validateBody(requestPasswordResetSchema),
  authController.requestPasswordReset,
);

// Reset password
router.post(
  "/reset-password",
  resetPasswordLimiter,
  validateBody(resetPasswordSchema),
  authController.resetPassword,
);

// Logout (doesn't require authentication, just refresh token)
router.post("/logout", validateBody(refreshTokenSchema), authController.logout);

/**
 * Protected routes (authentication required)
 */

// Get current user info
router.get("/me", authenticate, authController.getCurrentUser);

// Change password
router.post(
  "/change-password",
  authenticate,
  changePasswordLimiter,
  validateBody(changePasswordSchema),
  authController.changePassword,
);

// Logout from all devices
router.post("/logout-all", authenticate, authController.logoutAll);

// Delete account (soft delete)
router.delete(
  "/account",
  authenticate,
  validateBody(deleteAccountSchema),
  authController.deleteAccount,
);

export default router;
