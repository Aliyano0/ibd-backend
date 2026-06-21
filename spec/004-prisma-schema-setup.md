# 004 - Prisma Schema & Database Setup

**Date:** 2026-06-08
**Status:** Completed ✅

## Overview
Set up complete Prisma ORM schema for Iqbal Book Depot e-commerce backend with Neon PostgreSQL serverless database.

## What Was Accomplished

### 1. Database Schema Design
Created comprehensive Prisma schema with 23 models covering:

#### Authentication & Authorization
- `User` - User accounts with email verification, role-based access
- `Session` - JWT refresh token management
- `VerificationToken` - Email verification tokens
- `PasswordResetToken` - Password reset tokens
- `PasswordHistory` - Password history for preventing reuse

#### Product Catalog
- `Category` - Hierarchical category structure (parent-child)
- `Product` - Main product catalog with stock, pricing, ratings
- `ProductVariant` - Product variations (size, color, etc.)
- `ProductImage` - Multiple images per product
- `ProductSpecification` - Product specs as key-value pairs
- `InventoryLog` - Stock change history tracking
- `Review` - Product reviews and ratings (1-5 stars)

#### Shopping Cart
- `Cart` - User shopping carts
- `CartItem` - Items in cart with quantities

#### Addresses
- `Address` - User shipping/billing addresses

#### Orders & Fulfillment
- `Order` - Order information with status tracking
- `OrderItem` - Items in each order with pricing snapshot
- `Payment` - Payment records (COD, Bank Transfer, Online)
- `Invoice` - Invoice generation records

### 2. Database Configuration
- **Database:** Neon PostgreSQL (Serverless)
- **ORM:** Prisma 7.8.0
- **Connection:** Configured in `prisma.config.ts` (Prisma 7 approach)
- **Region:** ap-southeast-1 (Singapore)

### 3. Migration Applied
- **Migration:** `20260607215811_initial_schema`
- **Status:** Successfully applied to database
- **Tables Created:** All 23 models created with proper indexes and constraints

### 4. TypeScript Fixes
Fixed multiple TypeScript compilation errors:
- Path alias configuration (updated tsconfig.json baseUrl)
- Type-only imports for Express types (verbatimModuleSyntax compliance)
- JWT SignOptions type casting
- Zod validation types (ZodTypeAny instead of AnyZodObject)
- Unused variable warnings resolved
- Exported PaginationMeta interface

### 5. Testing & Verification
- ✅ TypeScript compilation: `npm run type-check` - No errors
- ✅ Prisma Client generated successfully
- ✅ Database migration applied
- ✅ Server starts without errors
- ✅ Health check endpoint: `GET /api/v1/health` - Working
- ✅ Database health check: `GET /api/v1/health/db` - Working

## Schema Highlights

### Key Features Implemented

1. **Authentication System**
   - Email verification with expiring tokens
   - Password reset functionality
   - JWT-based sessions with refresh tokens
   - Role-based access control (USER/ADMIN)
   - Failed login attempt tracking with account lockout

2. **Product Management**
   - Hierarchical categories (parent-child relationships)
   - Product variants support
   - Multiple images per product
   - Custom specifications (key-value)
   - Stock quantity tracking
   - Low stock threshold alerts
   - Locally manufactured flag
   - Average rating and review count

3. **Inventory Tracking**
   - Complete stock change history
   - Addition/Deduction/Adjustment types
   - Reason tracking
   - Created by tracking

4. **Order Processing**
   - Order status: PENDING → CONFIRMED → PROCESSING → SHIPPED → DELIVERED
   - Payment methods: COD, Bank Transfer, Online (for future)
   - Payment status tracking
   - Order tracking numbers
   - Estimated delivery dates
   - Order cancellation support

5. **Review System**
   - 1-5 star ratings
   - Text reviews with title
   - Verified purchase flag
   - Admin moderation (approval system)

