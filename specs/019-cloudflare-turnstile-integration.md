# Spec 019: Cloudflare Turnstile Integration (Backend)

**Status**: Planned  
**Created**: 2026-08-12  
**Related**: Frontend Spec 034

## Overview

Implement Cloudflare Turnstile server-side verification to protect authentication endpoints (login, registration) and guest checkout from bot attacks. This replaces the removed Google reCAPTCHA v3 implementation with a more privacy-friendly and effective solution.

## Background

### Why Turnstile?

1. **reCAPTCHA Failed**: Residential bot proxies bypassed reCAPTCHA v3, creating bulk accounts daily
2. **Better Privacy**: No Google tracking, GDPR-compliant by default
3. **Better UX**: Invisible for legitimate users, only challenges suspicious traffic
4. **Free Tier**: Cloudflare offers generous free tier suitable for our needs
5. **Active Cloudflare**: Already using Cloudflare for DNS and WAF

### Current Bot Protection

**Existing Defenses** (Keep These):
- Email domain validation (blocks disposable emails)
- Suspicious name detection (blocks keyboard spam)
- Suspicious phone number detection
- Rate limiting (3 verification emails/hour, 5 password resets/day)
- Account lockout (5 failed login attempts = 15min lock)

**Adding**: Turnstile verification layer

## Technical Architecture

### Verification Flow

```
┌─────────┐    1. Submit Form     ┌──────────────┐
│ Browser │ ───────────────────> │   Frontend   │
│ Widget  │                       │              │
└─────────┘                       └──────────────┘
     │                                    │
     │ 2. Get Token                       │ 3. Send token + credentials
     │                                    │
     ▼                                    ▼
┌──────────────┐                  ┌──────────────┐
│  Cloudflare  │                  │  Our Backend │
│  Turnstile   │                  │              │
└──────────────┘                  └──────────────┘
                                          │
                                          │ 4. Verify token
                                          ▼
                                  ┌──────────────┐
                                  │  Cloudflare  │
                                  │  Siteverify  │
                                  └──────────────┘
                                          │
                                          │ 5. Validation result
                                          ▼
                                  ┌──────────────┐
                                  │  Continue or │
                                  │  Reject      │
                                  └──────────────┘
```

### Siteverify API Details

**Endpoint**: `https://challenges.cloudflare.com/turnstile/v0/siteverify`  
**Method**: POST  
**Content-Type**: `application/x-www-form-urlencoded`  
**Timeout**: 10 seconds

**Request Parameters**:
```typescript
{
  secret: string;      // TURNSTILE_SECRET_KEY from env
  response: string;    // Token from frontend
  remoteip?: string;   // Optional: client IP address
}
```

**Response**:
```typescript
{
  success: boolean;           // Verification result
  challenge_ts?: string;      // ISO timestamp of challenge
  hostname?: string;          // Hostname where widget was solved
  "error-codes"?: string[];   // Error codes if success=false
  action?: string;            // Action name from widget
  cdata?: string;            // Custom data passed through
}
```

**Error Codes**:
- `missing-input-secret`: Secret key not provided
- `invalid-input-secret`: Secret key is invalid
- `missing-input-response`: Token not provided
- `invalid-input-response`: Token is invalid, expired, or already used
- `bad-request`: Request is malformed
- `timeout-or-duplicate`: Token was already verified or validation timed out
- `internal-error`: Cloudflare internal error

## Implementation Details

### 1. Environment Configuration

**File**: `.env`

```bash
# Cloudflare Turnstile (Bot Protection)
# Get secret key from: https://dash.cloudflare.com/?to=/:account/turnstile
# CRITICAL: Never commit this to version control
TURNSTILE_SECRET_KEY=0x4AAAAAAxxxxxxxxxxxxxxxxxxxxxxx

# Allowed hostnames for Turnstile verification
# Comma-separated list of valid frontend hostnames
# Development: localhost,127.0.0.1
# Production: yourdomain.com,www.yourdomain.com
TURNSTILE_ALLOWED_HOSTNAMES=localhost,127.0.0.1
```

**File**: `.env.example`

