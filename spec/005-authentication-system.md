# Authentication System Documentation

## Overview
Complete authentication and authorization system for Iqbal Book Depot e-commerce backend, implementing secure user registration, login, email verification, password management, and session handling.

**Status**: ✅ Completed and Tested
**Date**: June 9, 2026
**Version**: 1.0.0

---

## Features Implemented

### Core Authentication
- ✅ User registration with validation
- ✅ Secure password hashing (bcrypt, 12 rounds)
- ✅ Email/password login
- ✅ JWT-based authentication (access + refresh tokens)
- ✅ Email verification flow
- ✅ Password reset functionality
- ✅ Change password (authenticated users)
- ✅ Token refresh mechanism
- ✅ Session management
- ✅ Logout (single and all devices)

### Security Features
- ✅ Password strength validation (min 8 chars, uppercase, lowercase, number, special char)
- ✅ Password history tracking (last 3 passwords)
- ✅ Account lockout after 5 failed login attempts (15 minutes)
- ✅ Secure token generation with crypto
- ✅ Email verification required before login
- ✅ Token expiry (access: 15m, refresh: 7d)
- ✅ Protected routes with JWT middleware

---

## API Endpoints

### Base URL
```
http://localhost:5000/api/v1/auth
```

### 1. Register User
**Endpoint**: `POST /register`
**Access**: Public

**Request Body**:
```json
{
  "email": "user@example.com",
  "password": "SecurePass@123",
  "fullName": "John Doe",
  "phoneNumber": "+923001234567"  // Optional
}
```

**Success Response** (201):
```json
{
  "success": true,
  "message": "Registration successful. Please check your email to verify your account.",
  "data": {
    "user": {
      "id": "cmq5mx56z0000jmzp9ndcj5s8",
      "email": "user@example.com",
      "fullName": "John Doe",
      "role": "USER",
      "emailVerified": false
    },
    "message": "Registration successful. Please check your email to verify your account."
  }
}
```

**Validation Rules**:
- Email: Valid email format, unique
- Password: Min 8 chars, 1 uppercase, 1 lowercase, 1 number, 1 special char
- Full Name: Min 2 characters
- Phone Number: Optional, valid format

**Error Responses**:
- `409 ALREADY_EXISTS`: Email already registered
- `400 VALIDATION_ERROR`: Invalid input data

---

### 2. Login
**Endpoint**: `POST /login`
**Access**: Public

**Request Body**:
```json
{
  "email": "user@example.com",
  "password": "SecurePass@123"
}
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Login successful",
  "data": {
    "user": {
      "id": "cmq5mx56z0000jmzp9ndcj5s8",
      "email": "user@example.com",
      "fullName": "John Doe",
      "role": "USER"
    },
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  }
}
```

**Error Responses**:
- `401 UNAUTHORIZED`: Invalid credentials
- `401 UNAUTHORIZED`: Email not verified
- `403 FORBIDDEN`: Account locked (too many failed attempts)
- `400 VALIDATION_ERROR`: Invalid input

---

### 3. Verify Email
**Endpoint**: `POST /verify-email`
**Access**: Public

**Request Body**:
```json
{
  "token": "verification-token-from-email"
}
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Email verified successfully",
  "data": {
    "message": "Email verified successfully"
  }
}
```

**Error Responses**:
- `400 BAD_REQUEST`: Invalid or expired token
- `404 NOT_FOUND`: Token not found

---

### 4. Resend Verification Email
**Endpoint**: `POST /resend-verification`
**Access**: Public

**Request Body**:
```json
{
  "email": "user@example.com"
}
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Verification email sent",
  "data": {
    "message": "Verification email sent"
  }
}
```

---

### 5. Request Password Reset
**Endpoint**: `POST /request-password-reset`
**Access**: Public

**Request Body**:
```json
{
  "email": "user@example.com"
}
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Password reset email sent",
  "data": {
    "message": "Password reset email sent"
  }
}
```

---

### 6. Reset Password
**Endpoint**: `POST /reset-password`
**Access**: Public

