# 002 - Project Boilerplate Structure

**Feature:** Complete Project Structure & Boilerplate Code
**Status:** ✅ Completed
**Date:** June 8, 2026
**Author:** Development Team

---

## Overview

This document describes the complete boilerplate structure created for the Iqbal Book Depot backend, including all core utilities, middleware, templates, and configuration files needed for development.

---

## What Was Created

### 1. Utility Functions (`src/utils/`)

**Created Files:**
- ✅ `constants.ts` - Application-wide constants (HTTP status codes, error codes, roles, etc.)
- ✅ `errors.ts` - Custom error classes (ApiError, BadRequestError, UnauthorizedError, etc.)
- ✅ `logger.ts` - Winston logger configuration for structured logging
- ✅ `pagination.ts` - Pagination utilities (parse params, generate metadata)
- ✅ `response.ts` - Standardized API response helpers
- ✅ `index.ts` - Central export for all utilities

**Key Features:**
- Type-safe error handling with custom error classes
- Structured logging to console and files (error.log, combined.log)
- Consistent API response format
- Pagination helpers with validation

---

### 2. Middleware (`src/middleware/`)

**Created Files:**
- ✅ `error.middleware.ts` - Global error handler and 404 handler
- ✅ `auth.middleware.ts` - JWT authentication and authorization middleware
- ✅ `validate.middleware.ts` - Zod validation middleware factory
- ✅ `rateLimit.middleware.ts` - Rate limiting for auth and API endpoints
- ✅ `index.ts` - Central export for all middleware

**Key Features:**
- Comprehensive error handling with proper logging
- JWT token verification (ready for Better-auth integration)
- Role-based access control (RBAC)
- Zod schema validation for body, query, and params
- Rate limiting (5 req/15min for auth, 100 req/min for API)

---

### 3. Configuration (`src/config/`)

**Created Files:**
- ✅ `database.ts` - Prisma client singleton with connection management
- ✅ `jwt.ts` - JWT token generation and verification utilities
- ✅ `index.ts` - Central export for configurations

**Key Features:**
- Singleton pattern for Prisma client
- Graceful database connection/disconnection
- JWT token pair generation (access + refresh)
- Token verification with proper error handling

---

### 4. Core Application Files

**Created Files:**
- ✅ `src/app.ts` - Express application setup with middleware
- ✅ `src/server.ts` - Server entry point with graceful shutdown
- ✅ `src/types/express.d.ts` - Express type extensions
- ✅ `src/types/common.types.ts` - Shared TypeScript types

**Features:**
- Express app with security headers (Helmet)
- CORS configuration
- Request logging
- Graceful shutdown on SIGTERM/SIGINT
- Uncaught exception handling
- Type-safe request user attachment

---

### 5. Routes (`src/routes/`)

**Created Files:**
- ✅ `health.routes.ts` - Health check endpoints (/health, /health/db)
- ✅ `example.routes.ts` - Example route template (CRUD operations)
- ✅ `index.ts` - Central router for all routes

**Endpoints Implemented:**
- `GET /api/v1/health` - Basic health check
- `GET /api/v1/health/db` - Database connectivity check

---

### 6. Templates (Examples for Development)

**Created Files:**
- ✅ `src/controllers/example.controller.ts` - Controller template
- ✅ `src/services/example.service.ts` - Service template
- ✅ `src/validators/example.validator.ts` - Zod validator template

**Purpose:**
These are fully-documented templates showing:
- How to structure controllers (thin layer, call services)
- How to write services (business logic, Prisma queries)
- How to create Zod validation schemas
- How to handle pagination and errors
- Best practices for each layer

---

### 7. Testing Setup

**Created Files:**
- ✅ `tests/setup.ts` - Test environment configuration
- ✅ `tests/integration/health.test.ts` - Example integration test

**Features:**
- Jest + Supertest integration
- Example test for health check endpoint
- Test environment variables
- Ready for unit and integration tests

---

## Project Structure (Complete)