```bash
# Cloudflare Turnstile (Bot Protection)
TURNSTILE_SECRET_KEY=your-secret-key-here
TURNSTILE_ALLOWED_HOSTNAMES=localhost,127.0.0.1
```

### 2. Turnstile Utility

**File**: `src/utils/turnstile.ts`

```typescript
/**
 * Cloudflare Turnstile Server-Side Verification
 * 
 * @see https://developers.cloudflare.com/turnstile/
 */

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_SECRET_KEY = process.env.TURNSTILE_SECRET_KEY;
const TURNSTILE_TIMEOUT = 10000; // 10 seconds
const ALLOWED_HOSTNAMES = new Set(
  (process.env.TURNSTILE_ALLOWED_HOSTNAMES || 'localhost,127.0.0.1').split(',')
);

interface TurnstileVerifyResponse {
  success: boolean;
  challenge_ts?: string;
  hostname?: string;
  'error-codes'?: string[];
  action?: string;
  cdata?: string;
}

interface TurnstileVerificationResult {
  success: boolean;
  action?: string;
  hostname?: string;
  error?: string;
  errorCodes?: string[];
}

/**
 * Check if Turnstile is enabled (secret key configured)
 */
export const isTurnstileEnabled = (): boolean => {
  return !!TURNSTILE_SECRET_KEY && TURNSTILE_SECRET_KEY.length > 0;
};

/**
 * Verify Turnstile token with Cloudflare
 * 
 * @param token - Token from cf-turnstile-response
 * @param remoteIp - Optional client IP address
 * @returns Verification result
 */
export const verifyTurnstile = async (
  token: string,
  remoteIp?: string
): Promise<TurnstileVerificationResult> => {
  if (!TURNSTILE_SECRET_KEY) {
    console.error('[Turnstile] TURNSTILE_SECRET_KEY not configured');
    return {
      success: false,
      error: 'Turnstile not configured on server',
    };
  }

  if (!token || token.trim().length === 0) {
    return {
      success: false,
      error: 'Turnstile token is required',
    };
  }

  try {
    // Prepare form data
    const formData = new URLSearchParams();
    formData.append('secret', TURNSTILE_SECRET_KEY);
    formData.append('response', token);
    if (remoteIp) {
      formData.append('remoteip', remoteIp);
    }

    // Create abort controller for timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT);

    // Call Cloudflare siteverify API
    const response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: formData.toString(),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      console.error('[Turnstile] Verification API returned non-200:', response.status);
      return {
        success: false,
        error: 'Turnstile verification failed',
      };
    }

    const result: TurnstileVerifyResponse = await response.json();

    // Check for errors
    if (!result.success) {
      const errorCodes = result['error-codes'] || [];
      console.warn('[Turnstile] Verification failed:', {
        errorCodes,
        hostname: result.hostname,
        action: result.action,
      });

      return {
        success: false,
        error: getTurnstileErrorMessage(errorCodes),
        errorCodes,
        action: result.action,
        hostname: result.hostname,
      };
    }

    // Validate hostname (security check)
    if (result.hostname && !ALLOWED_HOSTNAMES.has(result.hostname)) {
      console.error('[Turnstile] Hostname validation failed:', {
        received: result.hostname,
        allowed: Array.from(ALLOWED_HOSTNAMES),
      });
      return {
        success: false,
        error: 'Turnstile verification failed: invalid hostname',
        hostname: result.hostname,
      };
    }

    return {
      success: true,
      action: result.action,
      hostname: result.hostname,
    };
  } catch (error: any) {
    if (error.name === 'AbortError') {
      console.error('[Turnstile] Verification timeout');
      return {
        success: false,
        error: 'Turnstile verification timeout',
      };
    }

    console.error('[Turnstile] Verification error:', error);
    return {
      success: false,
      error: 'Turnstile verification failed',
    };
  }
};

/**
 * Verify Turnstile for login action
 */
export const verifyTurnstileForLogin = async (
  token: string,
  remoteIp?: string
): Promise<TurnstileVerificationResult> => {
  const result = await verifyTurnstile(token, remoteIp);

  // Validate action matches expected
  if (result.success && result.action && result.action !== 'login') {
    console.warn('[Turnstile] Action mismatch for login:', {
      expected: 'login',
      received: result.action,
    });
    return {
      success: false,
      error: 'Invalid verification action',
      action: result.action,
    };
  }

  return result;
};

/**
 * Verify Turnstile for registration action
 */
export const verifyTurnstileForRegistration = async (
  token: string,
  remoteIp?: string
): Promise<TurnstileVerificationResult> => {
  const result = await verifyTurnstile(token, remoteIp);

  // Validate action matches expected
  if (result.success && result.action && result.action !== 'register') {
    console.warn('[Turnstile] Action mismatch for registration:', {
      expected: 'register',
      received: result.action,
    });
    return {
      success: false,
      error: 'Invalid verification action',
      action: result.action,
    };
  }

  return result;
};

/**
 * Verify Turnstile for checkout action
 */
export const verifyTurnstileForCheckout = async (
  token: string,
  remoteIp?: string
): Promise<TurnstileVerificationResult> => {
  const result = await verifyTurnstile(token, remoteIp);

  // Validate action matches expected
  if (result.success && result.action && result.action !== 'checkout') {
    console.warn('[Turnstile] Action mismatch for checkout:', {
      expected: 'checkout',
      received: result.action,
    });
    return {
      success: false,
      error: 'Invalid verification action',
      action: result.action,
    };
  }

  return result;
};

/**
 * Get user-friendly error message from Turnstile error codes
 */
function getTurnstileErrorMessage(errorCodes: string[]): string {
  if (errorCodes.includes('timeout-or-duplicate')) {
    return 'Verification expired or already used. Please try again.';
  }
  if (errorCodes.includes('invalid-input-response')) {
    return 'Verification failed. Please refresh and try again.';
  }
  if (errorCodes.includes('invalid-input-secret') || errorCodes.includes('missing-input-secret')) {
    return 'Server configuration error. Please contact support.';
  }
  return 'Verification failed. Please try again.';
}
```

