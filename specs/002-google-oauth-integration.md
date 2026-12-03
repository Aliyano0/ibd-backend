# Google OAuth Integration Specification

**Feature ID**: 002
**Created**: 2026-07-14
**Status**: Implemented
**Related PRD**: FR-AUTH-009 (OAuth Provider Integration)

## Overview

This specification documents the Google OAuth 2.0 authentication integration for IBD platform. The implementation allows users to sign up and sign in using their Google accounts, with seamless integration into the existing NextAuth session management system.

## Architecture

### Flow Diagram

```
User → Backend (/auth/google/login)
  ↓
Google Consent Screen
  ↓
Backend (/auth/google/callback)
  ↓ (Sets temporary cookies)
Frontend (/auth/google/callback)
  ↓ (Reads cookies, creates NextAuth session)
NextAuth Session Created
  ↓
User Authenticated
```

### Key Components

1. **Backend OAuth Service** (`src/services/google-auth.service.ts`)
   - Generates Google OAuth URL
   - Exchanges authorization code for tokens
   - Creates or links user accounts
   - Generates JWT tokens

2. **Backend OAuth Controller** (`src/controllers/google-auth.controller.ts`)
   - Initiates OAuth flow
   - Handles Google callback
   - Sets temporary OAuth cookies

3. **Frontend Callback Page** (`app/auth/google/callback/page.tsx`)
   - Reads temporary OAuth cookies
   - Creates NextAuth session
   - Clears temporary cookies
   - Redirects to intended destination

4. **NextAuth Google OAuth Provider** (`auth.config.ts`)
   - Custom credentials provider for Google OAuth
   - Accepts tokens from backend
   - Manages session via JWT strategy

## Implementation Details

### Backend: Temporary Cookie Strategy

The backend sets three temporary cookies after successful OAuth:

```typescript
// Cookie configuration
const tempCookieOptions = {
  httpOnly: false,        // Must be readable by client JS
  secure: isProduction,
  sameSite: isProduction ? 'none' : 'lax',
  maxAge: 5 * 60 * 1000, // 5 minutes - short-lived
  path: '/',
};

// Cookies set:
// 1. oauth_temp_accessToken
// 2. oauth_temp_refreshToken
// 3. oauth_temp_user (JSON string)
```

**Why temporary cookies?**
- More secure than URL parameters
- Short expiration (5 minutes) limits exposure
- Automatically cleared after session creation
- Works across domains in production

### Frontend: NextAuth Integration

The frontend reads these temporary cookies and creates a NextAuth session using a custom "google-oauth" credentials provider:

```typescript
await signIn('google-oauth', {
  accessToken: result.accessToken,
  refreshToken: result.refreshToken,
  userJson: JSON.stringify(result.user),
  redirect: false,
});
```

This approach:
- Leverages existing NextAuth infrastructure
- Maintains consistent session management
- Supports token refresh automatically
- Works identically to email/password login

## Database Schema

### User Model Extensions

```prisma
model User {
  // ... existing fields
  password       String?   // Nullable for OAuth users
  googleId       String?   @unique
  profilePicture String?

  @@index([googleId])
}
```

## Account Linking Strategy

### Same Email = Same Account

When a user signs in with Google:

1. **User exists with email**:
   - Link Google account by setting `googleId`
   - Auto-verify email (`emailVerified = true`)
   - Update profile picture if not set

2. **New user**:
   - Create account with `googleId`
   - Email auto-verified
   - No password required
   - Profile picture from Google

### OAuth-Only Users

Users created via Google OAuth have `password = null`. They:
- Cannot use email/password login
- Cannot change password
- Must use "Sign in with Google" button

## Security Considerations

### Password Protection

OAuth users are prevented from password operations:

```typescript
// In auth.service.ts and user.service.ts
if (!user.password) {
  throw new BadRequestError(
    'Cannot change password for OAuth accounts. ' +
    'Your account was created using Google Sign-In.'
  );
}
```

### Token Security

- Access tokens: 15 minutes expiration
- Refresh tokens: 7 days expiration
- Temporary OAuth cookies: 5 minutes expiration
- All tokens stored in HTTP-only cookies (final session)

### CORS & Cookie Configuration

**Development**:
- `sameSite: 'lax'`
- `secure: false`

**Production**:
- `sameSite: 'none'`
- `secure: true` (HTTPS required)

## API Endpoints

### Initiate Google Login

```
GET /api/v1/auth/google/login?returnTo=/dashboard
```

**Query Parameters**:
- `returnTo` (optional): URL to redirect after successful login

**Response**: Redirects to Google consent screen

### Handle Google Callback

```
GET /api/v1/auth/google/callback?code=xyz&state=abc
```

**Query Parameters**:
- `code` (required): Authorization code from Google
- `state` (required since spec 059): base64url JSON `{ n: nonce, r: returnTo }`; the nonce must match the HttpOnly `oauth_state` cookie set by `/auth/google/login`, otherwise the user is sent to `/login?error=oauth_state` (login CSRF protection)
- `error` (optional): OAuth error code

**Response**:
- Success: Redirects to frontend callback with temporary cookies
- Error: Redirects to `/login?error=oauth_denied`

### Frontend Callback

```
GET /auth/google/callback?returnTo=/dashboard
```

**Process**:
1. Reads temporary OAuth cookies
2. Creates NextAuth session
3. Clears temporary cookies
4. Redirects to `returnTo` URL

## Environment Variables

### Backend (.env)

```env
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_CALLBACK_URL=http://localhost:5000/api/v1/auth/google/callback
FRONTEND_URL=http://localhost:3000
```

### Frontend (.env.local)

```env
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1
```

## Testing

### Manual Testing Flow

1. Click "Sign in with Google" button
2. Verify redirect to Google consent screen
3. Grant permissions
4. Verify redirect back to frontend
5. Verify user is logged in
6. Check session persists on page refresh
7. Verify logout works correctly

### Edge Cases to Test

- [ ] User denies Google consent
- [ ] Existing email/password user signs in with Google
- [ ] New user signs up with Google
- [ ] OAuth user attempts password change
- [ ] OAuth user attempts email/password login
- [ ] Token refresh after 15 minutes
- [ ] Session persistence across page reloads
- [ ] Multiple browser sessions

## Error Handling

### Backend Errors

| Error | HTTP Status | Redirect |
|-------|-------------|----------|
| OAuth denied | - | `/login?error=oauth_denied` |
| No authorization code | 400 | - |
| Google API failure | 500 | - |
| Account deactivated | 403 | - |
| Missing credentials | 500 | - |

### Frontend Errors

- **Missing cookies**: Shows error message, redirect to login
- **Invalid user data**: Shows error message
- **NextAuth sign-in failure**: Shows error message

## Future Enhancements

- [ ] Add more OAuth providers (Microsoft, Apple, etc.)
- [ ] Support account unlinking
- [ ] Support multiple OAuth providers per account
- [ ] Add OAuth-specific profile settings
- [ ] Implement OAuth token revocation

## Migration Notes

### Existing Users

No migration needed. Existing users can:
- Continue using email/password login
- Link their Google account by signing in with Google using same email

### Database Migration

Prisma schema already includes required fields. Run:

```bash
npx prisma generate
npx prisma db push
```

## References

- [Google OAuth 2.0 Documentation](https://developers.google.com/identity/protocols/oauth2)
- [NextAuth.js Documentation](https://next-auth.js.org/)
- [Prisma Schema Reference](https://www.prisma.io/docs/reference/api-reference/prisma-schema-reference)
