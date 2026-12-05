# 014 - Email Verification System

> **Superseded in part (December 2026, `specs/062-email-sending-rework.md`):** SMTP, Nodemailer, the Brevo SDK,
> `EMAIL_SERVICE` and the old templates are gone. Kept as history.

**Date:** 2026-06-22
**Status:** Completed
**Version:** 1.0.0

## Overview

This specification documents the implementation of a complete email verification system for user registration, including email sending infrastructure, HTML email templates, and integration with the existing authentication flow.

## Table of Contents

1. [Email Verification System](#email-verification-system)
2. [Email Service Implementation](#email-service-implementation)
3. [Email Templates](#email-templates)
4. [API Endpoints](#api-endpoints)
5. [Configuration](#configuration)
6. [Testing Guide](#testing-guide)
7. [Security Considerations](#security-considerations)
8. [Future Enhancements](#future-enhancements)

---

## Email Verification System

### Flow Overview

**Registration Flow:**
1. User registers with email, password, and full name
2. System creates user account with `emailVerified: false`
3. System generates secure verification token (32 bytes, hex encoded)
4. Token stored in `verification_tokens` table with 24-hour expiry
5. Verification email sent to user with verification link
6. User clicks link in email
7. System verifies token and marks email as verified
8. Welcome email sent to user
9. User can now log in

**Login Restriction:**
- Users with unverified emails cannot log in
- Error message: "Please verify your email before logging in"

### Token Security

**Verification Token:**
- Generated using `crypto.randomBytes(32).toString('hex')`
- 64-character hexadecimal string
- Stored hashed in database (unique constraint)
- Expires after 24 hours
- One-time use (deleted after verification)
- Old tokens deleted when resending

---

## Email Service Implementation

### File Structure

**New File:** `src/services/email.service.ts`

### Email Service Features

**Transport Configuration:**
```typescript
- SMTP-based email sending using Nodemailer
- Support for Gmail, SendGrid, Mailgun, and other SMTP providers
- Configurable host, port, and authentication
- Automatic fallback to logging if email not configured (dev mode)
```

**Email Functions:**
1. `sendVerificationEmail(email, token)` - Send email verification link
2. `sendPasswordResetEmail(email, token)` - Send password reset link
3. `sendWelcomeEmail(email, fullName)` - Send welcome email after verification

**Transporter Configuration:**
- Host: Configurable via `EMAIL_HOST` (default: smtp.gmail.com)
- Port: Configurable via `EMAIL_PORT` (default: 587)
- Secure: Configurable via `EMAIL_SECURE` (default: false)
- Auth: Username and password from environment variables

**Development Mode:**
- If `EMAIL_USER` or `EMAIL_PASSWORD` not set, emails are logged instead of sent
- Useful for local development without SMTP setup

---

## Email Templates

### 1. Verification Email

**Subject:** "Verify Your Email - Iqbal Book Depot"

**Content:**
- Professional HTML template with inline CSS
- Iqbal Book Depot branding
- Clear call-to-action button
- Fallback URL for button failure
- Expiry notice (24 hours)
- Security notice about ignoring if not requested

**Variables:**
- `verificationUrl`: `${FRONTEND_URL}/verify-email?token=${token}`

**Design Features:**
- Responsive layout (max-width: 600px)
- Navy blue brand color (#1a365d)
- Professional typography
- Clear hierarchy
- Mobile-friendly

### 2. Password Reset Email

**Subject:** "Reset Your Password - Iqbal Book Depot"

**Content:**
- Similar design to verification email
- Warning badge about security
- Expiry notice (1 hour)
- Clear instructions

**Variables:**
- `resetUrl`: `${FRONTEND_URL}/reset-password?token=${token}`

### 3. Welcome Email

**Subject:** "Welcome to Iqbal Book Depot! 🎉"

**Content:**
- Congratulatory message
- Feature highlights (browse, order, track, review)
- "Start Shopping" call-to-action
- Support information

**Variables:**
- `fullName`: User's full name
- `shopUrl`: `${FRONTEND_URL}/products`

---

## API Endpoints

### Existing Endpoints (Now Functional)

All endpoints were already defined in routes but now fully functional with email sending.

#### Register User
```
POST /api/v1/auth/register
Content-Type: application/json

Request Body:
{
  "email": "user@example.com",
  "password": "SecurePass123!",
  "fullName": "John Doe",
  "phoneNumber": "+1234567890" // optional
}

Response (201):
{
  "success": true,
  "message": "Registration successful. Please check your email to verify your account.",
  "data": {
    "user": {
      "id": "cmq...",
      "email": "user@example.com",
      "fullName": "John Doe",
      "role": "USER",
      "emailVerified": false
    }
  }
}
```

**Email Sent:** Verification email with 24-hour token

#### Verify Email
```
POST /api/v1/auth/verify-email
Content-Type: application/json

Request Body:
{
  "token": "a1b2c3d4e5f6..." // 64-character hex string
}

Response (200):
{
  "success": true,
  "message": "Email verified successfully. You can now log in.",
  "data": null
}

Error Responses:
- 400: Invalid or expired verification token
- 400: Verification token has expired. Please request a new one.
```

**Email Sent:** Welcome email after successful verification

#### Resend Verification Email
```
POST /api/v1/auth/resend-verification
Content-Type: application/json

Request Body:
{
  "email": "user@example.com"
}

Response (200):
{
  "success": true,
  "message": "Verification email sent. Please check your inbox.",
  "data": null
}

Error Responses:
- 404: User not found
- 400: Email is already verified
```

**Email Sent:** New verification email with fresh 24-hour token

#### Login (Email Verification Check)
```
POST /api/v1/auth/login
Content-Type: application/json

Request Body:
{
  "email": "user@example.com",
  "password": "SecurePass123!"
}

Response (401) - If Email Not Verified:
{
  "success": false,
  "message": "Please verify your email before logging in"
}

Response (200) - If Email Verified:
{
  "success": true,
  "data": {
    "user": { ... },
    "accessToken": "...",
    "refreshToken": "..."
  }
}
```

#### Request Password Reset
```
POST /api/v1/auth/request-password-reset
Content-Type: application/json

Request Body:
{
  "email": "user@example.com"
}

Response (200):
{
  "success": true,
  "message": "If an account exists with this email, a password reset link has been sent.",
  "data": null
}
```

**Email Sent:** Password reset email with 1-hour token

---

## Configuration

### Environment Variables

**Required Variables:**
```bash
# Email SMTP Configuration
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_SECURE=false
EMAIL_USER=your-email@gmail.com
EMAIL_PASSWORD=your-app-password
EMAIL_FROM=noreply@iqbalbookdepot.com

# Frontend URL (for email links)
FRONTEND_URL=http://localhost:3000
```

### SMTP Provider Setup

#### Gmail Configuration

**Step 1:** Enable 2-Factor Authentication
1. Go to Google Account settings
2. Enable 2-Step Verification

**Step 2:** Generate App Password
1. Visit: https://myaccount.google.com/apppasswords
2. Select "Mail" and your device
3. Copy the generated 16-character password

**Step 3:** Configure Environment
```bash
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_SECURE=false
EMAIL_USER=your-email@gmail.com
EMAIL_PASSWORD=xxxx xxxx xxxx xxxx  # App password from step 2
EMAIL_FROM=your-email@gmail.com
```

#### Other SMTP Providers

**SendGrid:**
```bash
EMAIL_HOST=smtp.sendgrid.net
EMAIL_PORT=587
EMAIL_SECURE=false
EMAIL_USER=apikey
EMAIL_PASSWORD=your-sendgrid-api-key
EMAIL_FROM=noreply@yourdomain.com
```

**Mailgun:**
```bash
EMAIL_HOST=smtp.mailgun.org
EMAIL_PORT=587
EMAIL_SECURE=false
EMAIL_USER=postmaster@yourdomain.com
EMAIL_PASSWORD=your-mailgun-smtp-password
EMAIL_FROM=noreply@yourdomain.com
```

**AWS SES:**
```bash
EMAIL_HOST=email-smtp.us-east-1.amazonaws.com
EMAIL_PORT=587
EMAIL_SECURE=false
EMAIL_USER=your-ses-smtp-username
EMAIL_PASSWORD=your-ses-smtp-password
EMAIL_FROM=verified-email@yourdomain.com
```

### Development Mode

**Without Email Configuration:**
- Leave `EMAIL_USER` and `EMAIL_PASSWORD` empty
- Emails will be logged to console instead of sent
- Useful for local development and testing

**Console Output Example:**
```
Email would be sent (not configured): {
  to: 'user@example.com',
  subject: 'Verify Your Email - Iqbal Book Depot',
  html: '<!DOCTYPE html>...'
}
```

---

## Testing Guide

### Manual Testing

#### Test Registration and Verification

**Step 1: Register User**
```bash
curl -X POST http://localhost:5000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "password": "SecurePass123!",
    "fullName": "Test User"
  }'
```

**Expected:**
- Response: Registration successful message
- Email: Verification email sent to test@example.com

**Step 2: Check Email**
- Open verification email
- Click "Verify Email Address" button
- Or copy verification URL

**Step 3: Verify Email**
```bash
# Extract token from email URL
TOKEN="a1b2c3d4e5f6..."

curl -X POST http://localhost:5000/api/v1/auth/verify-email \
  -H "Content-Type: application/json" \
  -d "{\"token\": \"$TOKEN\"}"
```

**Expected:**
- Response: Email verified successfully
- Email: Welcome email sent

**Step 4: Login**
```bash
curl -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com",
    "password": "SecurePass123!"
  }'
```

**Expected:** Login successful with access and refresh tokens

#### Test Login Before Verification

**Step 1: Register User**
```bash
curl -X POST http://localhost:5000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "email": "unverified@example.com",
    "password": "SecurePass123!",
    "fullName": "Unverified User"
  }'
```

**Step 2: Attempt Login Without Verification**
```bash
curl -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{
    "email": "unverified@example.com",
    "password": "SecurePass123!"
  }'
```

**Expected:** Error 401 - "Please verify your email before logging in"

#### Test Resend Verification

**Step 1: Request Resend**
```bash
curl -X POST http://localhost:5000/api/v1/auth/resend-verification \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com"
  }'
```

**Expected:**
- Response: Verification email sent message
- Email: New verification email with fresh token
- Old tokens: Deleted from database

#### Test Token Expiry

**Step 1: Register User**
- Register a new user
- Receive verification email

**Step 2: Wait or Manually Expire Token**
```sql
-- Manually expire token in database (for testing)
UPDATE verification_tokens
SET expires_at = NOW() - INTERVAL '1 hour'
WHERE user_id = 'user-id';
```

**Step 3: Attempt Verification**
```bash
curl -X POST http://localhost:5000/api/v1/auth/verify-email \
  -H "Content-Type: application/json" \
  -d "{\"token\": \"$EXPIRED_TOKEN\"}"
```

**Expected:** Error 400 - "Verification token has expired. Please request a new one."

#### Test Password Reset Email

```bash
curl -X POST http://localhost:5000/api/v1/auth/request-password-reset \
  -H "Content-Type: application/json" \
  -d '{
    "email": "test@example.com"
  }'
```

**Expected:**
- Response: Password reset message
- Email: Password reset email with 1-hour token

### Database Verification

**Check User Email Verified Status:**
```sql
SELECT id, email, email_verified, created_at
FROM users
WHERE email = 'test@example.com';
```

**Check Verification Tokens:**
```sql
SELECT id, user_id, token, expires_at, created_at
FROM verification_tokens
WHERE user_id = 'user-id';
```

**Check Token Expiry:**
```sql
SELECT
  id,
  user_id,
  expires_at,
  expires_at < NOW() as is_expired
FROM verification_tokens;
```

---

## Security Considerations

### Token Security

**Generation:**
- Uses `crypto.randomBytes(32)` for cryptographically secure random tokens
- 64-character hexadecimal string (256 bits of entropy)
- Unique constraint on token column prevents duplicates

**Storage:**
- Tokens stored as plain text (acceptable for verification tokens)
- Unique index for fast lookup
- Automatic cleanup on verification or expiry

**Expiry:**
- Verification tokens: 24 hours
- Password reset tokens: 1 hour
- Automatic expiry check on verification attempt
- Expired tokens deleted after failed verification

**One-Time Use:**
- Tokens deleted immediately after successful verification
- Cannot be reused

### Email Security

**Sender Authentication:**
- SMTP authentication required
- Supports secure connections (TLS/SSL)
- Configurable security settings

**Rate Limiting:**
- Should implement rate limiting on resend endpoints (future enhancement)
- Prevent email spam abuse

**Email Verification:**
- Users cannot perform certain actions without verified email
- Login blocked until verification
- Creates trust in user identity

### Best Practices

1. **Use App Passwords:** For Gmail, always use app-specific passwords
2. **Secure SMTP:** Use TLS (port 587) or SSL (port 465)
3. **Environment Variables:** Never commit email credentials to version control
4. **Token Length:** 64-character tokens provide sufficient entropy
5. **Short Expiry:** 24 hours for verification, 1 hour for password reset
6. **HTTPS Links:** Always use HTTPS for production email links
7. **Logging:** Log email sending success/failure for monitoring

---

## Integration Points

### Auth Service Integration

**File:** `src/services/auth.service.ts`

**Changes Made:**
1. Import email service functions
2. Call `sendVerificationEmail()` in `register()`
3. Call `sendWelcomeEmail()` in `verifyEmail()`
4. Call `sendVerificationEmail()` in `resendVerificationEmail()`
5. Call `sendPasswordResetEmail()` in `requestPasswordReset()`

**Before:**
```typescript
// TODO: Send verification email
// await sendVerificationEmail(user.email, verificationToken);
```

**After:**
```typescript
// Send verification email
await sendVerificationEmail(user.email, verificationToken);
```

### Database Schema

**Existing Tables (Already in Schema):**

**verification_tokens:**
```prisma
model VerificationToken {
  id        String   @id @default(cuid())
  userId    String
  token     String   @unique
  expiresAt DateTime
  createdAt DateTime @default(now())

  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@index([token])
  @@map("verification_tokens")
}
```

**users:**
```prisma
model User {
  id            String   @id @default(cuid())
  email         String   @unique
  emailVerified Boolean  @default(false)  // Key field for verification
  // ... other fields
}
```

---

## Future Enhancements

### Short-term Improvements

1. **Rate Limiting on Email Endpoints:**
   ```typescript
   // Prevent abuse of resend verification endpoint
   - Max 3 resend requests per hour per email
   - Max 5 registration attempts per hour per IP
   ```

2. **Email Templates from Database:**
   ```typescript
   // Store email templates in database for easy updates
   - Admin interface to edit email content
   - Support for multiple languages
   - A/B testing different email designs
   ```

3. **Email Queue System:**
   ```typescript
   // Use job queue for reliable email sending
   - Implement Bull or BullMQ
   - Retry failed emails
   - Email sending metrics
   ```

### Medium-term Improvements

4. **Email Verification Status Tracking:**
   ```typescript
   // Track when users opened/clicked verification emails
   - Add tracking pixels
   - Log email opens
   - Identify delivery issues
   ```

5. **Magic Link Login:**
   ```typescript
   // Passwordless login via email link
   - Send temporary login link
   - Short-lived token (15 minutes)
   - Alternative to password
   ```

6. **Email Preferences:**
   ```typescript
   // Allow users to manage email preferences
   - Marketing emails opt-in/out
   - Order notification preferences
   - Newsletter subscriptions
   ```

### Long-term Improvements

7. **Multi-Language Email Templates:**
   ```typescript
   // Support multiple languages based on user preference
   - Detect user language
   - Send emails in preferred language
   - Fallback to English
   ```

8. **Rich Email Analytics:**
   ```typescript
   // Track email engagement
   - Open rates
   - Click-through rates
   - Bounce rates
   - Unsubscribe tracking
   ```

9. **Transactional Email Service:**
   ```typescript
   // Integrate dedicated transactional email service
   - SendGrid
   - Mailgun
   - AWS SES
   - Better deliverability
   ```

10. **Email Testing Framework:**
    ```typescript
    // Automated email testing
    - Preview emails before sending
    - Test email rendering across clients
    - Validate links and content
    ```

---

## Dependencies Added

### NPM Packages

```json
{
  "dependencies": {
    "nodemailer": "^6.9.0"
  },
  "devDependencies": {
    "@types/nodemailer": "^6.4.0"
  }
}
```

**Installation:**
```bash
npm install nodemailer
npm install --save-dev @types/nodemailer
```

---

## Files Modified/Created

### New Files

1. **`src/services/email.service.ts`**
   - Email sending infrastructure
   - HTML email templates
   - SMTP configuration
   - 3 email functions (verification, password reset, welcome)

### Modified Files

1. **`src/services/auth.service.ts`**
   - Added email service imports
   - Integrated email sending in registration flow
   - Integrated email sending in verification flow
   - Integrated email sending in password reset flow

2. **`.env.example`**
   - Added SMTP email configuration
   - Updated with detailed comments
   - Gmail setup instructions

3. **`package.json`**
   - Added nodemailer dependency
   - Added @types/nodemailer dev dependency

---

## Troubleshooting

### Common Issues

**Issue 1: Emails Not Sending**
- Check `EMAIL_USER` and `EMAIL_PASSWORD` are set
- Verify SMTP credentials are correct
- Check firewall not blocking port 587/465
- Review logs for error messages

**Issue 2: Gmail Authentication Failed**
- Use App Password, not regular password
- Ensure 2FA enabled on Gmail account
- Generate new App Password if needed
- Check "Less secure app access" not required with App Password

**Issue 3: Verification Link Not Working**
- Verify `FRONTEND_URL` is correct
- Check token not expired
- Ensure token copied correctly (no spaces)
- Check user not already verified

**Issue 4: Welcome Email Not Sent**
- Check email verified successfully
- Review server logs for errors
- Verify SMTP still connected

**Issue 5: Emails Going to Spam**
- Set up SPF record for domain
- Set up DKIM signing
- Use verified sender email
- Consider dedicated transactional email service

---

## Monitoring and Logging

### Email Logs

**Success Log:**
```
[info] Email sent successfully to user@example.com: Verify Your Email - Iqbal Book Depot
```

**Development Mode Log:**
```
[warn] Email credentials not configured. Emails will be logged instead of sent.
[info] Email would be sent (not configured): {
  to: 'user@example.com',
  subject: 'Verify Your Email - Iqbal Book Depot'
}
```

**Error Log:**
```
[error] Error sending email: Error: Invalid login: 535-5.7.8 Username and Password not accepted
```

### Monitoring Recommendations

1. **Email Delivery Rate:** Track successful vs failed sends
2. **Verification Rate:** Monitor how many users verify emails
3. **Time to Verification:** Track average time from registration to verification
4. **Bounce Rate:** Monitor email bounces
5. **Error Rate:** Alert on high email failure rate

---

## Changelog

### Version 1.0.0 (2026-06-22)

**✅ Implemented:**
- Complete email service infrastructure using Nodemailer
- HTML email templates (verification, password reset, welcome)
- Integration with existing auth service
- SMTP configuration with multiple provider support
- Development mode with email logging fallback
- Comprehensive documentation
- Environment variable configuration
- Security best practices

**✅ Features:**
- Email verification on registration
- Login blocked until email verified
- Resend verification email
- Password reset email
- Welcome email after verification
- 24-hour verification token expiry
- 1-hour password reset token expiry
- Secure token generation (256-bit entropy)
- Professional HTML email templates
- Multi-provider SMTP support

**✅ Testing:**
- Manual testing procedures documented
- Database verification queries provided
- Error case testing covered

---

## References

- Auth service: `src/services/auth.service.ts`
- Email service: `src/services/email.service.ts`
- Auth routes: `src/routes/auth.routes.ts`
- Prisma schema: `prisma/schema.prisma`
- Environment config: `.env.example`
- Nodemailer docs: https://nodemailer.com/
- Gmail App Passwords: https://myaccount.google.com/apppasswords