### Database Indexes
All critical queries optimized with indexes:
- User email lookup
- Product slug/SKU lookup
- Category slug lookup
- Order number lookup
- Session refresh token lookup
- Product filtering (featured, new arrivals, locally manufactured)
- Date-based queries (orders, inventory logs)

## Files Modified/Created

### Created
- `prisma/schema.prisma` - Complete database schema
- `prisma/migrations/20260607215811_initial_schema/migration.sql` - Initial migration
- `spec/004-prisma-schema-setup.md` - This documentation

### Modified
- `tsconfig.json` - Fixed baseUrl for path aliases
- `src/config/jwt.ts` - Fixed SignOptions type casting
- `src/middleware/validate.middleware.ts` - Fixed Zod types, type-only imports
- `src/middleware/auth.middleware.ts` - Type-only imports, removed unused variables
- `src/middleware/error.middleware.ts` - Type-only imports
- `src/controllers/example.controller.ts` - Type-only imports, fixed unused variables
- `src/services/example.service.ts` - Fixed unused variable warnings
- `src/routes/health.routes.ts` - Type-only imports
- `src/utils/errors.ts` - Fixed UnauthorizedError to accept custom error codes
- `src/utils/pagination.ts` - Exported interfaces
- `src/config/database.ts` - Fixed error handler type
- `.env` - Updated with new Neon database URL

## Environment Configuration

```env
DATABASE_URL="postgresql://neondb_owner:npg_F5lESMuY1NTP@ep-holy-pond-aofm6mcb.c-2.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"
```

## Commands Used

```bash
# Generate Prisma Client
npx prisma generate

# Create and apply migration
npx prisma migrate dev --name initial_schema

# Reinstall dependencies for Linux/WSL
rm -rf node_modules && npm install

# Run type checking
npm run type-check

# Start development server
npm run dev
```

## API Endpoints Verified

### Health Check
```bash
GET http://localhost:5000/api/v1/health
Response: 200 OK
{
  "success": true,
  "message": "Service is healthy",
  "data": {
    "status": "healthy",
    "timestamp": "2026-06-07T22:18:55.371Z",
    "uptime": 87.025317735,
    "environment": "development",
    "version": "1.0.0",
    "apiVersion": "v1"
  }
}
```

### Database Health Check
```bash
GET http://localhost:5000/api/v1/health/db
Response: 200 OK
{
  "success": true,
  "message": "Database connection is healthy",
  "data": {
    "status": "healthy",
    "database": "connected",
    "timestamp": "2026-06-07T22:18:56.832Z"
  }
}
```

## Next Steps

### Immediate Next Steps
1. ✅ Schema setup complete
2. ✅ Server running and tested
3. ⏳ Create authentication endpoints (register, login, verify email)
4. ⏳ Create product management endpoints
5. ⏳ Create cart endpoints
6. ⏳ Create order endpoints

### Future Enhancements
- Add database seeding script for initial categories
- Create admin user creation script
- Implement Better-auth integration
- Add email service integration (SendGrid/AWS SES)
- Add file upload service (Cloudinary/AWS S3)
- Add invoice PDF generation
- Add order tracking email notifications

## Technical Notes

### Prisma 7 Changes
- Database URL moved from `schema.prisma` to `prisma.config.ts`
- `datasource db` block simplified (no url/directUrl in schema)
- Migration tool reads from `prisma.config.ts` automatically

### WSL Environment
- Had to reinstall `node_modules` for Linux architecture
- esbuild binaries needed to match Linux platform
- Fixed by removing Windows binaries and reinstalling

### TypeScript Strict Mode
- Project uses strict TypeScript configuration
- All type errors resolved
- Path aliases working correctly with `@/` prefix

## Conclusion
✅ Database schema fully implemented and migrated
✅ All TypeScript errors resolved
✅ Server running successfully
✅ Basic health checks working
✅ Ready for feature development
