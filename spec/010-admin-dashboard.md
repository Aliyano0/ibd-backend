# Admin Dashboard APIs - Implementation Documentation

## Overview

The Admin Dashboard APIs provide comprehensive administrative capabilities for managing the Iqbal Book Depot e-commerce platform. This system enables administrators to monitor business metrics, manage users, generate reports, and track inventory levels.

**Status**: ✅ Completed and Tested
**Date**: June 10, 2026
**Version**: 1.0.0

## System Architecture

### Components

1. **Routes** (`src/routes/admin.routes.ts`)
   - Endpoint definitions with middleware chain
   - All routes require ADMIN role authentication

2. **Controllers** (`src/controllers/admin.controller.ts`)
   - HTTP request/response handling
   - Input validation and error handling

3. **Services** (`src/services/admin.service.ts`)
   - Business logic implementation
   - Complex database queries and aggregations

4. **Validators** (`src/validators/admin.validator.ts`)
   - Zod schemas for request validation
   - Query parameter coercion and defaults

5. **Middleware**
   - Authentication (`src/middleware/auth.middleware.ts`)
   - Role-based authorization (`src/middleware/role.middleware.ts`)
   - Request validation (`src/middleware/validate.middleware.ts`)

## API Endpoints

### 1. Dashboard Statistics

**Endpoint**: `GET /api/v1/admin/dashboard/stats`

**Description**: Retrieves comprehensive dashboard statistics including order counts, revenue, customer metrics, and top-selling products.

**Authentication**: Required (ADMIN role)

**Query Parameters**:
```typescript
{
  period?: 'daily' | 'weekly' | 'monthly' | 'yearly' // Default: 'monthly'
  startDate?: Date  // Optional custom start date
  endDate?: Date    // Optional custom end date
}
```

**Response Example**:
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "period": "monthly",
    "dateRange": {
      "from": "2026-05-31T19:00:00.000Z",
      "to": "2026-06-10T19:46:55.371Z"
    },
    "orders": {
      "total": 2,
      "pending": 0,
      "confirmed": 0,
      "processing": 1,
      "shipped": 0,
      "delivered": 0,
      "cancelled": 1
    },
    "revenue": {
      "total": 59.98,
      "currency": "PKR"
    },
    "customers": {
      "total": 4,
      "new": 4
    },
    "lowStockCount": 0,
    "recentOrders": [...],
    "topSellingProducts": [...]
  }
}
```

**Business Logic**:
- Calculates date range based on period or custom dates
- Counts orders by status (PENDING, CONFIRMED, PROCESSING, SHIPPED, DELIVERED, CANCELLED)
- Aggregates revenue from non-cancelled orders (DELIVERED, PROCESSING, SHIPPED, CONFIRMED)
- Counts total customers (role='USER') and new customers in period
- Fetches recent 10 orders with user and item details
- Identifies top 10 selling products by quantity sold
- Counts products with stock <= lowStockThreshold

### 2. Low Stock Products

**Endpoint**: `GET /api/v1/admin/products/low-stock`

**Description**: Returns products with stock quantities below their configured thresholds.

**Authentication**: Required (ADMIN role)

**Query Parameters**:
```typescript
{
  page?: number      // Default: 1
  limit?: number     // Default: 20, Max: 100
  threshold?: number // Optional: Override product's lowStockThreshold
}
```

**Response Example**:
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "products": [],
    "pagination": {
      "total": 0,
      "page": 1,
      "limit": 5,
      "totalPages": 0
    }
  }
}
```

**Business Logic**:
- Fetches all active products ordered by stockQuantity ascending
- Filters products where stockQuantity <= lowStockThreshold (or custom threshold)
- Includes category and primary image for each product
- Implements pagination on filtered results

### 3. User Management - List Users

**Endpoint**: `GET /api/v1/admin/users`

**Description**: Lists all users with filtering, searching, and sorting capabilities.

**Authentication**: Required (ADMIN role)

**Query Parameters**:
```typescript
{
  page?: number           // Default: 1
  limit?: number          // Default: 20, Max: 100
  search?: string         // Search in fullName, email, phoneNumber
  role?: 'USER' | 'ADMIN' // Filter by role
  isActive?: boolean      // Filter by active status
  sortBy?: string         // Default: 'createdAt'
  sortOrder?: 'asc' | 'desc' // Default: 'desc'
}
```