```
ibd-backend/
├── src/
│   ├── config/
│   │   ├── database.ts          ✅ Prisma client singleton
│   │   ├── jwt.ts               ✅ JWT utilities
│   │   └── index.ts             ✅ Config exports
│   │
│   ├── controllers/
│   │   ├── example.controller.ts ✅ Template
│   │   └── index.ts              ✅ Controller exports
│   │
│   ├── services/
│   │   ├── example.service.ts   ✅ Template
│   │   └── index.ts             ✅ Service exports
│   │
│   ├── middleware/
│   │   ├── auth.middleware.ts   ✅ JWT auth & RBAC
│   │   ├── error.middleware.ts  ✅ Error handler
│   │   ├── validate.middleware.ts ✅ Zod validation
│   │   ├── rateLimit.middleware.ts ✅ Rate limiting
│   │   └── index.ts             ✅ Middleware exports
│   │
│   ├── routes/
│   │   ├── health.routes.ts     ✅ Health check
│   │   ├── example.routes.ts    ✅ Template
│   │   └── index.ts             ✅ Route exports
│   │
│   ├── validators/
│   │   ├── example.validator.ts ✅ Template
│   │   └── index.ts             ✅ Validator exports
│   │
│   ├── types/
│   │   ├── express.d.ts         ✅ Express extensions
│   │   └── common.types.ts      ✅ Shared types
│   │
│   ├── utils/
│   │   ├── constants.ts         ✅ App constants
│   │   ├── errors.ts            ✅ Custom errors
│   │   ├── logger.ts            ✅ Winston logger
│   │   ├── pagination.ts        ✅ Pagination helpers
│   │   ├── response.ts          ✅ Response helpers
│   │   └── index.ts             ✅ Utility exports
│   │
│   ├── jobs/                    📁 For background jobs
│   ├── models/                  📁 (optional)
│   ├── db/                      📁 (optional)
│   ├── app.ts                   ✅ Express app
│   ├── server.ts                ✅ Server entry point
│   └── index.ts                 ⏳ (legacy, can remove)
│
├── prisma/                      📁 Prisma schema & migrations
├── tests/
│   ├── setup.ts                 ✅ Test configuration
│   ├── unit/
│   │   ├── services/            📁 Unit tests
│   │   └── utils/               📁 Utility tests
│   └── integration/
│       └── health.test.ts       ✅ Example integration test
│
├── scripts/                     📁 Utility scripts
├── spec/
│   ├── 001-project-configuration.md  ✅ Config documentation
│   └── 002-boilerplate-structure.md  ✅ This document
│
├── logs/                        📁 Log files (gitignored)
├── dist/                        📁 Compiled output (gitignored)
├── .env                         ✅ Environment variables
├── .env.example                 ✅ Env template
├── .gitignore                   ✅ Updated
├── .eslintrc.json               ✅ ESLint config
├── .prettierrc                  ✅ Prettier config
├── .editorconfig                ✅ Editor config
├── tsconfig.json                ✅ TypeScript config
├── jest.config.js               ✅ Jest config
├── package.json                 ✅ Dependencies & scripts
└── README.md                    ✅ Project documentation
```

---

## Key Design Patterns & Principles

### 1. Layered Architecture
```
Routes → Controllers → Services → Database
  ↓          ↓           ↓
Validation   Thin      Business Logic
Middleware   Layer     Data Access
```

### 2. Error Handling Strategy
- Custom error classes extending `ApiError`
- Global error middleware catches all errors
- Consistent error response format
- Proper HTTP status codes
- Development vs production error details

### 3. Validation Strategy
- Zod schemas in validators/
- Validation middleware applies schemas
- Type inference from Zod schemas
- Validate body, query, params separately

### 4. Authentication & Authorization
- JWT access tokens (15 min expiry)
- JWT refresh tokens (7 day expiry)
- Token verification middleware
- Role-based access control
- User attached to req.user

### 5. API Response Format
```typescript
// Success
{
  success: true,
  message: "Operation successful",
  data: { ... },
  meta: { page, limit, total, totalPages } // optional
}

// Error
{
  success: false,
  message: "Error description",
  error: {
    code: "ERROR_CODE",
    details: { ... } // optional, dev only
  }
}
```

---

## Path Aliases Configured

The following path aliases are available in TypeScript:

```typescript
import { prisma } from '@config/database';
import { authenticate } from '@middleware/auth.middleware';
import { sendSuccess } from '@utils/response';
import { BadRequestError } from '@utils/errors';
import * as userService from '@services/user.service';
import * as userController from '@controllers/user.controller';
import { createUserSchema } from '@validators/user.validator';
import { UserRole } from '@types/common.types';
```

**Configured in:**
- `tsconfig.json` - For TypeScript compilation
- `jest.config.js` - For Jest tests

---

## How to Use Templates

### Creating a New Feature (Example: Products)

1. **Create Validator** (`src/validators/product.validator.ts`):
```typescript
import { z } from 'zod';

export const createProductSchema = z.object({
  name: z.string().min(1).max(200),
  price: z.number().min(0),
  stockQuantity: z.number().int().min(0),
});
```

2. **Create Service** (`src/services/product.service.ts`):
```typescript
import { prisma } from '@config/database';

export const getAll = async () => {
  return await prisma.product.findMany();
};
```

3. **Create Controller** (`src/controllers/product.controller.ts`):
```typescript
import { sendSuccess } from '@utils/response';
import * as productService from '@services/product.service';

export const getProducts = async (req, res, next) => {
  try {
    const products = await productService.getAll();
    sendSuccess(res, products, 'Products retrieved');
  } catch (error) {
    next(error);
  }
};
```

4. **Create Routes** (`src/routes/product.routes.ts`):
```typescript
import { Router } from 'express';
import * as productController from '@controllers/product.controller';

const router = Router();
router.get('/', productController.getProducts);
export default router;
```

5. **Register Routes** (in `src/routes/index.ts`):
```typescript
import productRoutes from './product.routes.js';
router.use('/products', productRoutes);
```

6. **Export in index files** for clean imports

---

## Running the Application

### 1. Install Dependencies
```bash
npm install
```

