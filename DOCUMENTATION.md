# Iqbal Book Depot - Backend Documentation

**Version:** 1.2.0
**Last Updated:** September 24, 2026
**Status:** Production Ready

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Tech Stack](#tech-stack)
4. [Getting Started](#getting-started)
5. [Database Schema](#database-schema)
6. [API Endpoints](#api-endpoints)
7. [Authentication & Authorization](#authentication--authorization)
8. [Features](#features)
9. [Performance & Optimization](#performance--optimization)
10. [Deployment](#deployment)
11. [Development Guide](#development-guide)
12. [Testing](#testing)
13. [Security](#security)

---

## Overview

Iqbal Book Depot Backend is a robust RESTful API built for an e-commerce platform specializing in stationery items and locally-manufactured registers/journals. The system provides comprehensive product management, user authentication, shopping cart, order processing, and admin capabilities.

### Key Capabilities

- **User Management**: Registration, login, email verification, profile management, Google OAuth
- **Product Catalog**: Multi-category products with variants, images, specifications
- **Shopping Cart**: Persistent cart with quantity management
- **Order Management**: Order placement, tracking, status updates, automated status progression
- **Payment Processing**: COD and Bank Transfer support
- **Admin Dashboard**: Product management, order processing, user management
- **Review System**: Product reviews and ratings
- **Badge System**: Manual and automatic product badges
- **File Upload**: Image upload via Cloudinary integration
- **Email System**: Transactional emails for verification and notifications

---

## Architecture

### System Architecture

```
┌─────────────────┐
│   Next.js       │
│   Frontend      │
│  (Port 3000)    │
└────────┬────────┘
         │ HTTP/REST
         ▼
┌─────────────────┐
│   Express.js    │
│   Backend API   │
│  (Port 5000)    │
└────────┬────────┘
         │
    ┌────┴────┐
    │         │
    ▼         ▼
┌────────┐ ┌──────────┐
│ Neon   │ │Cloudinary│
│Postgres│ │  Images  │
└────────┘ └──────────┘
```

### Application Structure

```
ibd-backend/
├── src/
│   ├── config/          # Configuration files
│   │   ├── database.ts  # Prisma client setup
│   │   ├── cloudinary.ts
│   │   └── email.ts
│   ├── controllers/     # Request handlers
│   │   ├── auth.controller.ts
│   │   ├── product.controller.ts
│   │   ├── cart.controller.ts
│   │   ├── order.controller.ts
│   │   ├── review.controller.ts
│   │   ├── user.controller.ts
│   │   └── admin.controller.ts
│   ├── middleware/      # Express middleware
│   │   ├── auth.middleware.ts
│   │   ├── error.middleware.ts
│   │   ├── upload.middleware.ts
│   │   └── validation.middleware.ts
│   ├── routes/          # API routes
│   │   ├── auth.routes.ts
│   │   ├── product.routes.ts
│   │   ├── cart.routes.ts
│   │   ├── order.routes.ts
│   │   ├── review.routes.ts
│   │   ├── user.routes.ts
│   │   └── admin.routes.ts
│   ├── services/        # Business logic
│   │   ├── auth.service.ts
│   │   ├── product.service.ts
│   │   ├── cart.service.ts
│   │   ├── order.service.ts
│   │   ├── review.service.ts
│   │   ├── user.service.ts
│   │   └── email.service.ts
│   ├── validators/      # Zod validation schemas
│   │   ├── auth.validator.ts
│   │   ├── product.validator.ts
│   │   ├── cart.validator.ts
│   │   ├── order.validator.ts
│   │   ├── review.validator.ts
│   │   └── user.validator.ts
│   ├── utils/           # Helper functions
│   │   ├── logger.ts
│   │   ├── response.ts
│   │   └── asyncHandler.ts
│   └── server.ts        # Application entry point
├── prisma/
│   ├── schema.prisma    # Database schema
│   └── migrations/      # Database migrations
├── specs/               # Feature specifications
└── tests/               # Test files
```

---

## Tech Stack

### Core Technologies

| Component | Technology | Version |
|-----------|-----------|---------|
| Runtime | Node.js | 20.x |
| Framework | Express.js | 5.2.1 |
| Language | TypeScript | 5.7.3 |
| Database | PostgreSQL (Neon) | Latest |
| ORM | Prisma | 7.8.0 |
| Validation | Zod | 4.4.3 |
| Authentication | JWT | jsonwebtoken 9.0.2 |
| File Storage | Cloudinary | cloudinary 2.6.2 |
| Email | Nodemailer | 6.9.17 |
| Logging | Winston | 3.17.0 |
| Testing | Jest + Supertest | Latest |

### Key Libraries

- **bcryptjs**: Password hashing
- **cookie-parser**: Cookie parsing
- **cors**: CORS handling
- **helmet**: Security headers
- **express-rate-limit**: Rate limiting
- **multer**: File upload handling
- **uuid**: Unique ID generation

---

## Getting Started

### Prerequisites

- Node.js 20.x or higher
- PostgreSQL database (Neon recommended)
- Cloudinary account (for image uploads)
- SMTP server (for emails)

### Installation

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd ibd-backend
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Set up environment variables**
   Create `.env` file:
   ```env
   # Database
   # IMPORTANT: Use sslmode=verify-full for maximum security
   # This prevents SSL mode deprecation warnings and ensures certificate verification
   DATABASE_URL="postgresql://user:pass@host:5432/db?sslmode=verify-full"
   DIRECT_URL="postgresql://user:pass@host:5432/db?sslmode=verify-full"
   # Neon: the pooled host (contains `-pooler`) is for the application, and the
   # unpooled one is for migrations. DATABASE_URL is what the server connects with
   # (src/config/database.ts prefers it, falling back to DIRECT_URL); the Prisma CLI
   # always uses DIRECT_URL (prisma.config.ts). Full explanation in .env.example.

   # JWT
   JWT_SECRET="your-jwt-secret-min-32-characters"
   JWT_REFRESH_SECRET="your-refresh-secret-min-32-characters"
   JWT_ACCESS_EXPIRES_IN="15m"
   JWT_REFRESH_EXPIRES_IN="7d"

   # Google OAuth (See GOOGLE_OAUTH_SETUP.md for setup instructions)
   GOOGLE_CLIENT_ID="your-client-id.apps.googleusercontent.com"
   GOOGLE_CLIENT_SECRET="your-client-secret"
   GOOGLE_CALLBACK_URL="http://localhost:5000/api/v1/auth/google/callback"

   # Cloudinary
   CLOUDINARY_CLOUD_NAME="your-cloud-name"
   CLOUDINARY_API_KEY="your-api-key"
   CLOUDINARY_API_SECRET="your-api-secret"

   # Email
   EMAIL_HOST="smtp.gmail.com"
   EMAIL_PORT="587"
   EMAIL_SECURE="false"
   EMAIL_USER="your-email@gmail.com"
   EMAIL_PASSWORD="your-app-password"
   EMAIL_FROM="noreply@iqbalbookdepot.com"

   # Server
   PORT="5000"
   NODE_ENV="development"
   FRONTEND_URL="http://localhost:3000"
   LOG_LEVEL="info"

   # CSRF — REQUIRED at boot (min 32 chars). Signs guest-checkout tokens.
   # The app refuses to start without it; there is no fallback secret.
   CSRF_SECRET="your-csrf-secret-min-32-characters"

   # Scheduled jobs (abandoned-cart emails, cleanup, payment reconciliation)
   # Set to "false" to run the API without in-process cron jobs
   JOBS_ENABLED="true"
   ```

4. **Run database migrations**
   ```bash
   npx prisma migrate dev
   ```

5. **Generate Prisma client**
   ```bash
   npx prisma generate
   ```

6. **Start development server**
   ```bash
   npm run dev
   ```

   Server will be available at `http://localhost:5000/api/v1`

### Docker Setup

**Using Docker Compose:**
```bash
./docker-run.sh
```

See [DOCKER.md](./DOCKER.md) for complete Docker documentation.

---

## Database Schema

### Core Models

#### User
- Authentication and profile information (email/password or Google OAuth)
- Roles: USER, ADMIN
- Email verification status
- Password hash (nullable for OAuth users) and reset tokens
- Google account linking via googleId
- Profile picture support (from Google or user upload)

#### Product
- Product catalog with variants support
- Multi-category support via ProductCategory join table
- Image gallery with multiple images per product
- Stock management at variant level
- Badge system (SALE, HOT, NEW, LIMITED)
- Specifications and product attributes
- Default variant selection

#### ProductVariant
- Multiple variants per product (size, color, material, etc.)
- Each variant has independent SKU, price, and stock
- Flexible attribute system supporting 7 attribute types:
  - size, color, bindingType, paperQuality, pageCount, material, packSize
- Default variant designation
- Active/inactive status per variant
- Optional variant-specific images

#### Category
- Hierarchical category structure with parent-child relationships
- Unlimited depth support (though typically 2 levels)
- Slug-based routing for SEO
- Display order for custom sorting
- Active/inactive status

#### ProductCategory (Join Table)
- Many-to-many relationship between products and categories
- Allows products to belong to multiple categories simultaneously
- Enables cross-category product visibility

#### Cart & CartItem
- User shopping cart
- Quantity management
- Persistent across sessions

#### Order & OrderItem
- Order processing and tracking
- Payment method support
- Status tracking (pending, processing, shipped, delivered)
- Shipping address

#### Review
- Product reviews and ratings
- User verification
- Admin moderation

#### Address
- User shipping addresses
- Default address support

### Database Diagram

```
User ─┬─> Cart ──> CartItem ──> Product
      ├─> Order ──> OrderItem ──> Product
      ├─> Review ──> Product
      └─> Address

Category ──> ProductCategory <── Product
              (Many-to-Many)

Product ─┬─> ProductImage
         ├─> ProductVariant
         └─> ProductSpecification
```

### Key Relationships

- **User → Cart**: One-to-one (each user has one cart)
- **User → Orders**: One-to-many (user can have multiple orders)
- **User → Reviews**: One-to-many (user can write multiple reviews)
- **User → Addresses**: One-to-many (user can have multiple addresses)
- **Product → Categories**: Many-to-many (via ProductCategory)
- **Product → Images**: One-to-many
- **Product → Variants**: One-to-many
- **Product → Specifications**: One-to-many
- **Product → Reviews**: One-to-many

---

## API Endpoints

### Base URL
- **Development**: `http://localhost:5000/api/v1`
- **Production**: `https://ibd-landhi-ibd-backend.hf.space/api/v1`

### Response Format

All API responses follow this structure:

```typescript
{
  success: boolean;
  message: string;
  data?: any;
  error?: string;
}
```

### Authentication Endpoints

#### POST /auth/register
Register a new user account.

**Request Body:**
```json
{
  "email": "user@example.com",
  "password": "SecurePass123!",
  "fullName": "John Doe",
  "phoneNumber": "+923001234567"
}
```

**Response:** User object with verification email sent

#### GET /auth/google/login
Initiate Google OAuth authentication flow.

**Query Parameters:**
- `returnTo` (optional): URL to redirect after successful authentication

**Response:** Redirects to Google consent screen

#### GET /auth/google/callback
Handle Google OAuth callback (internal endpoint, not called directly).

**Query Parameters:**
- `code` (required): Authorization code from Google
- `state` (optional): Encoded returnTo URL
- `error` (optional): OAuth error code

**Response:** Redirects to frontend with temporary OAuth cookies

#### POST /auth/login
Authenticate user and receive tokens.

**Request Body:**
```json
{
  "email": "user@example.com",
  "password": "SecurePass123!"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "user": { "id": "...", "email": "...", "role": "USER" },
    "accessToken": "eyJhbGc...",
    "refreshToken": "eyJhbGc..."
  }
}
```

#### POST /auth/verify-email
Verify user email with token from email link.

**Request Body:**
```json
{
  "token": "verification-token-from-email"
}
```

#### POST /auth/refresh-token
Get new access token using refresh token.

**Request Body:**
```json
{
  "refreshToken": "existing-refresh-token"
}
```

#### POST /auth/logout
Invalidate current refresh token.

**Headers:** `Authorization: Bearer <access_token>`

#### POST /auth/forgot-password
Request password reset email.

**Request Body:**
```json
{
  "email": "user@example.com"
}
```

#### POST /auth/reset-password
Reset password using token from email.

**Request Body:**
```json
{
  "token": "reset-token-from-email",
  "newPassword": "NewSecurePass123!"
}
```

### Product Endpoints

#### GET /products
Get paginated list of products.

**Query Parameters:**
- `page`: Page number (default: 1)
- `limit`: Items per page (default: 20, max: 100)
- `category`: Filter by category slug
- `search`: Search in name/description
- `featured`: Filter featured products (true/false)
- `newArrival`: Filter new arrivals (true/false)
- `inStock`: Filter in-stock products (true/false)
- `minPrice`: Minimum price filter
- `maxPrice`: Maximum price filter
- `sort`: Sort field (price, name, createdAt)
- `order`: Sort order (asc, desc)
- **Variant Attribute Filters** (filters products with matching variant attributes):
  - `size`: Filter by size (e.g., A4, A5, Letter, Legal)
  - `color`: Filter by color (e.g., Red, Blue, Green, Black)
  - `bindingType`: Filter by binding type (e.g., Spiral, Hardbound, Softbound)
  - `paperQuality`: Filter by paper quality (e.g., 70 GSM, 80 GSM, 100 GSM)
  - `pageCount`: Filter by page count (e.g., 100, 200, 300)
  - `material`: Filter by material (e.g., Plastic, Cardboard, Leather)
  - `packSize`: Filter by pack size (e.g., 1, 5, 10, 12, 24)

**Response:**
```json
{
  "success": true,
  "data": {
    "products": [...],
    "pagination": {
      "page": 1,
      "limit": 20,
      "total": 150,
      "totalPages": 8
    }
  }
}
```

#### GET /products/:id
Get product by ID.

**Response:** Full product object with categories, images, variants, specifications

#### GET /products/slug/:slug
Get product by slug (for SEO-friendly URLs).

#### GET /products/featured
Get featured products.

**Query:** `limit` (default: 10)

#### GET /products/new-arrivals
Get new arrival products.

**Query:** `limit` (default: 10)

#### GET /products/category/:categoryId
Get products by category ID.

**Query:** Same as GET /products

#### GET /products/category/slug/:slug
Get products by category slug.

---

### Category Management Endpoints

#### GET /categories
Get paginated list of categories.

**Query Parameters:**
- `page`: Page number (default: 1)
- `limit`: Items per page (default: 50)
- `parentId`: Filter by parent category ID
- `isActive`: Filter active categories (true/false)

**Response:**
```json
{
  "success": true,
  "data": {
    "categories": [
      {
        "id": "cat-id",
        "name": "Writing Instruments",
        "slug": "writing-instruments",
        "description": "Pens, pencils, markers",
        "parentId": null,
        "isActive": true,
        "displayOrder": 1,
        "createdAt": "2026-09-04T..."
      }
    ],
    "pagination": {
      "page": 1,
      "limit": 50,
      "total": 45,
      "totalPages": 1
    }
  }
}
```

#### GET /categories/tree-view
Get hierarchical category structure (public endpoint).

**Response:**
```json
{
  "success": true,
  "data": {
    "categories": [
      {
        "id": "parent-id",
        "name": "Writing Instruments",
        "slug": "writing-instruments",
        "isActive": true,
        "children": [
          {
            "id": "child-id",
            "name": "Pens",
            "slug": "pens",
            "isActive": true,
            "children": []
          }
        ]
      }
    ]
  }
}
```

#### GET /categories/:id
Get category by ID.

**Response:** Full category object with parent and children relationships.

#### GET /categories/slug/:slug
Get category by slug.

#### POST /categories
Create new category (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "name": "Notebooks",
  "slug": "notebooks", // Optional, auto-generated if not provided
  "description": "All types of notebooks",
  "parentId": "parent-category-id", // Optional for top-level categories
  "isActive": true,
  "displayOrder": 0
}
```

#### PUT /categories/:id
Update category (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:** Same as POST (all fields optional)

#### DELETE /categories/:id
Delete category (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Note:** Cannot delete category with products or subcategories.

#### PUT /categories/reorder
Reorder categories (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "categoryOrders": [
    { "id": "cat-1", "displayOrder": 0 },
    { "id": "cat-2", "displayOrder": 1 }
  ]
}
```

---

### Product Variant Endpoints

#### GET /products/:productId/variants
Get all variants for a product (Public).

**Response:**
```json
{
  "success": true,
  "data": {
    "variants": [
      {
        "id": "variant-id",
        "productId": "product-id",
        "name": "A4 - Blue",
        "sku": "NB-A4-BLU",
        "price": 150.00,
        "stockQuantity": 25,
        "attributes": {
          "size": "A4",
          "color": "Blue",
          "pageCount": "100"
        },
        "isActive": true,
        "isDefault": false,
        "images": []
      }
    ]
  }
}
```

#### POST /variants
Create product variant (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "productId": "product-id",
  "name": "A4 - Blue",
  "sku": "NB-A4-BLU",
  "price": 150.00,
  "stockQuantity": 25,
  "attributes": {
    "size": "A4",
    "color": "Blue",
    "bindingType": "Spiral",
    "paperQuality": "80 GSM",
    "pageCount": "100"
  },
  "isActive": true,
  "isDefault": false
}
```

**Supported Attributes:**
- `size`: Product size (e.g., "A4", "A5", "2x3 ft")
- `color`: Color variant
- `bindingType`: Binding type (e.g., "Spiral", "Hardbound")
- `paperQuality`: Paper quality (e.g., "80 GSM", "Premium")
- `pageCount`: Number of pages
- `material`: Material type (e.g., "PVC", "Leather")
- `packSize`: Pack size (e.g., "12", "24")

#### PUT /variants/:id
Update variant (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:** Same as POST (all fields optional except productId)

#### DELETE /variants/:id
Delete variant (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Note:** Cannot delete the default variant if it's the only variant.

#### PATCH /products/:productId/default-variant
Set default variant for a product (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "variantId": "variant-id"
}
```

---

### Bulk Operations (Admin Only)

#### POST /variants/bulk-create
Create multiple variants at once.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "productId": "product-id",
  "variants": [
    {
      "name": "Small - Red",
      "sku": "PRD-SM-RED",
      "price": 100,
      "stockQuantity": 50,
      "attributes": { "size": "Small", "color": "Red" },
      "isActive": true
    },
    {
      "name": "Large - Blue",
      "sku": "PRD-LG-BLU",
      "price": 150,
      "stockQuantity": 30,
      "attributes": { "size": "Large", "color": "Blue" },
      "isActive": true
    }
  ]
}
```

#### PUT /variants/bulk-update
Update multiple variants at once.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "updates": [
    {
      "id": "variant-1",
      "price": 120,
      "stockQuantity": 60
    },
    {
      "id": "variant-2",
      "isActive": false
    }
  ]
}
```

#### DELETE /variants/bulk-delete
Delete multiple variants at once.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "variantIds": ["variant-1", "variant-2", "variant-3"]
}
```

#### POST /categories/bulk-create
Create multiple categories at once (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "categories": [
    {
      "name": "Art Supplies",
      "slug": "art-supplies",
      "isActive": true,
      "displayOrder": 0
    }
  ]
}
```

#### DELETE /categories/bulk-delete
Delete multiple categories at once (Admin only).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "categoryIds": ["cat-1", "cat-2"]
}
```

---

### Cart Endpoints

All cart endpoints require authentication.

#### GET /cart
Get user's current cart.

**Headers:** `Authorization: Bearer <access_token>`

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "cart-id",
    "items": [
      {
        "id": "item-id",
        "product": { "id": "...", "name": "...", "price": 100 },
        "quantity": 2,
        "subtotal": 200
      }
    ],
    "total": 200
  }
}
```

#### POST /cart/items
Add item to cart.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "productId": "product-id",
  "quantity": 1,
  "variantId": "variant-id" // optional
}
```

#### PATCH /cart/items/:itemId
Update cart item quantity.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "quantity": 3
}
```

#### DELETE /cart/items/:itemId
Remove item from cart.

**Headers:** `Authorization: Bearer <access_token>`

#### DELETE /cart
Clear entire cart.

**Headers:** `Authorization: Bearer <access_token>`

### Order Endpoints

All order endpoints require authentication.

#### POST /orders
Create new order from cart.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "shippingAddressId": "address-id",
  "paymentMethod": "COD", // or "BANK_TRANSFER"
  "notes": "Optional delivery notes"
}
```

**Response:** Created order object

#### GET /orders
Get user's orders (paginated).

**Headers:** `Authorization: Bearer <access_token>`

**Query:** `page`, `limit`, `status`

#### GET /orders/:id
Get order details by ID.

**Headers:** `Authorization: Bearer <access_token>`

#### PATCH /orders/:id/cancel
Cancel an order (only if status is PENDING).

**Headers:** `Authorization: Bearer <access_token>`

### Review Endpoints

#### GET /reviews/product/:productId
Get reviews for a product (paginated).

**Query:** `page`, `limit`, `sort` (newest, highest, lowest)

#### POST /reviews
Create a review (requires authentication).

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "productId": "product-id",
  "rating": 5,
  "comment": "Great product!"
}
```

#### PATCH /reviews/:id
Update own review.

**Headers:** `Authorization: Bearer <access_token>`

#### DELETE /reviews/:id
Delete own review.

**Headers:** `Authorization: Bearer <access_token>`

### User Endpoints

All user endpoints require authentication.

#### GET /user/profile
Get user profile.

**Headers:** `Authorization: Bearer <access_token>`

#### PATCH /user/profile
Update user profile.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "fullName": "Updated Name",
  "phoneNumber": "+923001234567"
}
```

#### POST /user/change-password
Change password.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "currentPassword": "OldPass123!",
  "newPassword": "NewPass123!"
}
```

#### GET /user/addresses
Get user addresses.

**Headers:** `Authorization: Bearer <access_token>`

#### POST /user/addresses
Add new address.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "fullName": "John Doe",
  "phoneNumber": "+923001234567",
  "addressLine1": "House 123, Street 5",
  "addressLine2": "Sector F-11",
  "city": "Islamabad",
  "state": "ICT",
  "postalCode": "44000",
  "country": "Pakistan",
  "isDefault": true
}
```

#### PATCH /user/addresses/:id
Update address.

**Headers:** `Authorization: Bearer <access_token>`

#### DELETE /user/addresses/:id
Delete address.

**Headers:** `Authorization: Bearer <access_token>`

### Admin Endpoints

All admin endpoints require authentication with ADMIN role.

#### GET /admin/dashboard/stats
Get dashboard statistics.

**Headers:** `Authorization: Bearer <access_token>`

**Response:**
```json
{
  "success": true,
  "data": {
    "totalUsers": 1500,
    "totalProducts": 350,
    "totalOrders": 2400,
    "pendingOrders": 45,
    "totalRevenue": 450000,
    "lowStockProducts": 12
  }
}
```

#### POST /admin/products
Create new product.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "name": "Product Name",
  "description": "Product description",
  "sku": "SKU-001",
  "price": 100,
  "originalPrice": 120,
  "stockQuantity": 50,
  "lowStockThreshold": 10,
  "categoryIds": ["cat-id-1", "cat-id-2"],
  "badges": ["SALE", "HOT"],
  "inStock": true,
  "isFeatured": false,
  "isNewArrival": true,
  "locallyManufactured": false,
  "isActive": true
}
```

#### PATCH /admin/products/:id
Update product.

**Headers:** `Authorization: Bearer <access_token>`

#### DELETE /admin/products/:id
Delete product.

**Headers:** `Authorization: Bearer <access_token>`

#### POST /admin/products/:id/images
Upload product images.

**Headers:**
- `Authorization: Bearer <access_token>`
- `Content-Type: multipart/form-data`

**Form Data:**
- `images`: File(s) to upload (max 5MB each)

#### DELETE /admin/products/:id/images/:imageId
Delete product image.

**Headers:** `Authorization: Bearer <access_token>`

#### GET /admin/orders
Get all orders (paginated, filterable).

**Headers:** `Authorization: Bearer <access_token>`

**Query:** `page`, `limit`, `status`, `paymentMethod`, `search`

#### PATCH /admin/orders/:id/status
Update order status.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "status": "PROCESSING" // PENDING, PROCESSING, SHIPPED, DELIVERED, CANCELLED
}
```

#### GET /admin/users
Get all users (paginated).

**Headers:** `Authorization: Bearer <access_token>`

**Query:** `page`, `limit`, `role`, `search`

#### PATCH /admin/users/:id/role
Update user role.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "role": "ADMIN" // USER or ADMIN
}
```

#### GET /admin/categories
Get all categories with hierarchy.

**Headers:** `Authorization: Bearer <access_token>`

#### POST /admin/categories
Create new category.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "name": "Category Name",
  "description": "Category description",
  "parentId": "parent-id" // optional
}
```

#### PATCH /admin/categories/:id
Update category.

**Headers:** `Authorization: Bearer <access_token>`

#### DELETE /admin/categories/:id
Delete category.

**Headers:** `Authorization: Bearer <access_token>`

---

## Authentication & Authorization

### JWT Token System

The system uses a dual-token approach:

1. **Access Token**: Short-lived (15 minutes), contains user ID, email, and role
2. **Refresh Token**: Long-lived (7 days), used to obtain new access tokens

### Token Flow

```
1. User logs in → Receives access + refresh tokens
2. Access token expires → Use refresh token to get new access token
3. Refresh token expires → User must log in again
```

### Protecting Routes

Routes are protected using middleware:

```typescript
// Require authentication
router.get('/profile', authenticate, getProfile);

// Require admin role
router.post('/products', authenticate, requireAdmin, createProduct);
```

### Password Security

- Passwords hashed using bcrypt (10 rounds)
- Minimum requirements: 8 chars, uppercase, lowercase, number, special char
- Password history: Last 3 passwords cannot be reused
- Failed login attempts: Max 5, then 15-minute lockout
- OAuth users have no password (nullable field)

### Email Verification

- Users receive verification email upon registration
- Account remains inactive until email verified
- Verification link expires after 24 hours
- Can resend verification email
- Google OAuth users are auto-verified

### Google OAuth Authentication

- Simplified authentication via Google accounts
- Automatic account linking for matching emails
- Profile pictures imported from Google
- Temporary cookie-based token transfer to frontend
- Integrated with NextAuth for unified session management
- See `GOOGLE_OAUTH_SETUP.md` for setup instructions

---

## Features

### Implemented Features

All features are documented in the `specs/` directory:

1. **Authentication System** - `specs/005-authentication-system.md`
   - Registration, login, email verification
   - Password reset, token refresh
   - JWT-based authentication
   - Google OAuth integration - `specs/002-google-oauth-integration.md`

2. **Product Management** - `specs/006-product-management-system.md`
   - CRUD operations
   - Image upload
   - Variants and specifications
   - Stock management

3. **Multi-Category Support** - `specs/005-multi-category-support.md`
   - Many-to-many product-category relationship
   - Hierarchical categories
   - Category-based filtering

4. **Badge System** - `specs/006-product-badge-system.md`
   - Manual badge assignment (up to 2)
   - Automatic badges (SALE, HOT, NEW, LIMITED)
   - Priority-based display

5. **Shopping Cart** - `specs/007-shopping-cart-system.md`
   - Add/update/remove items
   - Persistent cart
   - Stock validation

6. **Order Management** - `specs/008-order-management-system.md`
   - Order placement
   - Status tracking
   - Payment methods (COD, Bank Transfer)

7. **Review & Rating System** - `specs/009-review-rating-system.md`
   - Product reviews
   - 5-star rating system
   - User verification

8. **Admin Dashboard** - `specs/010-admin-dashboard.md`
   - Statistics overview
   - Product management
   - Order processing
   - User management

9. **User Profile** - `specs/011-user-profile-system.md`
   - Profile management
   - Address management
   - Order history

10. **Email System** - `specs/014-email-verification.md`
    - Email verification
    - Password reset
    - Order notifications
    - **Email System Upgrade (v3.0)** - `specs/email-upgrade/documentation.md`
      - Brevo SDK integration with provider abstraction
      - Email logging and tracking (EmailLog database)
      - Webhook integration for delivery events
      - Rate limiting (3/hour verification, 5/day password reset)
      - HMAC-SHA256 secure token signatures
      - Backward compatible with existing Nodemailer setup
      - Status: Phase 1-4 Complete, Production Ready

11. **Enhanced Logging** - `specs/016-enhanced-logging-system.md`
    - Winston logger
    - Request/response logging
    - Error tracking

12. **Docker Deployment** - `specs/015-docker-deployment.md`
    - Docker containerization
    - Docker Compose setup

13. **InStock Field** - `specs/004-product-instock-field.md`
    - Product availability tracking

14. **Google OAuth Integration** - `specs/002-google-oauth-integration.md`
    - Google account sign-up and sign-in
    - Account linking for existing users
    - Seamless NextAuth session management
    - Temporary cookie-based token transfer

15. **Order Status Automation**
    - Automatic status progression based on time elapsed
    - Configurable timeframes per status
    - Background job processing

16. **Admin Order Notifications** - `specs/012-admin-order-notifications.md`
    - Real-time email alerts to admin when orders are placed
    - Comprehensive order details including customer info and delivery address
    - Actionable email template with admin panel link
    - Sends to configured ADMIN_EMAIL (iqbalbookdepot06@gmail.com)

17. **Bank Transfer Payment System** - `specs/023-online-transfer-payment-api.md` (+ [progress](specs/023-progress.md), [test cases](specs/023-online-transfer-payment-TEST-CASES.md))
    - Two-phase receipt upload: pre-upload → HMAC-signed `receiptToken` → attached at order creation (mandatory before checkout)
    - Receipts stored as Cloudinary **authenticated assets** — DB stores only public IDs; viewing requires server-signed URLs (1h API / 24h admin email / 5min customer preview TTL)
    - Magic-byte file validation (JPEG/PNG/WebP/PDF), 5MB limit, honeypot on all public write paths
    - Admin verification workflow: pending queue (filters/sort/pagination), approve → CONFIRMED/PAID, reject with reason → PAYMENT_REJECTED/FAILED + customer email; re-upload path returns order to PENDING (guest ownership via email match)
    - Full guest-checkout parity (spec 014 patterns)
    - DraftOrder abandoned-checkout recovery: 32-byte CSPRNG resume tokens (SHA-256 hashed at rest, 72h expiry), server-side re-validation of prices/stock/promo/shipping on resume with change report
    - Cron jobs (node-cron): hourly abandoned-cart emails (6h delay, 1/recipient/24h anti-spam), daily 2AM cleanup (expired drafts + orphan tmp receipts, Payment-claimed assets protected); disable with `JOBS_ENABLED=false`
    - Enum alignment: existing `BANK_TRANSFER` activated; dormant `ONLINE` renamed `PAYFAST_ONLINE` for future PayFast (spec 021); new `PAYMENT_REJECTED` order status; `Payment` model extended (accountUsed, receiptPublicId, verifiedAt/By, rejectedReason), `bankTransferProof` dropped
    - **Migration note**: migration history was baselined (`0_baseline`) — production deploy requires `migrate resolve --applied 0_baseline` + stale `_prisma_migrations` cleanup before `migrate deploy` (details in specs/023-progress.md)

18. 🚧 **XPay Payment Gateway** — `specs/041-xpay-payment-gateway.md` *(in progress — backend Phases 0–5 complete; frontend Phase 6 + sandbox E2E Phase 7 remain)*
    - **Embedded (onsite) checkout**: XPay Element (by PostEX / XStak) renders the payment fields inside our own checkout. There is **no redirect and no return page**; supersedes the PayFast plans (specs 021 / frontend 037, never implemented)
    - Server-side PaymentIntent creation with `x-api-key` / `x-account-id` / `x-signature` (HMAC-SHA256 over the serialized body); webhook `PAYMENT_INTENT_NOTIFICATION` verified against its own HMAC secret
    - MVP payment methods: **Card + JazzCash** (easypaisa, wallets, BNPL and Raast are additive later)
    - **Phase 0 (prerequisites & security hardening)** — see *Security → Security Hardening (Spec 041 Phase 0)*
    - **Phase 1 (data layer)** — `XPAY_ONLINE` replaces the unused `PAYFAST_ONLINE`; `Payment` gains 13 additive `xpay*` columns; new `XPayPaymentAttempt` (one row per PaymentIntent — the webhook correlation key) and `ProcessedWebhookEvent` (idempotency ledger, which also serves as the dead-letter queue). Hand-edited migration avoids a Postgres type-recreation lock
    - **Phase 2 (client & cryptography)** — `src/config/xpay.ts` (mode-selected credentials, fail-fast boot validation, test/live pairing check), `xpay.constants.ts` (method registry with `integrationMode`, PI statuses, ceiling-rounding `toXPayAmount`), `xpay-signature.service.ts` (sign + verify, timing-safe, hex-case normalised), `xpay.client.ts` (serialize-once-sign-once POST, retrying GET, breaker, granular provider-error mapping, credential-leak guard), `utils/circuit-breaker.ts`, `utils/payment-errors.ts`
    - **Phase 3 (intent & status endpoints)** — `POST /payments/xpay/intent`, `GET /payments/xpay/:paymentIntentId/status`, `GET /payments/xpay/order/:orderId/status` (the refresh-surviving recovery path) and `GET /payments/xpay/config`. Guards: **A6/C2** pre-intent reconciliation (refuses to create while an existing attempt is unresolved, and *never* creates a second intent when the gateway cannot be reached), **B1** per-order attempt cap, **B2** in-flight lock implemented as an atomic conditional `UPDATE`, **C3** staleness rule, **A5/C1** `hasLiveAttempt`/`canRetry`/`attemptsRemaining`. New modules: `payment.state-machine.ts` (legal transitions; `PAID → FAILED` is unrepresentable, which is what enforces A1) and `xpay.mapper.ts` (the only place XPay's status vocabulary is interpreted; an unknown status changes nothing rather than being guessed)
    - **Phase 4 (webhook & fulfilment)** — `POST /webhooks/xpay`: no auth and no CSRF (the HMAC signature *is* the auth), both documented signature recipes, fail-closed when the secret is missing, an environment guard so a stage event can never mutate a live order, a **B6** route-scoped 64 KB body limit, and a generous limiter that can never drop a notification. Ingestion is write-then-process: the `ProcessedWebhookEvent` unique key is the duplicate defence (a replay is a no-op 200), and an event that fails to apply keeps `processedAt = null` so the reconciler can retry it — the ledger is the dead-letter queue. `applySucceededIntent` is the single fulfilment path (**A1** terminal guard, **X2** amount+currency check against the amount actually sent, **A7** paid-after-cancel, **C4** order-total-changed flag) and `markIntentFailed` applies the terminal guard *first*, leaves the order `PENDING` for retry and **never restocks**. The dedupe key includes `status`, so a `requires_action → succeeded` transition is applied rather than deduped away. Every conditional predicate is now derived from `payment.state-machine.ts` (`predecessorsOf` / `NON_TERMINAL_STATUSES`) rather than hardcoded: a hardcoded `paymentStatus = 'PENDING'` silently refused to fulfil a **successful retry** after a decline — the customer was charged and the order stayed unfulfilled — and dropped the `AMOUNT_MISMATCH` / `PAID_AFTER_CANCEL` review flags on a failed payment, erasing the record that a refund was owed. A verified success for an already-`FAILED` payment is now applied as a recovery (`recovered_after_failure`, `xpay.fulfilment.recovered_after_failure` log), which is what spec §6.6's `FAILED → PAID` transition was always for
- **Phase 5 (reconciliation jobs)** — `src/jobs/xpay-reconciliation.job.ts` registers three bounded, breaker-aware sweeps in `src/jobs/index.ts`: the **stranded-intent reconciler** (every 10 min — the primary safety net for a lost webhook, since XPay guarantees no delivery or ordering), the **unprocessed-notification replay** (every 15 min: re-runs `ProcessedWebhookEvent { processedAt: null }` and dead-letters it at `XPAY_WEBHOOK_MAX_ATTEMPTS`), and the **abandoned-order sweep** (every 15 min: `Payment FAILED` + `Order CANCELLED` + restock + retry link). Adds the **D5 daily money-reconciliation digest** (`xpay-reconcile-report.job.ts`, 3 AM) and 90-day ledger retention to `cleanupJob`. Three details are load-bearing: the retrieve path passes the **provider's** reported amount into the X2 check (feeding our own stored figure back in would make the check vacuous exactly where a lost webhook is most likely); the sweep's restock is gated on a conditional `paymentStatus: 'PENDING'` transition, so a payment landing mid-sweep releases **no** stock (**A2**); and before releasing stock the sweep asks XPay once more, leaving the order untouched if that verification fails. Restocking was extracted to `order-stock.service.ts` so order cancellation and the sweep cannot drift apart. Retention deliberately deletes only *processed* ledger rows — an unapplied row is dead-letter evidence and is kept until a human resolves it
    - Remaining: reconciliation jobs + D5 report (Phase 5), frontend (Phase 6), sandbox E2E + **B7** (Phase 7), and the DB-backed integration suites

---

## Performance & Optimization

### Overview

The backend has been optimized for high performance and scalability with comprehensive database indexing, in-memory caching, and selective query optimization.

### Performance Metrics

**Before Optimization:**
- Product listing: 750ms-2,900ms under load
- Product detail: 1,800ms-3,000ms under load
- Throughput: ~30 req/sec maximum

**After Optimization:**
- Product listing: **200-400ms** (64-81% faster)
- Product detail: **15-45ms** median (97% faster with cache)
- Throughput: **67+ req/sec** (132% increase)

### Key Optimizations

#### 1. Database Indexes

13 indexes applied for optimal query performance:

```sql
-- Product indexes
CREATE INDEX idx_products_slug ON products(slug);
CREATE INDEX idx_products_is_active ON products(isActive);
CREATE INDEX idx_products_price ON products(price);
CREATE INDEX idx_products_rating ON products(averageRating DESC);

-- Full-text search
CREATE INDEX idx_products_name_gin USING gin(to_tsvector('english', name));

-- Relation indexes
CREATE INDEX idx_product_categories_product_id ON product_categories(productId);
CREATE INDEX idx_product_images_product_id ON product_images(productId);
```

**Benefits:**
- WHERE clause filtering: 50-70% faster
- ORDER BY sorting: 40-60% faster
- JOIN operations: 30-50% faster
- Full-text search: 80-90% faster

#### 2. In-Memory Caching

**Cache Configuration:**
- Product listings: 5-minute TTL
- Product details: 10-minute TTL
- Top sellers: 1-hour TTL

**Cache Performance:**
- Cache hit: 10-50ms response time
- Cache miss: 200-400ms (still faster with indexes)
- Estimated hit rate: 60-80%

**Auto-Invalidation:**
```typescript
// Cache automatically clears on:
- Product create/update/delete
- Category updates
- Variant changes
- Image uploads
```

#### 3. Selective Query Optimization

**Product Listing (Optimized):**
```typescript
// Fetches only essential fields
select: {
  id, name, slug, price, originalPrice,
  categories: { take: 2 }, // Only first 2
  images: { take: 1 },      // Only first image
  _count: { variants, reviews }
}
```

**Benefits:**
- 30-50% less data transferred
- 20-40% faster queries
- Reduced memory usage

### Performance Monitoring

#### Cache Statistics (Admin Only)

```bash
GET /api/v1/admin/cache/stats
Authorization: Bearer <admin_token>

Response:
{
  "total": 45,
  "valid": 42,
  "expired": 3
}
```

#### Clear Cache (Admin Only)

```bash
DELETE /api/v1/admin/cache/clear
Authorization: Bearer <admin_token>
```

### Load Testing Results

Tested with 1,850 total requests across 4 scenarios:

| Concurrency | Avg Response | P50 | P99 | Success Rate |
|-------------|-------------|-----|-----|--------------|
| 10 concurrent | 364ms | 14ms | 7.2s | 100% |
| 25 concurrent | 200ms | 19ms | 3.2s | 100% |
| 50 concurrent | 192ms | 32ms | 1.3s | 100% |
| 100 concurrent | 335ms | 45ms | 3.5s | 100% |

### Production Considerations

#### Caching Strategy

- **TTL Configuration**: 5-10 minutes for most endpoints
- **Invalidation**: Automatic on mutations
- **Memory**: ~50-100MB for typical cache size
- **Cleanup**: Automatic every 5 minutes

#### When to Migrate to Redis

Consider Redis migration when:
- Traffic exceeds 1,000 req/min
- Multiple server instances needed (horizontal scaling)
- Cache persistence across restarts required
- Advanced features needed (pub/sub, streams)

#### Database Connection Pool

Current settings (optimized):
```typescript
{
  max: 20,              // Maximum connections
  min: 2,               // Keep connections warm
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
}
```

### Troubleshooting

#### Slow Performance
1. Check cache hit rate via `/admin/cache/stats`
2. Verify indexes exist: `\d products` in psql
3. Monitor slow query warnings in logs

#### Stale Data
1. Verify cache invalidation in mutation functions
2. Check TTL settings are appropriate
3. Manually clear cache if needed

#### High Memory Usage
1. Cache auto-cleans every 5 minutes
2. Reduce TTL if needed
3. Check cache stats for growth patterns

### Related Documentation

- **Detailed Spec**: `specs/011-performance-optimizations.md`
- **Load Test Results**: `LOAD_TEST_RESULTS.md`
- **Optimization Guide**: `OPTIMIZATION_GUIDE.md`
- **Connection Reliability**: `specs/010-backend-reliability-improvements.md`

---

## Deployment

### Hugging Face Space Deployment

The backend is deployed on Hugging Face Spaces using Docker.

**Space URL**: https://ibd-landhi-ibd-backend.hf.space

**Deployment Steps**:

1. Push to GitHub repository
2. HF Space automatically pulls from GitHub
3. Docker builds the image
4. Application starts on port 5000
5. Health check endpoint: `/api/v1/health`

**Environment Variables** (Set in HF Space Settings):

**CRITICAL - Database URLs must include `sslmode=verify-full`:**
```
DATABASE_URL=postgresql://user:pass@host/db?sslmode=verify-full
DIRECT_URL=postgresql://user:pass@host/db?sslmode=verify-full
```
For Neon these are **not the same host**: `DATABASE_URL` should be the pooled host
(contains `-pooler`), which the running app uses, and `DIRECT_URL` must be the
unpooled host without `-pooler`, which Prisma Migrate needs.

**Other Required Variables:**
```
JWT_SECRET
JWT_REFRESH_SECRET
GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET
GOOGLE_CALLBACK_URL=https://ibd-landhi-ibd-backend.hf.space/api/v1/auth/google/callback
CLOUDINARY_CLOUD_NAME
CLOUDINARY_API_KEY
CLOUDINARY_API_SECRET
EMAIL_HOST
EMAIL_PORT
EMAIL_USER
EMAIL_PASSWORD
EMAIL_FROM
FRONTEND_URL
```

**Why `sslmode=verify-full`?**
- Prevents SSL deprecation warnings
- Ensures full certificate verification
- Required for pg v9.0.0+ compatibility
- Maximum security against MITM attacks

### Database Migration (Singapore → America)

**Migration Date**: July 14, 2026

**Reason**: Performance optimization - reduced latency between Hugging Face Space (US region) and database.

**Migration Details**:
- **Source**: Neon PostgreSQL Singapore (ap-southeast-1)
- **Target**: Neon PostgreSQL US East-1 (us-east-1)
- **Method**: Neon branch restore feature
- **Data**: Complete migration of all tables and data

**Performance Impact**:
- **Before**: Backend (America) ↔ DB (Singapore) = ~250ms latency
- **After**: Backend (America) ↔ DB (America) = ~20ms latency
- **Improvement**: ~230ms saved per database query
- **Compound Effect**: 3-5x faster API response times (multiple queries per request)

**Important Notes**:
- Singapore database kept as backup reference
- All environment variables updated to use US East-1 database
- HF Space environment variables must be updated with new DATABASE_URL

See [HUGGINGFACE_DEPLOYMENT.md](./HUGGINGFACE_DEPLOYMENT.md) for detailed deployment guide.

### Local Deployment with Docker

```bash
# Build and run
./docker-run.sh

# Or manually
docker-compose up -d
```

---

## Development Guide

### Code Structure

Follow these conventions:

1. **Controllers**: Handle HTTP requests/responses, delegate to services
2. **Services**: Contain business logic, interact with database
3. **Validators**: Define Zod schemas for request validation
4. **Middleware**: Handle cross-cutting concerns (auth, logging, errors)
5. **Utils**: Reusable helper functions

### Adding a New Feature

1. **Create Prisma schema updates**
   ```bash
   # Edit prisma/schema.prisma
   npx prisma migrate dev --name feature-name
   ```

2. **Create validator schema**
   ```typescript
   // src/validators/feature.validator.ts
   export const createFeatureSchema = z.object({...});
   ```

3. **Create service**
   ```typescript
   // src/services/feature.service.ts
   export const createFeature = async (data) => {...};
   ```

4. **Create controller**
   ```typescript
   // src/controllers/feature.controller.ts
   export const createFeatureController = asyncHandler(async (req, res) => {
     const result = await createFeature(req.body);
     sendSuccess(res, 201, result, 'Feature created');
   });
   ```

5. **Create routes**
   ```typescript
   // src/routes/feature.routes.ts
   router.post('/', authenticate, validate(createFeatureSchema), createFeatureController);
   ```

6. **Register routes**
   ```typescript
   // src/server.ts
   app.use('/api/v1/feature', featureRoutes);
   ```

7. **Create documentation**
   ```bash
   # Create spec file
   touch specs/XXX-feature-name.md
   ```

### Database Migrations

```bash
# Create migration
npx prisma migrate dev --name migration_name

# Apply migrations
npx prisma migrate deploy

# Reset database (development only)
npx prisma migrate reset

# Generate Prisma client
npx prisma generate
```

### Testing Locally

```bash
# Start development server
npm run dev

# Run tests
npm test

# Test specific endpoint
curl http://localhost:5000/api/v1/health
```

---

## Testing

### Test Structure

```
tests/
├── unit/           # Unit tests
├── integration/    # Integration tests
└── e2e/           # End-to-end tests
```

### Running Tests

```bash
# All tests
npm test

# Watch mode
npm run test:watch

# Coverage
npm run test:coverage

# Specific test file
npm test -- auth.test.ts
```

### Manual API Testing

Use the provided Postman collection or cURL commands:

```bash
# Health check
curl http://localhost:5000/api/v1/health

# Register user
curl -X POST http://localhost:5000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"Test123!","fullName":"Test User","phoneNumber":"+923001234567"}'

# Login
curl -X POST http://localhost:5000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"test@example.com","password":"Test123!"}'

# Get products
curl http://localhost:5000/api/v1/products?limit=10

# Get cart (authenticated)
curl http://localhost:5000/api/v1/cart \
  -H "Authorization: Bearer YOUR_ACCESS_TOKEN"
```

---

## Security

### Security Measures Implemented

1. **Authentication**
   - JWT tokens with expiration
   - Refresh token rotation
   - Password hashing (bcrypt)
   - Email verification

2. **Authorization**
   - Role-based access control (RBAC)
   - Protected routes
   - Admin-only endpoints

3. **Input Validation**
   - Zod schema validation
   - SQL injection prevention (Prisma ORM)
   - XSS protection (sanitized inputs)

4. **Rate Limiting**
   - Login attempts: 5 per 15 minutes
   - API requests: 100 per 15 minutes
   - File uploads: Size and type restrictions

5. **Security Headers**
   - Helmet.js configuration
   - CORS policy
   - CSP headers

6. **Data Protection**
   - Environment variable secrets
   - Secure database connections (SSL)
   - HTTPS enforced in production

7. **Logging & Monitoring**
   
   All application logs use **Pakistan Standard Time (PKT = UTC+5)** for timestamps.
   
   **Logging Framework**: Winston 3.19.0
   
   **Log Files** (stored in `./logs/` directory):
   - `combined.log` - All logs (10MB, 5 files rotation)
   - `error.log` - Error level only (5MB, 5 files rotation)
   - `warn.log` - Warning level (5MB, 3 files rotation)
   - `http.log` - HTTP access logs (10MB, 7 files rotation)
   - `exceptions.log` - Uncaught exceptions (5MB, 3 files rotation)
   - `rejections.log` - Unhandled promise rejections (5MB, 3 files rotation)
   
   **Timestamp Format**: `YYYY-MM-DD HH:mm:ss.SSS PKT`
   
   Example: `2026-07-20 15:30:45.123 PKT [INFO]: Server started`
   
   **Features**:
   - Request/response logging with unique request IDs
   - Error tracking with stack traces
   - Slow query detection (>1000ms warning, >5000ms error)
   - First request tracking for cold start monitoring
   - Database connection status logging
   - Performance monitoring
   
   **Environment Variables**:
   - `LOG_LEVEL` - Logging level (default: info)
   - `LOG_FILE_PATH` - Log directory path (default: ./logs)
   
   **Configuration**: See `src/utils/logger.ts` for Winston logger setup

### Security Hardening (Spec 041 Phase 0) — September 24, 2026

Pre-work for the XPay payment gateway (spec 041). Three of these closed **pre-existing** issues that were latent for the current payment methods and would have become actively dangerous once an online gateway handled money — e.g. a webhook that accepts unauthenticated requests can mark orders as paid.

| ID | Fix | Before | After |
|----|-----|--------|-------|
| **H1** | Raw request body capture (`src/middleware/raw-body.middleware.ts`, wired in `src/app.ts`) | `express.json()` consumed the stream and discarded the raw bytes, so a webhook signature could only be verified against a *re-serialization* of the parsed object — which breaks whenever key order, spacing or unicode escaping differs | `req.rawBody` holds the exact bytes received, so HMACs are checked against what was actually sent. Captured in the parser's `verify` hook (single parser, no ordering trap) |
| **H2** | Removed the hard-coded CSRF secret fallback | `CSRF_SECRET ‖ 'your-csrf-secret-change-in-production'` — a **public** literal, so any deploy with the env var missing would sign every guest-checkout token with a known value, making CSRF universally forgeable | The app **refuses to boot** unless `CSRF_SECRET` is set and ≥ 32 chars |
| **H3** | Webhook verification now fails **closed** | `BREVO_WEBHOOK_SECRET` unset ⇒ log a warning and `return true`, i.e. accept unauthenticated webhooks | Missing secret ⇒ `401` + error log. The same pattern is specified for the XPay webhook (missing secret ⇒ `503`, process nothing) |
| **M1** | Log redaction at the request boundary (`src/utils/log-redaction.ts`) | `error.middleware.ts` logged `req.body` verbatim, writing guest customer names, emails, phones and receipt tokens into the log files; the Brevo handler logged whole invalid payloads | Allow-listed projection: credential keys **and PII, card-data and signature fields** are replaced with `[REDACTED]` while the payload shape stays debuggable. Depth/size caps prevent log flooding. Complements the existing credential scrub in `src/utils/logger.ts` |
| **M3** | Length guard before `timingSafeEqual` | A truncated or malformed CSRF signature made `timingSafeEqual` throw `RangeError` ⇒ **500** instead of 403, and the thrown-vs-returned difference acted as a length oracle | Mismatched lengths return `false` ⇒ a consistent `403`; the comparison stays constant-time for equal lengths |

**Test infrastructure fix (prerequisite):** `jest.config.cjs` was missing the `@jobs/*` path alias that `tsconfig.json` declares and `src/app.ts` imports, so **every** suite that loaded the app failed with `Cannot find module '@jobs/index.js'`. Added the alias — 5 previously unrunnable suites now execute.

**Logger credential scrub repaired (found while validating A3).** `src/utils/logger.ts` normalises a key (stripping non-alphanumerics) before matching it against the sensitive-key pattern. Previously the pattern's `api_?key` alternative accepted only an *underscore*, so **`x-api-key`** — exactly how axios stores request headers in `error.config.headers` — matched nothing and the API key was written to the log files in plaintext, while the neighbouring `x-signature` was correctly scrubbed. A test writing to a temp log directory and asserting on the real file contents now guards it (`tests/unit/logger-redaction.test.ts`).

The scrub also covers shapes that key-matching cannot see: `req.rawHeaders` (a flat alternating name/value array) and `[{ name, value }]` pair arrays — both verified leaking before the fix — plus **value-shape** rules for the documented `xpay_sk_…` key prefix and for **customer email addresses and phone numbers**. The value rules matter because the real call sites interpolate the address into the message (`"Email to ${to} failed"`), leaving no key for key-matching to see.

State, and its bounds:

| Data | Redacted? |
|------|-----------|
| Gateway credentials — `x-api-key`, `x-signature`, `clientSecret`, `encryptionKey`, bearer/JWT/connection strings | ✅ keys, headers and values |
| Customer email — `email`, `guestEmail`, `emailAddress`, or bare in a message/array | ✅ keys and values |
| Customer phone — `phone`, `guestPhone`, `phoneNumber`, international (`+…`) and local `03xx…` forms | ✅ keys and values |
| Order numbers, PaymentIntent ids, transaction ids, amounts, cuids | ❌ **deliberately left readable** — these are the diagnostics that make a payment failure debuggable, so phone matching requires a leading `+` or the `03xx` shape rather than any long digit run |
| The five `console.*` calls in `registrationTracking.middleware.ts` | ✅ **fixed** — routed through the logger, so registration attempts now pass through the same redaction |
| Anything a dependency writes to stdout or its own file | ❌ outside our logging path |

> Layering note: the logger scrub is the *backstop*, not the fix. The load-bearing protection for gateway errors is `xpaySanitizeError()`, an allow-list applied where the axios error is caught, so a raw error is never logged or stored at all. The logger layer exists so that a careless `logger.error('…', { error })` anywhere in the codebase still cannot persist a credential or a customer's contact details.
>
> `http.log` and `warn.log` are level *thresholds*, not level-exact, so an error-level message is written to four files rather than one — which multiplies both retention and the impact of any future leak.

**New tests:** `tests/unit/raw-body.middleware.test.ts` (H1), `tests/unit/csrf.middleware.test.ts` (H2, M3), `tests/unit/log-redaction.test.ts` (M1) — 24 cases, all passing; `npm run type-check` clean.

> Note: the DB-backed suites (`tests/unit/category.test.ts`, `variant*.test.ts`) still fail locally with `401` because their `beforeAll` needs a reachable PostgreSQL instance (`DATABASE_URL`). That is an environment requirement, not a code defect — they pass it once the test database exists.

### Security Best Practices

- Keep dependencies updated
- Use strong JWT secrets (min 32 characters)
- Enable HTTPS in production
- Regular security audits
- Backup database regularly
- Monitor logs for suspicious activity

---

## Support & Contribution

### Documentation

- **Specifications**: See `specs/` directory for detailed feature docs
- **API Guide**: This document
- **Deployment**: See deployment-specific docs (DOCKER.md, HUGGINGFACE_DEPLOYMENT.md)
- **PRD**: See PRD.md for product requirements

### Project Status

- **Version**: 1.0.0
- **Status**: Production Ready
- **Last Updated**: July 14, 2026
- **Deployment**: Hugging Face Space

### Contact

For issues, questions, or contributions, please refer to the project repository.

---

**End of Documentation**