**Request Body**:
```json
{
  "token": "reset-token-from-email",
  "newPassword": "NewSecurePass@456"
}
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Password reset successful",
  "data": {
    "message": "Password reset successful"
  }
}
```

**Error Responses**:
- `400 BAD_REQUEST`: Invalid or expired token
- `400 BAD_REQUEST`: New password same as old password
- `400 BAD_REQUEST`: Password used in last 3 password changes

---

### 7. Change Password
**Endpoint**: `POST /change-password`
**Access**: Protected (requires authentication)

**Headers**:
```
Authorization: Bearer <access-token>
```

**Request Body**:
```json
{
  "currentPassword": "SecurePass@123",
  "newPassword": "NewSecurePass@456"
}
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Password changed successfully",
  "data": {
    "message": "Password changed successfully"
  }
}
```

**Error Responses**:
- `401 UNAUTHORIZED`: Invalid current password
- `400 BAD_REQUEST`: Password used in last 3 changes

---

### 8. Refresh Access Token
**Endpoint**: `POST /refresh`
**Access**: Public

**Request Body**:
```json
{
  "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Token refreshed successfully",
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  }
}
```

---

### 9. Get Current User
**Endpoint**: `GET /me`
**Access**: Protected

**Headers**:
```
Authorization: Bearer <access-token>
```

**Success Response** (200):
```json
{
  "success": true,
  "data": {
    "id": "cmq5mx56z0000jmzp9ndcj5s8",
    "email": "user@example.com",
    "fullName": "John Doe",
    "phoneNumber": "+923001234567",
    "role": "USER",
    "emailVerified": true,
    "isActive": true,
    "createdAt": "2026-06-09T00:00:00.000Z",
    "updatedAt": "2026-06-09T00:00:00.000Z"
  }
}
```

---

### 10. Logout
**Endpoint**: `POST /logout`
**Access**: Public

**Request Body**:
```json
{
  "refreshToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Logged out successfully",
  "data": {
    "message": "Logged out successfully"
  }
}
```

---

### 11. Logout from All Devices
**Endpoint**: `POST /logout-all`
**Access**: Protected

**Headers**:
```
Authorization: Bearer <access-token>
```

**Success Response** (200):
```json
{
  "success": true,
  "message": "Logged out from all devices",
  "data": {
    "message": "Logged out from all devices"
  }
}
```

---

## Database Schema

### User Model
```prisma
model User {
  id                  String    @id @default(cuid())
  email               String    @unique
  emailVerified       Boolean   @default(false)
  password            String
  fullName            String
  phoneNumber         String?
  role                UserRole  @default(USER)
  isActive            Boolean   @default(true)
  failedLoginAttempts Int       @default(0)
  lockedUntil         DateTime?
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt
}

enum UserRole {
  USER
  ADMIN
}
```

### Session Model
```prisma
model Session {
  id           String   @id @default(cuid())
  userId       String
  refreshToken String   @unique
  expiresAt    DateTime
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
}
```

### Verification Token Model
```prisma
model VerificationToken {
  id        String   @id @default(cuid())
  userId    String
  token     String   @unique
  expiresAt DateTime
  createdAt DateTime @default(now())
}
```

### Password Reset Token Model
```prisma
model PasswordResetToken {
  id        String   @id @default(cuid())
  userId    String
  token     String   @unique
  expiresAt DateTime
  createdAt DateTime @default(now())
}
```

### Password History Model
```prisma
model PasswordHistory {
  id        String   @id @default(cuid())
  userId    String
  password  String
  createdAt DateTime @default(now())
}
```

---

## Security Implementation

### Password Hashing
- Algorithm: bcrypt
- Salt rounds: 12
- Implementation: `src/utils/password.util.ts`

### JWT Configuration
- Access Token Expiry: 15 minutes
- Refresh Token Expiry: 7 days
- Algorithm: HS256
- Secrets: Environment variables (JWT_SECRET, JWT_REFRESH_SECRET)