### 3. Update Type Interfaces

**File**: `src/services/auth.service.ts`

```typescript
interface RegisterData {
  email: string;
  password: string;
  fullName: string;
  phoneNumber?: string;
  turnstileToken?: string;  // ADD THIS
}

interface LoginData {
  email: string;
  password: string;
  turnstileToken?: string;  // ADD THIS
}
```

### 4. Update Auth Service

**File**: `src/services/auth.service.ts`

```typescript
import {
  verifyTurnstileForRegistration,
  verifyTurnstileForLogin,
  isTurnstileEnabled,
} from '@utils/turnstile.js';

/**
 * Register a new user
 */
export const register = async (data: RegisterData) => {
  const { email, password, fullName, phoneNumber, turnstileToken } = data;

  // Bot protection: Verify Turnstile if enabled
  if (isTurnstileEnabled()) {
    if (!turnstileToken) {
      throw new BadRequestError('Verification is required');
    }

    const turnstileResult = await verifyTurnstileForRegistration(turnstileToken);
    if (!turnstileResult.success) {
      console.warn('[Auth] Turnstile verification failed:', {
        email,
        error: turnstileResult.error,
        action: turnstileResult.action,
        hostname: turnstileResult.hostname,
      });
      throw new BadRequestError(
        turnstileResult.error || 'Verification failed'
      );
    }

    console.log('[Auth] Turnstile verification successful:', {
      email,
      action: turnstileResult.action,
      hostname: turnstileResult.hostname,
    });
  }

  // Continue with existing validation (email domain, suspicious name, etc.)
  // ... rest of register logic
};

/**
 * Login user
 */
export const login = async (data: LoginData) => {
  const { email, password, turnstileToken } = data;

  // Bot protection: Verify Turnstile if enabled
  if (isTurnstileEnabled()) {
    if (!turnstileToken) {
      throw new BadRequestError('Verification is required');
    }

    const turnstileResult = await verifyTurnstileForLogin(turnstileToken);
    if (!turnstileResult.success) {
      console.warn('[Auth] Turnstile verification failed:', {
        email,
        error: turnstileResult.error,
      });
      throw new BadRequestError(
        turnstileResult.error || 'Verification failed'
      );
    }

    console.log('[Auth] Turnstile verification successful:', {
      email,
      action: turnstileResult.action,
    });
  }

  // Continue with existing login logic
  // ... rest of login logic
};
```