**Response Example**:
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "users": [
      {
        "id": "cmq77fjsc0002djzp4rpa3i4q",
        "email": "reviewer1@example.com",
        "fullName": "Test Reviewer",
        "phoneNumber": null,
        "role": "ADMIN",
        "isActive": true,
        "emailVerified": true,
        "createdAt": "2026-06-09T22:21:36.876Z",
        "updatedAt": "2026-06-10T18:52:24.788Z",
        "_count": {
          "orders": 0,
          "reviews": 1
        }
      }
    ],
    "pagination": {
      "total": 8,
      "page": 1,
      "limit": 5,
      "totalPages": 2
    }
  }
}
```

**Business Logic**:
- Case-insensitive search across fullName, email, and phoneNumber
- Filters by role and active status when provided
- Includes order and review counts for each user
- Supports flexible sorting by any user field

### 4. User Management - Update Role

**Endpoint**: `PUT /api/v1/admin/users/:id/role`

**Description**: Updates a user's role (USER or ADMIN).

**Authentication**: Required (ADMIN role)

**Request Body**:
```typescript
{
  role: 'USER' | 'ADMIN'
}
```

**Response Example**:
```json
{
  "success": true,
  "message": "User role updated successfully",
  "data": {
    "id": "cmq75zra50000m0zp5u88l65o",
    "email": "testuser2@example.com",
    "fullName": "Test User 2",
    "role": "ADMIN",
    "isActive": true,
    "createdAt": "2026-06-09T21:41:20.477Z",
    "updatedAt": "2026-06-10T19:44:29.720Z"
  }
}
```

**Business Logic**:
- Validates user exists before updating
- Updates role to specified value
- Returns updated user information

### 5. User Management - Update Status

**Endpoint**: `PUT /api/v1/admin/users/:id/status`

**Description**: Activates or deactivates a user account.

**Authentication**: Required (ADMIN role)

**Request Body**:
```typescript
{
  isActive: boolean
}
```

**Response Example**:
```json
{
  "success": true,
  "message": "User status updated successfully",
  "data": {
    "id": "cmq75zra50000m0zp5u88l65o",
    "email": "testuser2@example.com",
    "fullName": "Test User 2",
    "role": "ADMIN",
    "isActive": false,
    "createdAt": "2026-06-09T21:41:20.477Z",
    "updatedAt": "2026-06-10T19:44:30.519Z"
  }
}
```

**Business Logic**:
- Validates user exists before updating
- Prevents deactivating the last active admin (safety check)
- Updates isActive status
- Returns updated user information

**Safety Features**:
- Cannot deactivate last active ADMIN user
- Prevents system lockout scenarios

### 6. Reports - Sales Report

**Endpoint**: `GET /api/v1/admin/reports?type=sales`

**Description**: Generates comprehensive sales report for specified period.

**Authentication**: Required (ADMIN role)

**Query Parameters**:
```typescript
{
  type: 'sales'
  period?: 'daily' | 'weekly' | 'monthly' // Default: 'monthly'
  startDate?: Date  // Optional custom start date
  endDate?: Date    // Optional custom end date
}
```

**Response Example**:
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "period": "monthly",
    "dateRange": {
      "from": "2026-05-31T19:00:00.000Z",
      "to": "2026-06-10T19:37:14.931Z"
    },
    "summary": {
      "totalOrders": 2,
      "totalRevenue": 209.93,
      "averageOrderValue": 104.965,
      "ordersByStatus": {
        "PROCESSING": 1,
        "CANCELLED": 1
      },
      "ordersByPaymentMethod": {
        "COD": 2
      }
    },
    "orders": [...]
  }
}
```

**Business Logic**:
- Fetches all orders in date range with user and item details
- Calculates total orders, revenue, and average order value
- Groups orders by status and payment method
- Returns detailed order list for export

### 7. Reports - Inventory Report

**Endpoint**: `GET /api/v1/admin/reports?type=inventory`

**Description**: Generates comprehensive inventory report.

**Authentication**: Required (ADMIN role)

**Query Parameters**:
```typescript
{
  type: 'inventory'
}
```

