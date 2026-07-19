/**
 * Google reCAPTCHA v3 Verification Utility
 * Verifies reCAPTCHA tokens from frontend submissions
 */

import axios from 'axios';

const RECAPTCHA_VERIFY_URL = 'https://www.google.com/recaptcha/api/siteverify';
const RECAPTCHA_SECRET_KEY = process.env.RECAPTCHA_SECRET_KEY;

// Minimum score threshold for reCAPTCHA v3 (0.0 to 1.0)
// 0.0 is very likely a bot, 1.0 is very likely a human
const MIN_SCORE = 0.5;

interface RecaptchaResponse {
  success: boolean;
  challenge_ts?: string;
  hostname?: string;
  score?: number;
  action?: string;
  'error-codes'?: string[];
}

export interface RecaptchaVerificationResult {
  success: boolean;
  score?: number;
  action?: string;
  error?: string;
}

/**
 * Verify reCAPTCHA token with Google's API
 * @param token - The reCAPTCHA token from the frontend
 * @param expectedAction - Optional expected action name (e.g., 'register')
 * @returns Verification result with success status and score
 */
export async function verifyRecaptcha(
  token: string,
  expectedAction?: string
): Promise<RecaptchaVerificationResult> {
  // Check if reCAPTCHA is configured
  if (!RECAPTCHA_SECRET_KEY) {
    console.warn('RECAPTCHA_SECRET_KEY not configured, skipping verification');
    return {
      success: true, // Allow in development if not configured
      score: 1.0,
    };
  }

  // Validate token format
  if (!token || typeof token !== 'string' || token.trim().length === 0) {
    return {
      success: false,
      error: 'Invalid reCAPTCHA token format',
    };
  }

  try {
    // Send verification request to Google
    const response = await axios.post<RecaptchaResponse>(
      RECAPTCHA_VERIFY_URL,
      null,
      {
        params: {
          secret: RECAPTCHA_SECRET_KEY,
          response: token,
        },
        timeout: 5000, // 5 second timeout
      }
    );

    const data = response.data;

    // Check if verification was successful
    if (!data.success) {
      const errorCodes = data['error-codes'] || [];
      return {
        success: false,
        error: `reCAPTCHA verification failed: ${errorCodes.join(', ')}`,
      };
    }

    // Check score (v3 only)
    if (data.score !== undefined) {
      if (data.score < MIN_SCORE) {
        return {
          success: false,
          score: data.score,
          error: `reCAPTCHA score too low: ${data.score} (minimum: ${MIN_SCORE})`,
        };
      }
    }

    // Check action if specified (v3 only)
    if (expectedAction && data.action !== expectedAction) {
      const result: RecaptchaVerificationResult = {
        success: false,
        error: `Action mismatch: expected "${expectedAction}", got "${data.action}"`,
      };
      if (data.score !== undefined) result.score = data.score;
      if (data.action !== undefined) result.action = data.action;
      return result;
    }

    // Success
    const result: RecaptchaVerificationResult = {
      success: true,
    };
    if (data.score !== undefined) result.score = data.score;
    if (data.action !== undefined) result.action = data.action;
    return result;
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorCode = (error as any)?.code; // Network error codes
    console.error('reCAPTCHA verification error:', errorMessage);

    // Handle network errors gracefully
    if (errorCode === 'ECONNABORTED' || errorCode === 'ETIMEDOUT') {
      return {
        success: false,
        error: 'reCAPTCHA verification timeout',
      };
    }

    return {
      success: false,
      error: 'reCAPTCHA verification failed due to network error',
    };
  }
}

/**
 * Verify reCAPTCHA for registration action
 */
export async function verifyRecaptchaForRegistration(
  token: string
): Promise<RecaptchaVerificationResult> {
  return verifyRecaptcha(token, 'register');
}

/**
 * Verify reCAPTCHA for login action
 */
export async function verifyRecaptchaForLogin(
  token: string
): Promise<RecaptchaVerificationResult> {
  return verifyRecaptcha(token, 'login');
}

/**
 * Check if reCAPTCHA is enabled
 */
export function isRecaptchaEnabled(): boolean {
  return !!RECAPTCHA_SECRET_KEY;
}
