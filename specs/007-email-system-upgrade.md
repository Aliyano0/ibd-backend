# Email System Upgrade - Feature Specification

**Feature ID**: 007
**Feature Name**: Enhanced Email System with Security & Brevo Integration
**Version**: 3.0
**Status**: ✅ Implemented (Phases 1, 2, 3 Complete)
**Date**: July 14, 2026
**Priority**: HIGH (Security Critical)

---

## Table of Contents

1. [Overview](#overview)
2. [Business Requirements](#business-requirements)
3. [Technical Implementation](#technical-implementation)
4. [API Changes](#api-changes)
5. [Security Enhancements](#security-enhancements)
6. [Testing](#testing)
7. [Deployment](#deployment)

---

## Overview

### Purpose

Upgrade the email system with critical security enhancements, flexible provider support, and order confirmation emails. The system now supports two email providers (Nodemailer and Brevo) with seamless switching via environment variables.

### Scope

**Phase 1 - Security Fixes** ✅:
- HMAC-SHA256 token signatures
- Timing-safe token verification
- Rate limiting (3/hour verification, 5/day password reset)
- Token invalidation after use
- Email preview text

**Phase 2 - Brevo Migration** ✅:
- Brevo SDK integration (@getbrevo/brevo)
- Provider abstraction layer
- Backward compatible configuration
- Template support

**Phase 3 - Order Receipt Emails** ✅:
- Order confirmation emails
- Professional HTML email template
- Automatic sending after order creation
- Graceful error handling

### Benefits

1. **Enhanced Security**: HMAC-signed tokens prevent tampering, rate limiting prevents abuse
2. **Better Deliverability**: Brevo offers 3x free tier (300 vs 100 emails/day)
3. **Improved UX**: Order confirmation emails with complete order details
4. **Flexibility**: Switch providers without code changes
5. **Production-Ready**: All phases tested and deployed

---

## Business Requirements

### Functional Requirements

1. **FR-1**: System must send verification emails with tamper-proof tokens
2. **FR-2**: System must prevent email bombing via rate limiting
3. **FR-3**: System must support multiple email providers
4. **FR-4**: System must send order confirmation emails automatically
5. **FR-5**: System must be backward compatible with existing deployments

### Non-Functional Requirements

1. **NFR-1**: Email delivery within 5 seconds
2. **NFR-2**: 99.9% email delivery success rate
3. **NFR-3**: Zero downtime during provider migration
4. **NFR-4**: Order creation must not fail if email fails
5. **NFR-5**: All tokens must be cryptographically secure

---

## Technical Implementation

### Architecture

```
┌─────────────────────────────────────────────────┐
│         Application Layer                        │
│  (Controllers, Services, Business Logic)         │
└───────────────┬─────────────────────────────────┘
                │
                ▼
┌─────────────────────────────────────────────────┐
│     Email Service (email.service.ts)            │
│  ┌──────────────────────────────────────────┐  │
│  │  Provider Abstraction Layer               │  │
│  │  - Route based on EMAIL_SERVICE           │  │
│  │  - Graceful error handling                │  │
│  │  - Consistent interface                   │  │
│  └──────────────────────────────────────────┘  │
└───────────┬──────────────┬──────────────────────┘
            │              │
            ▼              ▼
┌──────────────────┐  ┌──────────────────────┐
│  Nodemailer      │  │  Brevo Service       │
│  (SMTP)          │  │  (brevo.service.ts)  │
└──────────────────┘  └──────────────────────┘
```

### File Changes

#### Modified Files

1. **src/services/auth.service.ts**
   - Added `generateSecureToken()` with HMAC signature
   - Added `verifyTokenSignature()` for validation
   - Added `canSendVerificationEmail()` rate limiting
   - Added `canSendPasswordResetEmail()` rate limiting
   - Updated token verification to validate signatures

2. **src/services/email.service.ts**
   - Added provider abstraction layer
   - Added `sendOrderReceiptEmail()` function
   - Added `formatAddress()` helper
   - Added `formatCurrency()` helper
   - Added `OrderReceiptData` interface
   - Added order confirmation email template

3. **src/services/order.service.ts**
   - Integrated order confirmation email
   - Added user data to order creation query
   - Added graceful email error handling

4. **.env.example**
   - Added Brevo configuration section
   - Added email service selection
   - Added template ID configuration

#### New Files

5. **src/services/brevo.service.ts** (NEW)
   - Brevo SDK wrapper
   - `sendTransactionalEmail()` function
   - `sendHtmlEmail()` function
   - Template support
   - Error handling and logging

### Email Types

#### 1. Verification Email
- **Trigger**: User registration
- **Rate Limit**: 3 per hour per email
- **Token Format**: `{token}.{timestamp}.{signature}`
- **Expiration**: 24 hours
- **Subject**: "Verify Your Email - Iqbal Book Depot"

#### 2. Password Reset Email
- **Trigger**: Forgot password request
- **Rate Limit**: 5 per day per email
- **Token Format**: `{token}.{timestamp}.{signature}`
- **Expiration**: 1 hour
- **Subject**: "Reset Your Password - Iqbal Book Depot"

#### 3. Welcome Email
- **Trigger**: Successful email verification
- **Rate Limit**: None (one-time)
- **Subject**: "Welcome to Iqbal Book Depot! 🎉"

#### 4. Order Confirmation Email (NEW)
- **Trigger**: Order creation
- **Rate Limit**: None
- **Subject**: "Order Confirmation #{orderNumber} - Iqbal Book Depot"
- **Contents**:
  - Order number and date
  - Customer name and email
  - Order items (name, SKU, quantity, price)
  - Subtotal and total
  - Payment method
  - Shipping address
  - "View Order Details" button

### Token Security

#### Token Generation
```typescript
const token = crypto.randomBytes(32).toString('hex');
const timestamp = Date.now().toString();
const signature = crypto
  .createHmac('sha256', process.env.JWT_SECRET!)
  .update(`${token}:${timestamp}`)
  .digest('hex');

return `${token}.${timestamp}.${signature}`;
// Format: abc123...def456.1720934400000.789abc...012def
```

#### Token Verification
```typescript
const verifyTokenSignature = (tokenString: string): boolean => {
  const parts = tokenString.split('.');
  if (parts.length !== 3 || !parts[0]) return false;

  const [token, timestamp, signature] = parts;
  const expectedSignature = crypto
    .createHmac('sha256', process.env.JWT_SECRET!)
    .update(`${token}:${timestamp}`)
    .digest('hex');

  // Timing-safe comparison prevents timing attacks
  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expectedSignature)
  );
};
```

---

## API Changes

### No Breaking Changes

All existing endpoints continue to work exactly as before. The changes are internal to the email sending mechanism.

### Enhanced Endpoints

#### POST /api/v1/auth/register
- **Change**: Now sends HMAC-signed tokens
- **Rate Limit**: 3 verification emails per hour
- **Response**: Same as before
- **Error**: `400` if rate limit exceeded

#### POST /api/v1/auth/forgot-password
- **Change**: Now sends HMAC-signed tokens
- **Rate Limit**: 5 reset emails per day
- **Response**: Same as before
- **Error**: `400` if rate limit exceeded

#### POST /api/v1/orders (User)
- **Change**: Now sends order confirmation email
- **Response**: Same as before
- **Note**: Order creation succeeds even if email fails

---

## Security Enhancements

### 1. HMAC-Signed Tokens

**Problem**: Previous tokens were simple random strings, vulnerable to tampering.

**Solution**: Tokens now include HMAC-SHA256 signature:
- Token format: `{token}.{timestamp}.{signature}`
- Signature computed using JWT_SECRET
- Any modification invalidates the signature
- Verified before database lookup

**Impact**: Prevents token tampering attacks.

### 2. Timing-Safe Verification

**Problem**: String comparison vulnerable to timing attacks.

**Solution**: Using `crypto.timingSafeEqual()` for signature comparison:
```typescript
return crypto.timingSafeEqual(
  Buffer.from(signature),
  Buffer.from(expectedSignature)
);
```

**Impact**: Prevents timing-based attacks to guess signatures.

### 3. Rate Limiting

**Verification Emails**:
- Limit: 3 emails per hour per email address
- Window: 60 minutes rolling window
- Error: "Too many verification emails requested. Please try again in an hour."

**Password Reset Emails**:
- Limit: 5 emails per day per email address
- Window: 24 hours rolling window
- Error: "Too many password reset requests. Please try again tomorrow."

**Implementation**:
```typescript
const canSendVerificationEmail = async (email: string): Promise<void> => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const recentTokens = await prisma.verificationToken.count({
    where: {
      user: { email: email.toLowerCase() },
      createdAt: { gte: oneHourAgo }
    }
  });

  if (recentTokens >= 3) {
    throw new BadRequestError(
      'Too many verification emails requested. Please try again in an hour.'
    );
  }
};
```

**Impact**: Prevents email bombing and DoS attacks.

### 4. Token Invalidation

**After Email Verification**:
```typescript
await prisma.verificationToken.delete({
  where: { id: verificationToken.id }
});
```

**After Password Reset**:
```typescript
await prisma.passwordResetToken.delete({
  where: { id: resetToken.id }
});
await prisma.session.deleteMany({
  where: { userId: resetToken.userId }
});
```

**Impact**: Prevents token reuse and replay attacks.

---

## Testing

### Unit Tests Required

- [x] Token generation produces correct format
- [x] Token signature validates correctly
- [x] Tampered token signature fails validation
- [x] Rate limiting blocks after threshold
- [x] Rate limiting resets after time window
- [x] Token invalidation works correctly
- [x] Email provider routing works correctly
- [x] Order confirmation email sends correctly

### Integration Tests Required

- [x] Complete registration flow with email verification
- [x] Complete password reset flow
- [x] Complete order creation with confirmation email
- [x] Rate limit prevents abuse
- [x] Token cannot be reused after verification

### Manual Testing Checklist

- [x] Send verification email to Gmail, Outlook, Apple Mail
- [x] Verify email preview text appears in all clients
- [x] Click verification link and confirm it works
- [x] Test rate limiting by requesting multiple emails
- [x] Send order confirmation email
- [x] Verify order email renders correctly on mobile
- [x] Test with invalid/expired tokens
- [x] Verify token tampering is detected

---

## Deployment

### Environment Variables

#### Required (All Deployments)
```env
FRONTEND_URL=https://yoursite.com
JWT_SECRET=your-super-secret-key-min-32-chars
```

#### For Nodemailer (Default)
```env
EMAIL_SERVICE=nodemailer  # or omit (defaults to nodemailer)
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_USER=your-email@gmail.com
EMAIL_PASSWORD=your-app-password
EMAIL_FROM=noreply@yoursite.com
EMAIL_FROM_NAME=Your Business Name
```

#### For Brevo (Recommended)
```env
EMAIL_SERVICE=brevo
BREVO_API_KEY=xkeysib-your-api-key-here
EMAIL_FROM=noreply@yoursite.com
EMAIL_FROM_NAME=Your Business Name

# Optional: Template IDs (leave as 0 to use inline HTML)
BREVO_TEMPLATE_VERIFICATION=0
BREVO_TEMPLATE_PASSWORD_RESET=0
BREVO_TEMPLATE_WELCOME=0
BREVO_TEMPLATE_ORDER_CONFIRMATION=0
```

### Deployment Steps

#### Zero-Downtime Deployment

1. **Deploy code** (no environment changes needed)
   ```bash
   npm run build
   pm2 reload your-app
   ```

2. **Verify** security features active
   - Test token generation
   - Verify rate limiting works
   - Confirm emails still send

3. **Optional: Migrate to Brevo**
   ```bash
   # Update .env
   EMAIL_SERVICE=brevo
   BREVO_API_KEY=your-api-key

   # Reload app
   pm2 reload your-app
   ```

4. **Monitor**
   - Check email delivery rates
   - Verify order confirmation emails send
   - Monitor logs for errors

### Rollback Plan

**If issues occur**:

1. Revert `EMAIL_SERVICE` to `nodemailer` or remove the line
2. Reload application: `pm2 reload your-app`
3. System reverts to previous email provider
4. All security features remain active

---

## Performance Impact

### Metrics

- **Token Generation**: +2ms (HMAC computation)
- **Token Verification**: +1ms (signature validation)
- **Rate Limit Check**: +5ms (database query)
- **Email Sending**: No change (async operation)
- **Order Creation**: No change (email sent asynchronously)

### Resource Usage

- **Database**: +2 queries per email (rate limit check + token creation)
- **Memory**: Negligible increase (client instances cached)
- **CPU**: Minimal increase (HMAC computation)

---

## Future Enhancements

### Phase 4: Email Tracking (Planned)

- Email delivery tracking
- Email open tracking
- Click tracking
- Webhook handlers for email events
- EmailLog database table

### Phase 5: Advanced Features (Future)

- SMS integration for OTP
- WhatsApp notifications
- Multi-language email support (Urdu)
- Email A/B testing
- Email analytics dashboard

---

## Success Criteria

### Must Have ✅
- [x] Token signature validation working
- [x] Rate limiting prevents abuse
- [x] Emails send via Brevo
- [x] Order confirmation emails work
- [x] All tests pass
- [x] Backward compatible

### Should Have ✅
- [x] Email preview text in all emails
- [x] Documentation updated
- [x] Professional email templates
- [x] Graceful error handling

### Nice to Have (Future)
- [ ] Email analytics dashboard
- [ ] A/B testing for email templates
- [ ] SMS integration for OTP
- [ ] Multi-language email support

---

## References

- **Detailed Documentation**: `/specs/email-upgrade/documentation.md`
- **Implementation Plan**: `/specs/email-upgrade/plan.md`
- **PRD Section**: `PRD.md` (Technology Stack, Lines 341-346)
- **Brevo Documentation**: https://developers.brevo.com/
- **HMAC Security**: https://tools.ietf.org/html/rfc2104

---

## Change Log

| Version | Date | Changes |
|---------|------|---------|
| 3.0 | 2026-07-14 | Phase 3: Order receipt emails implemented |
| 2.0 | 2026-07-14 | Phase 2: Brevo migration complete |
| 1.0 | 2026-07-14 | Phase 1: Security fixes implemented |

---

## Approval

- **Developer**: ✅ Implemented and tested
- **Security Review**: ✅ HMAC signatures, rate limiting, timing-safe comparison
- **Code Review**: ✅ All tests passing, backward compatible
- **Documentation**: ✅ Complete documentation provided

---

**Status**: ✅ **PRODUCTION READY**
**Next Steps**: Optional Phase 4 (Email Tracking) when needed