**Response Example**:
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "summary": {
      "totalProducts": 1,
      "totalStockValue": 2039.32,
      "lowStockProducts": 0,
      "outOfStockProducts": 0
    },
    "products": [
      {
        "id": "cmq6wqnlm0003cczpx6u5rtda",
        "name": "Introduction to Programming",
        "sku": "BOOK-001",
        "category": "Books",
        "price": 29.99,
        "stockQuantity": 68,
        "lowStockThreshold": 10,
        "stockValue": 2039.32,
        "status": "IN_STOCK"
      }
    ]
  }
}
```

**Business Logic**:
- Fetches all active products with category information
- Calculates total stock value (price × stockQuantity)
- Counts low stock products (stockQuantity <= lowStockThreshold)
- Counts out of stock products (stockQuantity = 0)
- Assigns status: OUT_OF_STOCK, LOW_STOCK, or IN_STOCK

### 8. Reports - Customer Report

**Endpoint**: `GET /api/v1/admin/reports?type=customers`

**Description**: Generates customer analytics report with lifetime value.

**Authentication**: Required (ADMIN role)

**Query Parameters**:
```typescript
{
  type: 'customers'
  period?: 'daily' | 'weekly' | 'monthly' // Default: 'monthly'
  startDate?: Date  // Optional custom start date
  endDate?: Date    // Optional custom end date
}
```

**Response Example**:
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "period": "monthly",
    "dateRange": {
      "from": "2026-05-31T19:00:00.000Z",
      "to": "2026-06-10T19:46:58.487Z"
    },
    "summary": {
      "totalCustomers": 4,
      "activeCustomers": 4,
      "customersWithOrders": 1,
      "totalRevenue": 149.95
    },
    "customers": [...]
  }
}
```

**Business Logic**:
- Fetches all customers (role='USER') with orders in period
- Calculates total spent per customer (sum of order totals)
- Calculates average order value per customer
- Includes order and review counts
- Provides customer lifetime value analysis

## Authentication & Authorization

### Middleware Chain

All admin routes follow this middleware chain:
```
Request → authenticate → requireRole('ADMIN') → validate → controller
```

1. **authenticate**: Verifies JWT token and attaches user to request
2. **requireRole('ADMIN')**: Ensures user has ADMIN role
3. **validate**: Validates request query/body against Zod schemas
4. **controller**: Handles business logic

### JWT Token Structure

```typescript
{
  userId: string
  email: string
  role: 'USER' | 'ADMIN'
}
```

### Authorization Rules

- All admin endpoints require authenticated user with role='ADMIN'
- Non-admin users receive 403 Forbidden error
- Invalid or expired tokens receive 401 Unauthorized error

## Data Validation

### Query Parameter Coercion

Zod schemas use `.coerce` for type safety:

```typescript
z.coerce.number()    // Converts string "1" to number 1
z.coerce.boolean()   // Converts string "true" to boolean true
z.coerce.date()      // Converts string to Date object
```

### Service Layer Type Conversion

Additional `Number()` conversions in service layer ensure Prisma compatibility:

```typescript
const page = Number(query.page) || 1;
const limit = Number(query.limit) || 20;
```

This handles cases where Zod coercion validates but doesn't convert the runtime type.

## Error Handling

### Common Errors

1. **NotFoundError** (404): User not found when updating role/status
2. **ForbiddenError** (403): Attempting to deactivate last admin
3. **UnauthorizedError** (401): Invalid or expired token
4. **ValidationError** (400): Invalid query parameters or request body

### Error Response Format

```json
{
  "success": false,
  "message": "Error message",
  "error": {
    "code": "ERROR_CODE",
    "details": "Detailed error information"
  }
}
```

## Database Queries

### Performance Optimizations

1. **Parallel Queries**: Uses `Promise.all()` for independent queries
2. **Selective Fields**: Only fetches required fields with `select`
3. **Eager Loading**: Uses `include` to prevent N+1 queries
4. **Aggregations**: Leverages Prisma aggregations for efficient calculations

### Example: Dashboard Stats Query Strategy

```typescript
// Parallel execution of independent queries
const [
  totalOrders,
  pendingOrders,
  revenueResult,
  recentOrders,
  topProducts,
  // ...
] = await Promise.all([...]);
```

## Testing Summary

### Test Results

✅ **Dashboard Stats** (`GET /admin/dashboard/stats`)
- Successfully returns order statistics by status
- Calculates revenue correctly from completed orders
- Identifies top-selling products
- Counts customers and low stock items