### 5. Update Validators

**File**: `src/validators/auth.validator.ts`

```typescript
export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  fullName: z.string().min(2, 'Full name must be at least 2 characters').max(100),
  phoneNumber: z.string().optional(),
  turnstileToken: z.string().optional(),  // ADD THIS
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required'),
  turnstileToken: z.string().optional(),  // ADD THIS
});
```

### 6. Update Order Service (Guest Checkout)

**File**: `src/services/order.service.ts`

```typescript
import { verifyTurnstileForCheckout, isTurnstileEnabled } from '@utils/turnstile.js';

export const createOrder = async (userId: string | null, data: CreateOrderData) => {
  // For guest checkout, verify Turnstile
  if (!userId && isTurnstileEnabled()) {
    if (!data.turnstileToken) {
      throw new BadRequestError('Verification is required for guest checkout');
    }

    const turnstileResult = await verifyTurnstileForCheckout(data.turnstileToken);
    if (!turnstileResult.success) {
      throw new BadRequestError(
        turnstileResult.error || 'Verification failed'
      );
    }
  }

  // Continue with order creation
  // ...
};
```

## Security Considerations

### Critical Requirements

1. **Secret Protection**
   - NEVER commit `TURNSTILE_SECRET_KEY` to git
   - Store in environment variables only
   - Use secret managers in production (AWS Secrets Manager, Vercel env vars)

2. **Hostname Validation**
   - MUST validate `hostname` in response matches allowed list
   - Development: `localhost`, `127.0.0.1`
   - Production: Your actual domain(s) only
   - Prevents token reuse from other sites

3. **Action Validation**
   - MUST validate `action` matches expected value
   - `login` tokens only for login endpoint
   - `register` tokens only for register endpoint
   - Prevents token replay attacks

4. **Single-Use Tokens**
   - Tokens are single-use by design
   - Backend automatically rejects reused tokens
   - Frontend must reset widget on errors

5. **Timeout Handling**
   - 10-second timeout on siteverify calls
   - Prevents hanging requests
   - Return clear error to user

6. **Error Handling**
   - Never expose secret key in errors
   - Log detailed errors server-side
   - Return generic messages to client
   - Monitor `invalid-input-secret` errors (config issue)

### Attack Vectors Mitigated

- **Brute Force Login**: Rate-limited by Turnstile challenges
- **Account Creation Spam**: Blocks automated registration
- **Credential Stuffing**: Challenges suspicious login patterns
- **Card Testing**: Protects guest checkout
- **Review Bombing**: Protects review submissions (future)

## Error Handling

### User-Facing Messages

```typescript
const ERROR_MESSAGES = {
  'timeout-or-duplicate': 'Verification expired. Please try again.',
  'invalid-input-response': 'Verification failed. Please refresh the page and try again.',
  'missing-input-response': 'Please complete the verification.',
  default: 'Verification failed. Please try again.',
};
```

### Logging Strategy

```typescript
// Success
console.log('[Turnstile] Verification success:', { action, hostname });

// Failure
console.warn('[Turnstile] Verification failed:', {
  email, // or identifier
  error,
  errorCodes,
  action,
  hostname,
});

// Configuration Error
console.error('[Turnstile] Configuration error:', { error });
```

## Testing Strategy

### Manual Testing

1. **Development Setup**
   - Register domain: `localhost`
   - Test with actual keys from Cloudflare dashboard
   - Verify widget appears and completes

2. **Positive Cases**
   - Register new user → should succeed
   - Login with valid credentials → should succeed
   - Guest checkout → should succeed

3. **Negative Cases**
   - Submit without completing widget → 400 error
   - Submit with invalid token → 400 error
   - Submit with expired token → 400 error
   - Submit with reused token → 400 error

4. **Edge Cases**
   - Siteverify timeout → graceful error
   - Widget timeout → can retry
   - Network error → clear message

### Unit Tests

**File**: `src/utils/__tests__/turnstile.test.ts`