### 2. Set Up Environment
```bash
cp .env.example .env
# Edit .env with your values
```

### 3. Set Up Database (when Prisma schema is ready)
```bash
npm run prisma:generate
npm run prisma:migrate
```

### 4. Start Development Server
```bash
npm run dev
```

**Server will start at:** `http://localhost:5000`
**API Base URL:** `http://localhost:5000/api/v1`
**Health Check:** `http://localhost:5000/api/v1/health`

### 5. Run Tests
```bash
npm run test
```

### 6. Build for Production
```bash
npm run build
npm run start
```

---

## Testing the API

### Health Check (curl)
```bash
# Basic health check
curl http://localhost:5000/api/v1/health

# Database health check
curl http://localhost:5000/api/v1/health/db

# Test 404
curl http://localhost:5000/api/v1/nonexistent
```

### Using Postman/Thunder Client
1. Import the base URL: `http://localhost:5000/api/v1`
2. Test health endpoint
3. Add Authorization header for protected routes: `Bearer <token>`

---

## Code Quality Commands

```bash
# Type checking
npm run type-check

# Linting
npm run lint
npm run lint:fix

# Formatting
npm run format
npm run format:check

# All checks before commit
npm run type-check && npm run lint && npm run format:check
```

---

## Logging

**Log Files:**
- `logs/error.log` - Error level logs only
- `logs/combined.log` - All logs
- Console - Colored output in development

**Log Levels:**
- error - Errors only
- warn - Warnings
- info - General information (default)
- debug - Detailed debugging

**Configuration:**
Set `LOG_LEVEL` in `.env` to change log level.

---

## Next Steps

### Immediate (Required for Functionality)

1. **Set Up Prisma Schema**
   - Create schema.prisma with all models
   - Run initial migration
   - Generate Prisma client

2. **Implement Authentication**
   - Better-auth integration
   - JWT token generation/verification
   - Password hashing with bcrypt
   - Email verification flow

3. **Create Feature Modules**
   - Products module
   - Cart module
   - Orders module
   - Users module
   - Categories module

### Short Term (Core Features)

4. **File Upload**
   - Multer middleware setup
   - Cloudinary integration
   - Image optimization

5. **Email Service**
   - Nodemailer setup
   - SendGrid integration
   - Email templates

6. **Background Jobs**
   - Bull/BullMQ setup
   - Redis connection
   - Email queue
   - Invoice generation queue

### Medium Term (Enhancement)

7. **API Documentation**
   - Swagger setup
   - Document all endpoints
   - Generate API docs

8. **Testing**
   - Unit tests for services
   - Integration tests for routes
   - Achieve 70%+ coverage

9. **Security Hardening**
   - Implement all security headers
   - Add request sanitization
   - Implement CSRF protection
   - Security audit

---

## Common Issues & Solutions

### Issue: Path aliases not working
**Solution:**
- Ensure `tsconfig.json` has correct paths
- Restart TypeScript server in IDE
- Run `npm run build` to regenerate

### Issue: ESLint errors on imports
**Solution:**
- Ensure `.js` extension in imports (ES modules)
- Run `npm run lint:fix`
- Check ESLint configuration

### Issue: Database connection fails
**Solution:**
- Check DATABASE_URL in .env
- Ensure Neon database is running
- Run `npm run prisma:generate`

### Issue: Tests fail with module not found
**Solution:**
- Check jest.config.js moduleNameMapper
- Ensure paths match tsconfig.json
- Run `npm install` again

---

## Security Checklist

✅ **Implemented:**
- Environment variables for secrets
- Helmet.js security headers
- CORS configuration
- Rate limiting
- Error handling (no stack traces in production)
- Input validation framework (Zod)
- Custom error classes
- Structured logging

⏳ **To Be Implemented:**
- JWT token verification (placeholder ready)
- Password hashing (bcrypt)
- Request sanitization
- CSRF tokens
- SQL injection prevention (via Prisma)
- File upload validation
- Better-auth integration

---

## Performance Considerations

**Implemented:**
- Singleton pattern for database client
- Connection pooling (via Prisma)
- Pagination helpers
- Structured logging

**To Implement:**
- Redis caching
- Query optimization
- Response compression
- Database indexing
- CDN for static assets

---

## References

- [Express.js Best Practices](https://expressjs.com/en/advanced/best-practice-performance.html)
- [TypeScript Best Practices](https://www.typescriptlang.org/docs/handbook/declaration-files/do-s-and-don-ts.html)
- [Prisma Best Practices](https://www.prisma.io/docs/guides/performance-and-optimization)
- [Winston Logging](https://github.com/winstonjs/winston)
- [Zod Validation](https://zod.dev/)

---

## Conclusion

The boilerplate structure provides a solid foundation for building the Iqbal Book Depot e-commerce backend. All core utilities, middleware, and patterns are in place, ready for feature implementation.

**Status:** ✅ **Ready for Feature Development**

**Next Phase:** Prisma Schema Setup & Database Migrations

---

**Last Updated:** June 8, 2026
**Status:** ✅ Boilerplate Complete