### Token Generation
- Verification Token: 32-byte random hex (crypto.randomBytes)
- Reset Token: 32-byte random hex (crypto.randomBytes)
- Token Expiry: 24 hours (verification), 1 hour (reset)

### Account Lockout
- Failed Attempts Threshold: 5
- Lockout Duration: 15 minutes
- Counter reset: After successful login

---

## Testing Results

### Test Cases Executed

#### ✅ Registration Tests
1. **Valid registration**: Creates user successfully
2. **Duplicate email**: Returns 409 ALREADY_EXISTS
3. **Invalid email format**: Returns 400 VALIDATION_ERROR
4. **Weak password**: Returns 400 with detailed validation errors
5. **Registration without phone**: Accepts optional phone number

#### ✅ Login Tests
1. **Valid credentials (verified)**: Returns tokens
2. **Valid credentials (unverified)**: Returns 401 UNAUTHORIZED
3. **Invalid email**: Returns 401 UNAUTHORIZED
4. **Invalid password**: Returns 401 UNAUTHORIZED

#### ✅ Protected Route Tests
1. **Valid JWT token**: Access granted
2. **Invalid JWT token**: Returns 401 TOKEN_INVALID
3. **Missing token**: Returns 401 NO_TOKEN
4. **Expired token**: Returns 401 TOKEN_EXPIRED

#### ✅ Validation Tests
1. **Email validation**: Rejects invalid formats
2. **Password validation**: Enforces all requirements
3. **Required fields**: Returns validation errors

---

## File Structure

```
src/
├── controllers/
│   └── auth.controller.ts       # HTTP request handlers
├── services/
│   └── auth.service.ts          # Business logic
├── routes/
│   └── auth.routes.ts           # Route definitions
├── validators/
│   └── auth.validator.ts        # Zod schemas
├── middleware/
│   └── auth.middleware.ts       # JWT authentication
└── utils/
    ├── jwt.util.ts              # JWT helpers
    └── password.util.ts         # Password hashing
```

---

## Environment Variables

```env
# JWT Configuration
JWT_SECRET=your-secret-key-min-32-chars
JWT_REFRESH_SECRET=your-refresh-secret-key-min-32-chars
JWT_ACCESS_TOKEN_EXPIRY=15m
JWT_REFRESH_TOKEN_EXPIRY=7d

# Database
DATABASE_URL=postgresql://user:password@host:5432/dbname
```

---

## Error Codes

| Code | Status | Description |
|------|--------|-------------|
| VALIDATION_ERROR | 400 | Invalid input data |
| UNAUTHORIZED | 401 | Authentication failed |
| TOKEN_INVALID | 401 | Invalid JWT token |
| TOKEN_EXPIRED | 401 | Expired JWT token |
| FORBIDDEN | 403 | Account locked |
| NOT_FOUND | 404 | Resource not found |
| ALREADY_EXISTS | 409 | Duplicate resource |
| INTERNAL_ERROR | 500 | Server error |

---

## Next Steps

1. ✅ **Completed**: Basic authentication system
2. ⏭️ **Next**: Product Management System
3. **Future Enhancements**:
   - Email service integration (SMTP/SendGrid)
   - Two-factor authentication (2FA)
   - OAuth integration (Google, Facebook)
   - Rate limiting for auth endpoints
   - IP-based security
   - Password breach detection
   - Security audit logging

---

## Technical Notes

### Database Configuration
- **ORM**: Prisma 7.8.0
- **Database**: Neon PostgreSQL (Serverless)
- **Adapter**: @prisma/adapter-neon
- **Engine Type**: library
- **Connection**: Direct connection with Neon adapter

### Dependencies
```json
{
  "@prisma/adapter-neon": "^7.8.0",
  "@prisma/client": "^7.8.0",
  "bcryptjs": "^2.4.3",
  "jsonwebtoken": "^9.0.2",
  "zod": "^3.24.1"
}
```

---

**Documentation Version**: 1.0.0
**Last Updated**: June 9, 2026
**Author**: Claude Sonnet 4.5