```typescript
describe('Turnstile Verification', () => {
  describe('isTurnstileEnabled', () => {
    it('returns true when secret key is configured', () => {
      process.env.TURNSTILE_SECRET_KEY = 'test-key';
      expect(isTurnstileEnabled()).toBe(true);
    });

    it('returns false when secret key is not configured', () => {
      delete process.env.TURNSTILE_SECRET_KEY;
      expect(isTurnstileEnabled()).toBe(false);
    });
  });

  describe('verifyTurnstile', () => {
    it('returns error when token is empty', async () => {
      const result = await verifyTurnstile('');
      expect(result.success).toBe(false);
      expect(result.error).toBe('Turnstile token is required');
    });

    it('validates hostname against allowed list', async () => {
      // Mock successful response with different hostname
      // Expect validation failure
    });

    it('handles timeout gracefully', async () => {
      // Mock slow response
      // Expect timeout error
    });
  });

  describe('verifyTurnstileForLogin', () => {
    it('validates action is "login"', async () => {
      // Mock successful response with action "register"
      // Expect action mismatch error
    });
  });
});
```

### Integration Tests

```typescript
describe('Auth API with Turnstile', () => {
  beforeAll(() => {
    process.env.TURNSTILE_SECRET_KEY = 'test-key';
  });

  describe('POST /auth/register', () => {
    it('rejects request without turnstile token', async () => {
      const response = await request(app)
        .post('/api/v1/auth/register')
        .send({
          email: 'test@example.com',
          password: 'Password123!',
          fullName: 'Test User',
        });

      expect(response.status).toBe(400);
      expect(response.body.message).toContain('Verification is required');
    });

    it('accepts request with valid turnstile token', async () => {
      // Mock successful Turnstile verification
      // Test should succeed
    });
  });
});
```

## Deployment Checklist

### Backend

- [ ] Add `TURNSTILE_SECRET_KEY` to production environment variables
- [ ] Add `TURNSTILE_ALLOWED_HOSTNAMES` with production domains
- [ ] Remove `localhost` from production hostname list
- [ ] Test siteverify API connectivity from production server
- [ ] Verify 10-second timeout works in production
- [ ] Set up monitoring for Turnstile errors
- [ ] Test with actual frontend domain

### Monitoring

```typescript
// Add metrics
metrics.increment('turnstile.verification.attempt', { action });
metrics.increment('turnstile.verification.success', { action });
metrics.increment('turnstile.verification.failure', { action, error });
```

### Rollback Plan

If Turnstile causes issues:

1. Set `TURNSTILE_SECRET_KEY=""` to disable
2. Code gracefully handles missing key
3. Verification becomes no-op
4. Other bot protections still active

## Performance Considerations

- **Latency**: Siteverify adds ~100-300ms per request
- **Caching**: Tokens are single-use, no caching possible
- **Rate Limits**: Cloudflare free tier: unlimited requests
- **Timeout**: 10s prevents hanging, but 95th percentile <1s

## Future Enhancements

1. **Review Submissions**: Add `data-action="review"` protection
2. **Password Reset**: Add protection to password reset endpoint
3. **Contact Form**: Protect contact/support forms
4. **Analytics**: Track verification success rates
5. **A/B Testing**: Compare conversion with/without Turnstile
6. **Custom Challenge**: Configure challenge difficulty per action

## Migration from reCAPTCHA

This spec assumes reCAPTCHA has already been removed (as of 2026-08-12). Turnstile is a fresh implementation, not a migration.

## References

- [Cloudflare Turnstile Documentation](https://developers.cloudflare.com/turnstile/)
- [Turnstile Implementation Prompt](https://developers.cloudflare.com/turnstile/spin/prompt.md)
- [Siteverify API Reference](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)
- [Security Best Practices](https://developers.cloudflare.com/turnstile/troubleshooting/common-issues/)

## Appendix: Error Code Reference

| Error Code | Meaning | Action |
|------------|---------|--------|
| `missing-input-secret` | Secret key not sent | Check env configuration |
| `invalid-input-secret` | Secret key invalid | Verify key from dashboard |
| `missing-input-response` | Token not sent | Frontend issue |
| `invalid-input-response` | Token invalid/expired/used | Ask user to retry |
| `timeout-or-duplicate` | Token reused or timeout | Reset widget, retry |
| `bad-request` | Malformed request | Fix request format |
| `internal-error` | Cloudflare error | Retry, contact support |