✅ **Low Stock Products** (`GET /admin/products/low-stock`)
- Returns products below threshold
- Implements pagination correctly
- Includes category and image data

✅ **User Listing** (`GET /admin/users`)
- Supports search across multiple fields
- Filters by role and active status
- Includes order and review counts
- Implements pagination and sorting

✅ **User Role Update** (`PUT /admin/users/:id/role`)
- Successfully updates user role
- Validates user existence
- Returns updated user data

✅ **User Status Update** (`PUT /admin/users/:id/status`)
- Successfully activates/deactivates users
- Prevents deactivating last admin
- Returns updated user data

✅ **Sales Report** (`GET /admin/reports?type=sales`)
- Generates comprehensive sales data
- Groups by status and payment method
- Calculates averages correctly

✅ **Inventory Report** (`GET /admin/reports?type=inventory`)
- Lists all products with stock status
- Calculates stock values
- Identifies low/out-of-stock items

✅ **Customer Report** (`GET /admin/reports?type=customers`)
- Calculates customer lifetime value
- Tracks orders in period
- Provides customer analytics

### Test Coverage

- All endpoints tested with valid admin token
- Edge cases tested (empty results, pagination)
- Authorization tested (requires ADMIN role)
- Validation tested (query parameters)

## Implementation Challenges & Solutions

### Challenge 1: Invalid Role References

**Problem**: Initial implementation used `['USER', 'CUSTOMER']` for filtering, but Prisma schema only has `USER` and `ADMIN` roles.

**Solution**: Changed all customer filters to use `role: 'USER'` instead of `role: { in: ['USER', 'CUSTOMER'] }`.

**Files Modified**:
- `src/services/admin.service.ts` (lines 236-251, 676-679)

### Challenge 2: Query Parameter Type Conversion

**Problem**: Zod coercion validates strings but doesn't convert runtime types, causing Prisma validation errors.

**Solution**: Added explicit `Number()` conversions in service layer after Zod validation.

**Example**:
```typescript
const page = Number(query.page) || 1;
const limit = Number(query.limit) || 20;
```

### Challenge 3: Validation Middleware Signature

**Problem**: Routes passed `{ query: schema }` but validate middleware expected single schema.

**Solution**: Modified validate middleware to accept object with optional `body`, `query`, and `params` schemas.

### Challenge 4: JWT Token Payload

**Problem**: Token generation script only included `userId`, but JWT verification expected `userId`, `email`, and `role`.

**Solution**: Updated token generation to include all required fields in payload.

## Files Created/Modified

### Created Files

1. `src/validators/admin.validator.ts` - Zod validation schemas
2. `src/services/admin.service.ts` - Business logic implementation
3. `src/controllers/admin.controller.ts` - HTTP request handlers
4. `src/routes/admin.routes.ts` - Route definitions
5. `src/middleware/role.middleware.ts` - Role-based authorization
6. `generate-token.ts` - Utility for generating admin JWT tokens
7. `unlock-admin.ts` - Utility for unlocking locked admin accounts

### Modified Files

1. `src/app.ts` - Added admin routes to application
2. `src/middleware/validate.middleware.ts` - Updated to accept object schema format

## Security Considerations

1. **Role-Based Access Control**: All endpoints require ADMIN role
2. **Admin Protection**: Cannot deactivate last active admin
3. **Input Validation**: All inputs validated with Zod schemas
4. **Authentication**: JWT tokens with expiration
5. **Error Messages**: Generic error messages to prevent information leakage

## Future Enhancements

1. **Export Functionality**: Add CSV/Excel export for reports
2. **Email Notifications**: Alert admins for low stock/critical events
3. **Audit Logging**: Track all admin actions for compliance
4. **Advanced Filters**: More granular filtering options
5. **Bulk Operations**: Bulk user management operations
6. **Dashboard Widgets**: Customizable dashboard layout
7. **Real-time Updates**: WebSocket for live dashboard updates

## Conclusion

The Admin Dashboard APIs system is fully functional and provides comprehensive administrative capabilities for the Iqbal Book Depot platform. All endpoints have been tested and are working correctly with proper authentication, authorization, and error handling in place.

The system follows best practices for API design, security, and performance, with clear separation of concerns across routes, controllers, and services layers.
