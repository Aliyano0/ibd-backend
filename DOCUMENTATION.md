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
| Email | Brevo transactional API (`fetch`) | v3 |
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
- Brevo account with a verified sender domain (for emails)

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
   # Google sign-in uses `google-auth-library` directly (spec 060); `googleapis` is no longer a dependency.

   # Cloudinary
   CLOUDINARY_CLOUD_NAME="your-cloud-name"
   CLOUDINARY_API_KEY="your-api-key"
   CLOUDINARY_API_SECRET="your-api-secret"

   # Email (Brevo API; leave the key empty to send nothing)
   BREVO_API_KEY=""
   BREVO_WEBHOOK_SECRET="your-webhook-secret"
   EMAIL_FROM="noreply@iqbalbookdepot.com"
   EMAIL_REPLY_TO="info@iqbalbookdepot.com"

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
- Optional `imageUrl` (Cloudinary) for the homepage quick-category tiles (spec 045)

#### Inquiry
- A customer's bulk-order or school-list request submitted from the website form (spec 045)
- Type (`BULK_ORDER` / `SCHOOL_LIST`), status (`NEW` / `CONTACTED` / `CLOSED`), name, phone (international digits), optional email, message, quantity, delivery area
- `source` records which button was used; `ipHash` is a salted hash — the raw IP is never stored
- No file attachments (customers send lists on WhatsApp)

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
- Two numbers per order (spec 046): `orderNumber` (long unguessable cuid — links, payment proof, never shown when a short one exists) and `displayNumber` (`IBD-QK418` — random, unique, no I/O letters — what people read and type)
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
- `returnTo` (optional): storefront path to return to after sign-in. Only a same-site path is kept (`/user/orders`); anything else becomes `/` (spec 059)

**Response:** Sets an HttpOnly `oauth_state` cookie (random nonce, SameSite=Lax, path `/api/v1/auth/google`, 10 min) and redirects to the Google consent screen with `state` = base64url JSON `{ n: nonce, r: returnTo }` (spec 059 D-04, login CSRF protection)

#### GET /auth/google/callback
Handle Google OAuth callback (internal endpoint, not called directly).

**Query Parameters:**
- `code` (required): Authorization code from Google
- `state` (required): from `/auth/google/login`; its nonce must match this browser's `oauth_state` cookie (single use, cleared here)
- `error` (optional): OAuth error code

**Response:** Redirects to frontend with temporary OAuth cookies. A missing or mismatched state cookie redirects to `{FRONTEND_URL}/login?error=oauth_state` before any call to Google (spec 059)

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

#### POST /auth/refresh
Get new access token using refresh token. `rotate` (optional) also gives a new refresh token to save (spec 071 §3).

**Request Body:**
```json
{
  "refreshToken": "existing-refresh-token",
  "rotate": true
}
```

#### POST /auth/logout
End this login: its refresh token and access tokens stop working at once; other devices stay signed in (spec 071).

**Request Body:**
```json
{
  "refreshToken": "existing-refresh-token"
}
```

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
- `includeInactive`: Include soft-deleted products (true/false) — **admin only**: honoured only with a valid admin `Authorization: Bearer` token, ignored for everyone else (spec 045 §7.1)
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

**Products with sizes or colours (spec 051 §7.6).** A product with at least one active variant is sold by variant:
`POST /cart/items` and `POST /orders` need a `variantId` belonging to **that** product (`400 VARIANT_REQUIRED` when
missing). Product lists, by ID, by slug and the wishlist add `variantOptions` (`null`, or
`{ fromPrice, priceVaries }`); `GET /products/:id/stock` adds `requiresOption`.

#### GET /products/:productId/variants
Get all variants for a product (Public; spec 054 §4.3 opens inactive variants to staff). Visitors get active variants only; an `ADMIN`/`MODERATOR` token also sees inactive variants (`?isActive` still filters). Anonymous responses are cached; requests with `Authorization` bypass the cache.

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

#### POST /admin/orders (spec 054 §4.3–§4.6)
Create a staff manual order (WhatsApp/phone/etc.). **Staff only** (`ADMIN` or `MODERATOR`); per-user rate limit. **Required header:** `Idempotency-Key` (UUID) — missing → `400 IDEMPOTENCY_KEY_REQUIRED`; same key+body replays (no second stock take, no re-sent email); same key+different body → `422 IDEMPOTENCY_MISMATCH`; scope = staff user id. `source=MANUAL`, `channel` (`WHATSAPP`/`MESSENGER`/`PHONE`/`IN_STORE`/`OTHER`), `createdByStaffId` set; `listUnitPrice` snapshot when an admin overrides a line price; `listShippingCost` snapshot when an admin changes the delivery fee; `discountReason`. Admin-only overrides: line `unitPrice`, `shippingCost`, `discountAmount` — **moderators sending any of these → 403**. `shippingMethodId` **required**. An admin may override the delivery fee for that order (the method cost is kept in `listShippingCost`). Discount ≤ goods subtotal, reason required when >0. `expectedTotal` **required**; mismatch → **409**. `email` optional; customer emails sent only when present. `postalCode` optional. No promo codes; no account creation. Never attach to an account just because the email matches.

**Payment (spec 054 §4.4):**
- **COD** — no `Payment` row; `Order.paymentStatus=PENDING`; confirm collected with `PUT /admin/orders/:orderId/payment-status`.
- **Bank transfer received** (`paymentReceived=true`, needs `paymentAccountSelected`) — `CONFIRMED` + `PAID`; `Payment` row `PAID` with `paidAt`, `verifiedAt`, `verifiedBy` and **no receipt**.
- **Bank transfer not yet** (`paymentReceived=false`) — `PENDING` + `PENDING`; `Payment` row `PENDING`, no receipt; settle later with `verifyPayment` (admin verification works without a receipt).

**Emails:** the shop always gets a dedicated manual-order notice saying "manual" + channel. With an email: COD → receipt; transfer received → payment-approved (never the pending-verification email); transfer not yet → pending-verification with receipt-independent copy. No email → nothing to the customer and nothing fails.

**Products:** staff may also sell an inactive (hidden) product or an inactive variant in a manual order — the picker marks it "HIDDEN"; stock is still checked. Web orders keep rejecting inactive catalogue items.

**Reads (spec 054 §4.6):** admin order answers include `source`, `channel`, `createdByStaffId`, `createdByStaff` (`{ id, fullName }`), `listShippingCost`, `discountReason` and `listUnitPrice`; customer answers (`GET /orders`, `GET /orders/:id`) strip them. `GET /products/:productId/variants` is staff-accessible (`isStaffRequest`): admins/moderators see inactive variants, visitors see active only. `GET /admin/payments/pending-verifications` and `GET /admin/payments/verification-history` include `source` too, and `receiptUrl` stays `null` for a manual transfer (no receipt exists).

#### POST /orders
Create new order from cart.

**Headers:** `Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "shippingAddressId": "address-id",
  "shippingMethodId": "delivery-method-id", // required: the delivery cost comes from it (spec 051 §7.7)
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

### Order Numbers & Guest Tracking (spec 046)

Orders carry **two** numbers: `displayNumber` (`IBD-QK418`, shown everywhere a person reads it) and `orderNumber` (long cuid, kept as the secret reference for payment proof). `displayNumber` is drawn at random when the order is created (24 letters × 24 letters × 1,000; I and O excluded) and a unique index guarantees no duplicates.

#### POST /orders/track
Public. Body `{ "email", "orderNumber" }` where `orderNumber` may be the short number in any form (`IBD-QK418`, `ibd-qk418`, `#qk418`, `QK 418`) or the long reference of an older order. The email is matched case-insensitively against the guest email or the account email. A miss — wrong number, wrong email, nonexistent order — always returns the same `404 "Order not found or email does not match"`. Rate limits: 5 requests / 15 min per IP, and 10 *failed* lookups / hour per email (`429 RATE_LIMIT_EXCEEDED`). The response contains `displayNumber` and `orderNumber`.

Order, payment-verification and promo-code responses include `displayNumber` next to `orderNumber`. The full contract is in `specs/046-short-order-numbers-API.md`.

### Feature Switches & Gift Wrap (spec 047)

Optional features have on/off switches stored in the `store_settings` table and managed by admins in Admin → Features (`GET /admin/features`, `PATCH /admin/features/:id`); the storefront reads `GET /store-settings` (switches + gift-wrap fee). The registry is `src/config/features.ts` — a future add-on is one new entry. Everything defaults to OFF; reads are cached 15 s and cleared on every change.

**Gift wrap**: `giftWrap`/`giftMessage` on cart items, draft items and guest order items; the server applies the fee (one per product line, from the setting) and stores it as `OrderItem.giftWrapFee` (snapshot) and `Order.giftWrapTotal` (added to the total, excluded from promo discounts and the free-delivery threshold). Products opt out with `giftWrapAvailable=false`. When the switch is off or the product disallows it, a stored choice is ignored and an explicit request is rejected (400). Staff mark lines wrapped with `PATCH /admin/orders/:orderId/items/:itemId/wrapped` (`wrappedAt`). Order emails show the wrap and the HTML-escaped message. Full contract: `specs/047-feature-switches-and-gift-wrap-API.md`.

### MODERATOR Role & Dashboard Overview (spec 048)

`UserRole` has `MODERATOR` (migration `20261012100000_moderator_role`). Staff routes (dashboard stats/overview, reports, low stock, orders list/status/payment-status, payment verification, wrap marking) accept ADMIN **or** MODERATOR (`requireStaff`, `requireRole('ADMIN','MODERATOR')`, declared before the admin-only gate in `admin.routes.ts`); everything else stays ADMIN-only. A moderator cannot mark refunds. The last active admin cannot be demoted. `GET /admin/dashboard/overview?days=7|30` returns needs-attention counts (all-time), today vs yesterday, a daily trend, latest orders, best sellers and low stock — **Karachi days** (UTC+5). Tolerant address parsing keeps one malformed order row from breaking the order list. Full contract: `specs/048-moderator-role-and-dashboard-overview-API.md`. **Gift-wrap filter (spec 047 addendum):** `GET /admin/orders?giftWrap=pending` lists orders with a gift wrap still to do (Confirmed/Processing), `giftWrap=any` every order placed with gift wrap; the same rule feeds the dashboard's `giftWrapsToDo` count.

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
Get dashboard statistics (admin or moderator).

**Headers:** `Authorization: Bearer <access_token>`

**Query:** `period` = `daily`, `weekly`, `monthly` (default) or `yearly`; optional `startDate` / `endDate` as `YYYY-MM-DD` (a whole Karachi day, UTC+5) or a date with a time. Periods without dates start at 00:00 Karachi time. An impossible date answers 422. See `specs/061-shared-code-refactor-API.md`.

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

**Inactive records (spec 045 §7.2):** inactive products, variants and categories are returned only to a valid admin token; everyone else gets 404 (lists omit them).

**Request bodies (spec 045 §8):** the validation middleware replaces `req.body` with the schema's cleaned output — unknown fields are dropped and defaults/transforms applied; query and params stay raw.

**Category photo (spec 045):** create/update accept an optional `imageUrl` — a URL on our own Cloudinary account (`https://res.cloudinary.com/<cloud>/…`); `null` clears it. It is returned by `GET /categories` and `GET /categories/tree-view`.

---

### Inquiry Endpoints (spec 045)

#### POST /inquiries
Submit a bulk-order or school-list inquiry. **Public** (no login) — protected by a CSRF token pair (`X-XSRF-TOKEN` + `X-XSRF-SIGNATURE`, from `GET /csrf-token`), per-IP rate limits (5 per hour, 20 per day) and a hidden honeypot field.

**Request body:**
```json
{
  "type": "BULK_ORDER",
  "name": "Ahmed Khan",
  "phone": "0333 235 9864",
  "email": "ahmed@example.com",
  "message": "50 reams of A4 paper for our office",
  "quantity": "50 reams",
  "deliveryArea": "Landhi, Karachi",
  "source": "bulk-order-page",
  "website": ""
}
```
`type`, `name`, `phone`, `message` are required. `website` is the honeypot — leave it empty.

**Responses:** `201` `{ success: true, data: { id }, message }` · `403` missing/invalid CSRF · `422` `VALIDATION_ERROR` with per-field `details` · `429` `RATE_LIMIT_EXCEEDED` with `retryAfter` seconds.

The full contract, rules and examples are in `specs/045-homepage-support-apis-API.md`.

---

## Authentication & Authorization

### JWT Token System

The system uses a dual-token approach:

1. **Access Token**: Short-lived (15 minutes), contains user ID, email, and role
2. **Refresh Token**: Long-lived (7 days, or 30 with `rememberMe` at sign-in; spec 071 §6), used to obtain new access tokens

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
      - Sending and templates replaced in December 2026: see "Email sending (spec 062)" at the end of this file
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

18. **XPay Payment Gateway** — `specs/041-xpay-payment-gateway.md` · test record `specs/041-xpay-payment-gateway-TEST-CASES.md` *(backend Phases 0–5 and frontend Phases 0–6 implemented and tested — **334/334 backend tests green across 28 suites with no §14.2 row left unasserted** and **118/118 frontend cases across 11 suites**, every guard asserted at the level §14.2 asks for; remaining: the sandbox matrices **M1–M28** (M27 ✅ done 2026-09-30) / FE-1…FE-12, the frontend **CSP enforcement** (implemented 2026-09-30 as report-only — the FE-12 observation and the `CSP_ENFORCE` switch remain), live cutover, and the §13 monitoring decision (see the monitoring note below); **B7 / G-5 closed** and **FE-X1 fixed** in this pass)*
    - **Embedded (onsite) checkout**: XPay Element (by PostEX / XStak) renders the payment fields inside our own checkout. There is **no redirect and no return page**; supersedes the PayFast plans (specs 021 / frontend 037, never implemented)
    - Server-side PaymentIntent creation with `x-api-key` / `x-account-id` / `x-signature` (HMAC-SHA256 over the serialized body); webhook `PAYMENT_INTENT_NOTIFICATION` verified against its own HMAC secret
    - MVP payment methods: **Card + JazzCash** (easypaisa, wallets, BNPL and Raast are additive later)
    - **Phase 0 (prerequisites & security hardening)** — see *Security → Security Hardening (Spec 041 Phase 0)*
    - **Phase 1 (data layer)** — `XPAY_ONLINE` replaces the unused `PAYFAST_ONLINE`; `Payment` gains 13 additive `xpay*` columns; new `XPayPaymentAttempt` (one row per PaymentIntent — the webhook correlation key) and `ProcessedWebhookEvent` (idempotency ledger, which also serves as the dead-letter queue). Hand-edited migration avoids a Postgres type-recreation lock
    - **Phase 2 (client & cryptography)** — `src/config/xpay.ts` (mode-selected credentials, fail-fast boot validation, test/live pairing check), `xpay.constants.ts` (method registry with `integrationMode`, PI statuses, ceiling-rounding `toXPayAmount`), `xpay-signature.service.ts` (sign + verify, timing-safe, hex-case normalised), `xpay.client.ts` (serialize-once-sign-once POST, retrying GET, breaker, granular provider-error mapping, credential-leak guard), `utils/circuit-breaker.ts`, `utils/payment-errors.ts`
    - **Phase 3 (intent & status endpoints)** — `POST /payments/xpay/intent`, `GET /payments/xpay/:paymentIntentId/status`, `GET /payments/xpay/order/:orderId/status` (the refresh-surviving recovery path) and `GET /payments/xpay/config`. Guards: **A6/C2** pre-intent reconciliation (refuses to create while an existing attempt is unresolved, and *never* creates a second intent when the gateway cannot be reached), **B1** per-order attempt cap, **B2** in-flight lock implemented as an atomic conditional `UPDATE`, **C3** staleness rule, **A5/C1** `hasLiveAttempt`/`canRetry`/`attemptsRemaining`. New modules: `payment.state-machine.ts` (legal transitions; `PAID → FAILED` is unrepresentable, which is what enforces A1) and `xpay.mapper.ts` (the only place XPay's status vocabulary is interpreted; an unknown status changes nothing rather than being guessed)
    - **Phase 4 (webhook & fulfilment)** — `POST /webhooks/xpay`: no auth and no CSRF (the HMAC signature *is* the auth), both documented signature recipes, fail-closed when the secret is missing, an environment guard so a stage event can never mutate a live order, a **B6** route-scoped 64 KB body limit, and a generous limiter that can never drop a notification. Ingestion is write-then-process: the `ProcessedWebhookEvent` unique key is the duplicate defence (a replay is a no-op 200), and an event that fails to apply keeps `processedAt = null` so the reconciler can retry it — the ledger is the dead-letter queue. `applySucceededIntent` is the single fulfilment path (**A1** terminal guard, **X2** amount+currency check against the amount actually sent, **A7** paid-after-cancel, **C4** order-total-changed flag) and `markIntentFailed` applies the terminal guard *first*, leaves the order `PENDING` for retry and **never restocks**. The dedupe key includes `status`, so a `requires_action → succeeded` transition is applied rather than deduped away. Every conditional predicate is now derived from `payment.state-machine.ts` (`predecessorsOf` / `NON_TERMINAL_STATUSES`) rather than hardcoded: a hardcoded `paymentStatus = 'PENDING'` silently refused to fulfil a **successful retry** after a decline — the customer was charged and the order stayed unfulfilled — and dropped the `AMOUNT_MISMATCH` / `PAID_AFTER_CANCEL` review flags on a failed payment, erasing the record that a refund was owed. A verified success for an already-`FAILED` payment is now applied as a recovery (`recovered_after_failure`, `xpay.fulfilment.recovered_after_failure` log), which is what spec §6.6's `FAILED → PAID` transition was always for
- **Phase 5 (reconciliation jobs)** — `src/jobs/xpay-reconciliation.job.ts` registers three bounded, breaker-aware sweeps in `src/jobs/index.ts`: the **stranded-intent reconciler** (every 10 min — the primary safety net for a lost webhook, since XPay guarantees no delivery or ordering), the **unprocessed-notification replay** (every 15 min: re-runs `ProcessedWebhookEvent { processedAt: null }` and dead-letters it at `XPAY_WEBHOOK_MAX_ATTEMPTS`), and the **abandoned-order sweep** (every 15 min: `Payment FAILED` + `Order CANCELLED` + restock + retry link). Adds the **D5 daily money-reconciliation digest** (`xpay-reconcile-report.job.ts`, 3 AM) and 90-day ledger retention to `cleanupJob`. Three details are load-bearing: the retrieve path passes the **provider's** reported amount into the X2 check (feeding our own stored figure back in would make the check vacuous exactly where a lost webhook is most likely); the sweep's restock is gated on a conditional `paymentStatus: 'PENDING'` transition, so a payment landing mid-sweep releases **no** stock (**A2**); and before releasing stock the sweep asks XPay once more, leaving the order untouched if that verification fails. Restocking was extracted to `order-stock.service.ts` so order cancellation and the sweep cannot drift apart. Retention deliberately deletes only *processed* ledger rows — an unapplied row is dead-letter evidence and is kept until a human resolves it
    - **Phase 6a — notifications (§10) + support reference (§12.5 / D2)** — the receipt and the admin new-order notification are now a consequence of the **verified payment** rather than of order creation: checkout no longer sends them for `XPAY_ONLINE` (it announced an unconfirmed order as confirmed, and nothing was sent when the payment actually succeeded), and `applySucceededIntent` sends both once the success transition is applied. Three new emails exist — `PAYMENT_FAILED` on a terminal decline, `PAYMENT_EXPIRED` on the abandoned sweep, and an **amount-mismatch alert to ops** — dispatched through `xpay-notifications.service.ts` from the transitions in `xpay.service.ts`, detached via `runDetached` so the webhook still answers XPay before any mail is attempted (§10). Every error response now carries `error.reference` = the request id, set inside `sendError` so no call site can forget it (§12.5). `PAYMENT_EXPIRED` deliberately states the cancellation instead of §10's "your order is still waiting" wording, because the sweep cancels the order and §9.3 refuses a retry for a `CANCELLED` order
    - **Phase 6b — HTTP-level coverage (§14.2)** — `tests/integration/xpay-endpoints.http.test.ts` exercises the real routers end to end (config, validators, the webhook contract incl. **B3**/**B6**, and the guards against real rows: guest ownership 403, 409 `ALREADY_PAID`, 404, the A5 status view, and an un-correlatable notification reaching the ledger), so the route/validator/middleware wiring is asserted rather than assumed
    - **Phase 6e — the last open row: payment-method placement (§14.2, 2026-09-27 → 2026-09-28)** — the *"Order creation … + COD + Bank Transfer regression"* row now has its own suite, `tests/integration/order-placement.db.test.ts` (11 cases, replacing a 2-case file), because **absence** is what a careless change breaks: an `XPAY_ONLINE` order must arrive with the `Payment` row the intent endpoint depends on, **no** receipt token, stock decremented once, **no** PaymentIntent and **no** email at placement; a COD order keeps its confirmation; a bank-transfer order records and moves its receipt out of `tmp/` (retrying once, and keeping the order plus notifying if the move still fails rather than losing it) and is told *pending verification* rather than *confirmed*. Two refusals — a forged receipt token, and a genuinely signed token whose asset Cloudinary no longer holds — assert that **nothing is written**. Four further cases need no database and pin the *schema* gate that makes a tokenless bank transfer unreachable (`verifyReceiptToken(undefined)` throws a `TypeError`, not a 400 — recorded as a service-level hardening follow-up, not fixed here). Getting there needed a mock of the **bare `cloudinary` package**, not of our config module: a bank-transfer order confirms the uploaded asset with a live `cloudinary.api.resource(publicId, { type: "authenticated" })` call, which is also why the suite was previously mistaken for needing a receipt-token fixture rather than a stub. This closes the last open row in the test record's §9 table — repo-wide the suite set is **33 suites / 395 tests**, of which **27 suites / 297 tests pass** and the same **six** pre-existing `401` category/variant admin suites fail (98 tests)
    - **⚠️ Monitoring divergence (§13) — recorded 2026-09-25 (morning), superseded the same day by Phase 6c below.** The bullet is kept as the record of *why* the sink was added: §13 specifies 22 counters/gauges/histograms with alert thresholds, but the stack then had **no metrics library** (no `prom-client`, no OpenTelemetry, no Sentry SDK — `winston`/`morgan` only), so the guards emitted `metric:` **log fields** instead of scrapeable series. Eight of the table's tags are emitted today (`invalid_signature`, `environment_mismatch`, `out_of_order`, `dead_letter`, `reconcile_report.sent`, plus `payment.failed`, `payment.abandoned`, `amount_mismatch`); the log names deliberately **are** the metric names, so eight rows can be alerted on today by log match and a later move to real counters renames nothing. Nineteen tags were not emitted, and **three thresholds are provably log-blind**: `intent.create.duration` p95 (percentiles need a histogram), `breaker.state` (logged only on transitions — an OPEN breaker that stays open is silent) and `pending.older_than_2h` (a standing condition, not an event) — **all three are answered now** by the derived gauges and the histogram of Phase 6c. Full detail and the two candidate routes (`prom-client` + a private `/metrics` scrape, or **Sentry Application Metrics**, which speaks the same counter/gauge/distribution triad and can alert on metric thresholds via Monitors) were recorded in spec §13.1; `@prometheus-io/client` (the maintained successor of the deprecated `prom-client`) was chosen, and **G-4** now tracks only the wiring remainder of §13.1
    - **Phase 6c — monitoring (§13) + the metrics sink** — the §13 divergence recorded earlier that day is closed: `@prometheus-io/client` (the maintained successor of the deprecated `prom-client`) drives a per-process `Registry` in `src/utils/metrics.ts`, and `GET /metrics` serves it in the Prometheus text format behind a **constant-time bearer token** (`METRICS_TOKEN`) — a wrong or missing token gets **404** rather than 403 (an unauthenticated caller must not learn the route exists) and an unset token makes the endpoint indistinguishable from a missing route (**fail closed**). **Grafana Cloud** was the intended consumer; since 2026-09-26 the consumer side also exists **locally** — `monitoring/` runs Prometheus + Grafana + **Alertmanager** with all 25 §13 alert rules, a 14-panel dashboard and a severity-routed notification policy provisioned, and the scrape is verified live rather than assumed (`up{job="ibd-backend"} = 1`, 29 `xpay_*` series present, token gate re-confirmed 404/404/200). Two points stay open and are not glossed: the §13 rules are **authored, not validated** (they need real traffic — the first staging scrape), and the **notification channel now exists** — an Alertmanager container (`:9093`) routes `severity=critical` immediately (1 h repeats, never muted) and `severity=warning` on 12 h repeats with quiet hours 23:00–07:00 Asia/Karachi, supports silences, and inhibits the dependent "no data" rules so one outage is one email. Its mail goes out over **Brevo SMTP**, whose login/key are the one credential still to be pasted (the app's `BREVO_API_KEY` is a different secret — Alertmanager speaks SMTP only). A **daily digest** (`src/jobs/ops-digest.job.ts`, 03:05; `scripts/send-ops-digest.ts` on demand) emails the *state* of monitoring — firing **and** pending alerts, the three gauges, 24 h counters — and reports an unreachable Prometheus as unreachable rather than as zero. The production/cloud scrape still needs `METRICS_TOKEN` set in that environment, because the endpoint fails closed everywhere else; `Sentry` is not involved in §13: neither project has a Sentry SDK, and Sentry Application Metrics was considered and rejected. Two kinds of instrument, deliberately: counters and both histograms are **pushed** when the event happens, while the three gauges that describe a **standing condition** (`xpay_pending_older_than_2h`, `xpay_webhook_dead_letter_backlog`, `xpay_breaker_state`) are **derived on scrape** via `collect()` — a pushed gauge would only be refreshed when something moves, and these are true precisely when nothing has, which is what made them log-blind before (an OPEN breaker that stays open logged nothing, because only transitions were logged). Each derived gauge swallows its own database error and warns instead, so one failing query cannot turn a whole scrape into a 500. Twelve of the table's rows are wired at their event sites — `intent.create` success/failure/duration, `attempt_cap_hit`, `invalid_signature`, `environment_mismatch`, `out_of_order`, `dead_letter`, `reconcile.applied`, `reconcile_report.sent`, `payment.failed`, `payment.abandoned`, `amount_mismatch` — and **the remaining nine were wired in the follow-up pass of 2026-09-26**, so every §13 row now has a series behind it: `webhook.received`/`.duplicate`/`.failed`, `webhook.unknown_order_ref`, `webhook.apply_attempts` (observed on a first-shot apply **and** on each successful replay, or its p95 could never exceed 2), `payment.paid` (the applied transition only), `paid_after_cancel` (A7), `order_total_changed` (C4, after the flag is persisted), `indeterminate` (both `mapping.unrecognised` branches — the D1 case the backend can actually observe, since `IndeterminateOutcomeError` is defined but never thrown), `intent.lock_contention` and `reconcile.errors` (every caught sweep-iteration failure). Three of them are documented as **rates, not counts** (`indeterminate`, `reconcile.errors`, `apply_attempts`) so the rules are not written naively. `xpay.sdk.load_failure` is deliberately absent (frontend-reported per §13). **Scraped locally, not in staging/prod — and no Sentry:** `monitoring/README.md` documents the local stack (Prometheus + Grafana, 25 rules, a 14-panel dashboard, a verified `up = 1` scrape); `METRICS_TOKEN` is still unset in staging/prod and no cloud scrape job exists there, so the §13 rules remain authored, not validated; and **Sentry error tracking is not integrated** (no `@sentry/*` dependency in either project, no `Sentry.init`, and the `SENTRY_DSN=` placeholder in `.env.example` has no reader), Sentry Application Metrics having been the rejected alternative for §13
- **Phase 6e — `/metrics` no longer keeps Neon awake (2026-10-20, spec 049)** — once Grafana Cloud scraped `/metrics` every 60 s, the four database-derived gauges (`xpay_pending_older_than_2h`, `xpay_webhook_dead_letter_backlog`, `ibd_inventory_out_of_stock`, `ibd_inventory_low_stock`) ran a query per scrape and the free-plan Neon compute (5-minute autosuspend, not configurable) never slept. They now go through `dbGauge()` in `src/utils/metrics.ts`: a cached value, refreshed only when the pool's `acquire` event shows the database was used within 45 s (`src/utils/db-activity.ts`), on the first scrape, or when the cache is older than `METRICS_DB_GAUGE_MAX_AGE_SECONDS` (default 7200). A failed refresh keeps the last value; `ibd_db_gauges_age_seconds` exposes staleness. The three XPay sweeps (every 10/15 min) used to keep it awake ~two thirds of the day with nothing to do while XPay is not live; they are now wrapped in `gateXPaySweep` (`src/utils/xpay-work.ts`) and skip a tick unless an XPay order/intent/webhook was seen in the last `XPAY_ORDER_ABANDON_HOURS + 1` h, a sweep found rows, it is the first tick after boot, or it is the 00/06/12/18:00 idle check. The cron still fires and a skip counts as a healthy run, so the job-absence alerts are unchanged ; the abandoned-cart job moved from hourly to every 3 h and its absence alert from 2 h to 6 h (spec 049 §5)
- **Cancelling an order restores its stock once (2026-11-27, spec 051 §7.8)** — the admin status menu did not restock; two cancellations at once, or the payment sweep racing an admin, could restock twice.
- **A delivery method is required on every order (2026-11-27, spec 051 §7.7)** — `shippingMethodId` was optional and an order without it was charged Rs. 0 delivery.
- **Sizes and colours enforced at cart and order (2026-11-27, spec 051 §7.6)** — guest orders did not check that a `variantId` belonged to the item's product and charged that variant's price; products with options could also be ordered without one. Both are refused now, going by active variants (`src/services/variant-selection.ts`).
- **The database can sleep again (2026-12-21, spec 070, not deployed)** — the gate that lets idle XPay sweeps skip the database (049) was built anew on every tick, so it never skipped and kept Neon awake about 16 h a day. It is now built once, with a test of the real cron wiring; the public cache lasts 24 h instead of 1 h.
- **Public catalogue cache — browsing no longer wakes Neon (2026-11-08, spec 050)** — with the scrape and cron jobs fixed (049), Neon still woke about every 10 minutes: storefront reads (category tree, shipping methods, store settings, variants, lists, product pages) each ran a query, and since the frontend's move to Server Actions every page view sends several of them from Vercel. `src/utils/public-cache.ts` adds `cachePublicResponse(ttl)` in front of the public GETs: anonymous requests only (anything with `Authorization` bypasses it, so staff still see hidden items), `200`s only, keyed by full URL, capped at 500 entries, `X-Cache: HIT|MISS`. Lifetimes are 1 h, except the category tree, which is kept **until the next write**; `GET /products/:id/stock` is never cached. Freshness comes from `clearPublicCacheOnWrite` (mounted in `app.ts`): any successful write under `/api/v1` — except `/auth`, `/csrf-token`, `/users`, `/cart`, `/orders/draft`, `/orders/track`, `/promo-codes/validate`, `/inquiries`, `/webhooks/brevo` — empties it, together with the `products:*`/`categories:*` service caches, just before the response is sent. The abandoned-order sweep clears it after a restock commits. Phase 2 (2026-11-09): `GET /products/:productId/variants` also returns `imageCount` per variant (a `_count` in the same query), so the storefront fetches a variant's photos only when it has some. Details: `specs/050-public-catalogue-cache.md`
- **Service cache capped; malformed requests are 400 (2026-12-03, spec 059)** — the `products:*` service cache in `src/utils/cache.ts` is keyed by the visitor's query string and had no size limit, so distinct `minPrice`/search values each stayed for the 5-minute TTL (the old code ran out of heap after ~3,100 anonymous requests under a 512 MB limit). It now keeps at most `MAX_CACHE_ENTRIES` (500), dropping the oldest. `error.middleware.ts` answers a body that is not valid JSON (`entity.parse.failed`) or a URL with broken `%`-encoding (`URIError`) with `400 INVALID_INPUT` "The request could not be read" instead of a 500. Test report: `specs/059-full-app-test-campaign.md`
- **Database stall, sign-up names, Google sign-in (2026-12-03, spec 059 owner decisions)** — (D-02) the pool sets a driver-side `query_timeout` (`DATABASE_QUERY_TIMEOUT_MS`, default 20 s, `0` = off) and `keepAlive`; a timed-out query fails and its connection is dropped, so a stalled database gives errors instead of requests that never end. `GET /health/db` answers **503 within 3 s** when the database does not respond, and any request whose database call times out answers `503 SERVICE_UNAVAILABLE` (not 500); `GET /health` stays a pure liveness check (a DB-aware liveness probe would restart the container on every Neon blip), so uptime monitors should watch `/health/db`. (D-01) the sign-up name gate (`isSuspiciousName`, spec 008) keeps every bot rule but judges only Latin letters with them, treats `-` `'` `.` as name breaks and allows one inner capital (McDonald), so names in Urdu or other scripts and names like "Fatima-Tuz-Zahra" pass; names may now hold letters, spaces and `' - .` only (digits, links and symbols are refused). (D-04) Google sign-in binds `state` to a nonce cookie (login CSRF), see `/auth/google/login`
- **Phase 6d — monitoring parked (2026-09-26, §2.2g)** — the local Prometheus + Alertmanager + Grafana stack is **unwired, not deleted**, because the target deployment is a **single container on Hugging Face Spaces**: a three-container compose file has nowhere to run there, and the Digital Ocean host meant to carry it does not exist yet. Keeping it "live" on a dev box while it is absent from the deployment is exactly the kind of difference between *verified* and *deployed* this project has been careful to record, so the state is now explicit: `/monitoring/` is **gitignored outright** (it was never tracked — `git ls-files monitoring` is empty — and `git push space main` is how the Space is deployed, so ignoring it is what guarantees it cannot arrive there), `.dockerignore` excludes it from the build context, and `docker-compose.monitoring.yml` opens with a **PARKED banner** carrying the three commands that bring it back. The 25 rules, the notification policy, the dashboard, `test-alert.sh`, `bundle.sh` and `ENVIRONMENT.md` are untouched and remain the source of truth. One behaviour change came with it: **`OPS_DIGEST_ENABLED` is now opt-in** (unset = silent) rather than enabled-by-default, because a digest whose entire job is to report *state* would otherwise email "Prometheus unreachable" every morning at 03:05 in a deployment that has no Prometheus; the cron entry in `src/jobs/index.ts` is deliberately left in place so re-wiring is one variable instead of a code change, and a unit test pins the unset-is-silent behaviour (18 tests in the digest suite). Everything needed to re-wire — the variables, the secret files, the scrape target line, the exact commands — is written down in `specs/041-monitoring/README.md` → *Re-wiring*
    - **Phase 6f — the frontend's XPay modules get their own tests, and FE-10 turns out never to have been implemented (2026-09-28)** — the frontend had 20 cases, all in `PaymentStep` / the `CheckoutClient` wiring / the F1–F3 fixes; the modules the flow actually depends on were unasserted. Five new suites take it to **8 suites / 89 cases, all green**: `xpay-messages` (29 — failure classification: **our** faults never read as a decline (§8.3b), the gateway's text never reaches a customer (S6), and `TIMEOUT`/`NETWORK_ERROR` stay *indeterminate* rather than "failed"), `xpay-sdk-loader` (11 — **S8**: a non-allow-listed SDK URL fails *and creates no script tag*, plus the §4.1 timing contract where a hanging CDN becomes a failure at 10 s and a late load is ignored), `xpay-element-mount` (12 — **S1/S2**: the constructor gets publishable credentials and nothing else, and a DOM assert of the two re-mount rules), `XPayFailureView` (9 — **D2** `error.reference`, the **D4** retry countdown, and a COD/Bank-Transfer route that exists even when no retry is allowed) and `xpay-motion` (8). That last one closed a gap the documents had *claimed*: the spec's accessibility row and **FE-10** both require `prefers-reduced-motion` to be honoured and Phase 5 recorded it as done, but a sweep for `motion-safe`/`motion-reduce` across `app/`, `components/` and `styles/` found **zero** hits against **72** `motion.*` animation props in the checkout — there was nothing to observe, and the sandbox case would have "passed" by doing nothing. It is now implemented for the surfaces 041 owns (`app/(protected)/checkout/utils/xpayMotion.ts` + the panel and failure view), with both halves asserted so the motion everyone else sees cannot silently disappear. Two findings came out of the same session and are recorded rather than fixed: the 626-line `useXPayPayment` state machine still has no direct unit tests (only the integration path), and **FE-X1** — `ibd-frontend/.gitignore` ignores `/tests` and `vitest.config.ts`, so `git ls-files tests` is **empty**: none of these 89 cases (nor the 20 before them, nor the F1–F3 security regressions) are in version control, and a fresh clone cannot run `npm test` at all, against 24 tracked test files in `ibd-backend`
    - **Phase 6g — the checkout blocker the tests could not catch: `paymentMethod: 'XPAY'` (2026-09-28)** — the first dev-server run of the embedded flow failed at the *order* step, before any XPay code executed: `POST /api/v1/orders` answered `422 Validation failed`. `app/(protected)/checkout/hooks/useOrderSubmission.ts` built the payload with `formData.payment.method.toUpperCase()`, which is right for `cod`/`bank_transfer` and **wrong for `xpay`**: the UI value became `'XPAY'`, not a member of the backend's `paymentMethod` enum (`COD | BANK_TRANSFER | XPAY_ONLINE`, `src/validators/order.validator.ts`), so every online checkout was rejected while COD and bank transfer kept working. Three things had hidden it — the expression carried an `as 'COD' | 'BANK_TRANSFER' | 'XPAY_ONLINE'` cast, the exact device that keeps `tsc` quiet when an enum is widened; every existing frontend suite **mocks `placeOrder`**, so no test ever read the argument; and the error log recorded only `"Validation failed"`. The mapping is now an annotated `Record<uiMethod, CreateOrderData['paymentMethod']>`, which makes an unmapped UI method a compile error rather than a 422 found in a browser. Frontend **Suite J** (6 cases) pins each mapping, asserts the value against the backend's enum list rather than today's spelling, and was mutation-checked (restoring `.toUpperCase()` turns two cases red) — the frontend is now **9 suites / 95 cases**. The same incident closed the missing half of **M1**: the error handler redacted `req.body` but never logged `error.details`, so the log named no field; it now logs `details` through `redactForLogs`, pinned by `tests/unit/error-log-details.test.ts` (3 cases — the field is named, a token/email inside `details` stays `[REDACTED]`, and a `500` with no details carries no key at all) — the backend is now **26 suites / 287 tests**. Repo-wide, re-measured for both: **34 suites / 398 tests** (28 / 300 pass; the same six pre-existing `401` category/variant admin suites fail) and, on the frontend, **15 suites / 194 tests** (12 / 183 pass; the same three pre-existing failures)
    - **Phase 6h — the panel that could not be paid: a freshly placed order read as an in-flight payment (2026-09-28)** — with Phase 6g's `422` fixed, the second dev-server run mounted the panel and still could not be used: instead of the card form the customer got the *end* of the flow — *"Still confirming your payment … please don't try to pay again, as that could charge you twice"* — seconds after placing an order that had no payment attempt at all, and that view has **no Pay Now**. The backend's own request log held the whole session: the mount-time `GET /payments/xpay/order/:id/status` returned **200** with `{ paymentStatus: 'PENDING', piStatus: null, attempts: 0, hasLiveAttempt: false, canRetry: true }`, was polled ~50 more times with the identical body, and `POST /payments/xpay/intent` was **never** requested — not even after the two **Check again** clicks. The cause was one clause in `app/(protected)/checkout/hooks/useXPayPayment.ts`: `resumeFromOrder` treated "no settled outcome" as "still confirming" (`if (applyStatusView(...)) return; beginConfirming(null)`), so *every* fresh order — `applyStatusView` is false for anything unsettled — was hidden behind the element-hiding `confirming` state, then the poll loop parked on `pending` after its 24-attempt budget. The field that answers exactly this question, `hasLiveAttempt`, had **no reader anywhere in the app**: the recovery view was fetched and discarded. It is now the single condition — a live attempt keeps *"Confirming…"* + **Check again**, no live attempt returns the payment form (where Pay Now mints a new intent for the same order, which *is* "Try payment again"), a **failed** read stays `confirming` because unknown is never "nothing in flight" (§8.3), and **Check again** now asks the same question through the same call with `refresh: true` instead of re-entering the poll it was stuck in. Frontend **Suite K** (`tests/unit/xpay-panel-resume.test.tsx`, 5 cases) mounts the real panel with the logged body as its fixture, asserts the four-way contract (form vs confirming vs unknown vs Check again → form), and was **mutation-checked**: restoring the old clause turns three cases red with the customer-visible symptoms while the two counter-cases stay green, so the fix cannot degrade into "always show the payment form". The frontend is now **10 suites / 107 cases**; repo-wide **17 suites / 207 tests (14 suites / 196 pass**, the same three pre-existing suites failing). Two honest residues are recorded: `canRetry` / `attemptsRemaining` are still unread (retryability is derived client-side), and the submission half of the hook (the 90 s confirm budget, `INTENT_IN_PROGRESS`) still has no direct unit test
    - **Phase 6i — the skeleton-only payment form: an `onReady` callback the v5 SDK cannot receive (2026-09-28)** — with Phase 6h's fix the panel finally stayed on the payment form, and the third dev-server run found the form itself missing: a shimmering skeleton in the element area, the Card/JazzCash toggle and the order total, and a **disabled Pay Now** that never came alive, on every device. The cause was ours, in the one object we hand the SDK — `xpay.element(selector, { paymentMethods: [method], onReady: (event) => … })`. Read against the artefact the config points at (`https://js.xstak.com/v5/xpay-stage.js` → 200 / 31,763 bytes, and the live `/v5/xpay.js` → 200 / 26,079 bytes), `element()` merges **all** options into the message it `postMessage`s into its own iframe (`const s = { ...options, clientSecret, publishableKey, domNode }; St(selector, s, this)`, and inside `St` the frame's `load` handler posts `{ event:'xpay-init', requestId, config: { ...s, parentOrigin } }` through `L(t,m){ t.postMessage(m,'https://js.xstak.com') }`) — and `postMessage` is a **structured clone**, so the callback made that message uncloneable: the browser threw `DataCloneError: () => {} could not be cloned.` inside the iframe's `load` handler, the iframe never received `xpay-init`, never rendered a field and never replied, and the SDK removes its **own** skeleton overlay (`#skeletonBox`, a white shimmering panel over the 150 px iframe) only on the iframe's `xpay-ready`/`iframeLoaded` message — precisely the reply that could no longer come. It was **reproduced against the real artefact in jsdom, driven by our exact call** (iframe `…/v5/core-stage/index.html`; `skeleton overlay … display=` never hidden; `function keys: onReady`; `structuredClone failures: 1 DataCloneError`). The same read settled two things that had been assumptions: **there is no element-level `onReady` in v5** — `onReady` occurs exactly **once** per build, as the *static* `XPay.onReady` that calls `window.xpayIsReady` and is never invoked by anything — so readiness is the iframe's **message**, which is what the SDK itself acts on (**FE-Q4 closed on that evidence**); and the `.js` artefact is a **classic script** (its `modulepreload` preamble is a Vite polyfill it carries), so the CDN `<script>` path §4.2 chose is right and **no npm package is involved or missing** — npm carries `@xstak/xpay-element-react-native` (React Native, v7) and a 2023-era `@xstak/xpay-element@0.2.1`, with **no v5 web package**. The fix moves the callback out of the SDK call: readiness is now read from the iframe's message, accepted only when the origin is `js.xstak.com` **and** the source is our own iframe (the check the SDK applies to its own), `window.xpayIsReady` is honoured as the SDK's own hook and restored on teardown, and a mount that reports nothing inside `XPAY_ELEMENT_READY_BUDGET_MS` (15 s) surfaces the existing *"temporarily unavailable"* view with Retry / Cash on Delivery / Bank Transfer instead of an empty box with a dead button (§8.5) — Retry now also re-mounts the element (`attempt`), which a script-level retry could never do because `window.XPay` is already on the page. The loader gained the complementary rule — **a 200 is not a usable SDK**: a `load` event that did not publish `window.XPay` is `failed`, not `ready`. Frontend **Suite L** — 6 new cases in `tests/unit/xpay-element-mount.test.tsx` (18/18) and 1 in `tests/unit/xpay-sdk-loader.test.ts` (12/12) — with the suite's fake SDK now performing the artefact's own `structuredClone` handshake, so a callback in the options fails the case; the readiness cases and Suite K's helper were rewritten to fire the real message, and **restoring `onReady: () => {}` turns 13 cases red with the artefact's own `DataCloneError`**. The frontend is now **10 suites / 107 cases**; repo-wide **17 suites / 207 tests (14 suites / 196 pass**, the same three pre-existing suites failing); `npx tsc --noEmit` clean. The honest residue is the lesson: the readiness *design* was right but was written against an SDK surface inferred from documentation prose, and the inference was wrong in a place where the wrongness was invisible — the element mounted, the container existed, the panel stayed `ready`, and the only witness was a `DataCloneError` swallowed by an iframe's `load` handler. Reading the artefact itself (31 KB, one `onReady` occurrence, one `postMessage`) answered in minutes what reasoning about the docs had not
    - **Phase 6j — the order-status route's guest proof was weaker than its own spec, and one backend fault code read as the customer's (2026-09-29)** — two findings from the same live-sandbox session. **(1) The proof.** §5.2b and §9.4 require guests to identify on `GET /payments/xpay/order/:orderId/status` with `guestEmail` **and** `orderNumber` (*"never by order id alone"*), and §5.1 enforces that pair for intent creation — but the status route shared the email-only `xpayStatusQuerySchema`, and `loadOrderForStatus` had no second half to compare, so knowing an email was enough to read an order's payment state. The order id is the identifier that leaves our systems (URLs, support mail), so this was the **weaker** proof exactly where the stronger one was documented. Now: a dedicated `xpayOrderStatusQuerySchema` (both-or-neither → `422`, naming the missing field), `loadOrderForStatus` taking one options object with a **required** `guestProof` (`'email'` for the PI-keyed route, `'email_and_order_number'` here — no default, so neither route can drift), and both values compared with a single `403` on mismatch. **(2) The fault.** The frontend's `GATEWAY_FAULT_CODES` was missing `INTERNAL_ERROR`, the API's own `5xx`, so a crash mid-payment told the customer *"we could not complete your payment. Please try again."* — a retry invitation for money that may already have moved — instead of §8.3b's gateway-unavailable copy plus the COD/Bank-Transfer switch; fixed on the frontend side (frontend spec change-log 2.2b). Tests: three new cases in `xpay-endpoints.http.test.ts` (half-proof `422`; wrong order number with a correct email `403` — the case the old check let through; and the PI-keyed route still accepting the email alone, pinning the deliberate difference) plus one in the frontend's `xpay-messages` suite — 6 xpay suites / **67** tests and 7 frontend suites / **85** tests green, `tsc` clean on both sides. **Live context:** a cloudflared tunnel to the dev backend now answers `POST /api/v1/webhooks/xpay` with `400` (signature missing) rather than `404`, so the receiver route is genuinely registered and reachable — the webhook registration itself remains the open item (§2.2h)
    - **Phase 6k — the webhook was working; the alert about it was not (2026-09-29)** — the live webhook had already done its job (`xpay_pi_39075e…`: verified, `CAPTURED`, order `cmulytgy0000as7zpk1qe9ex6` `PAID`/`CONFIRMED`, `signatureVerified: true` in the ledger, customer + admin emails sent) when a `curl -d '{}'` reachability probe against the same public URL raised *"XPay webhook signature verification FAILED"*. Whoever reads that alert must choose between auditing a secret and ignoring a scanner, and its two lines could not distinguish them — the diagnosis existed only in `http.log`, where the probe shows `user-agent: curl/7.81.0` and 2 bytes against XPay's `axios/1.13.6` and 2,178 bytes. **Diagnosis, not behaviour:** a rejected webhook now alerts with a **fingerprint** — sender user-agent, content type, byte count, the received header **names** (never values: the rejected request carries the very signature we could not verify) and whether the body carries the XPay envelope — with `verificationOutcome` separating *absent* from *present-but-wrong*, and a title that says *no action needed* for a probe versus *re-check the portal secret* for a genuine event. Making that readable exposed a second defect in our own logging: the redactor's `rawHeaders` heuristic read **any** even-length array of non-empty strings as header name/value pairs, so the alert's own `details` had its explanatory second sentence written as `[REDACTED]` — a two-line email about a failure with one line blank. The heuristic now requires the name half to be an RFC 7230 token, which is what header names always are and sentences never are; the field that recorded the header's presence was also renamed (`hasSignatureHeader` → `verificationOutcome`), because a key containing "signature" is redacted by its own name. Six new tests (five on the fingerprint, one on logger readability) — 26 suites / **300** tests green
    - **Phase 6l — the failed wallet payment nothing on our side would admit to: `requires_payment_method` + `transaction_details.status: FAILED` (2026-09-29)** — a live JazzCash attempt failed and the checkout panel sat on *"still confirming"* forever. The notification was delivered, verified and applied; the **verdict inside it** was never read. It carried `status: requires_payment_method` **and** `transaction_details.status: FAILED` with `gateway: jazzcash-wallet`, `status_code_from_bank: '156'` and *"The CNIC and mobile number you provided do not match or the provided mobile number does not have a JazzCash Wallet."* — a definitively dead payment, because `requires_payment_method` is also exactly what a genuinely *in-progress* attempt reads. So the status view answered `hasLiveAttempt: true`, `canRetry: false`, the dispatcher recorded no failure, and nothing ever settled the UI; where a path did record a `failureCode`, it was the PI status string itself — a value that names nothing an operator can act on and that no curated customer message matches. **The two XPay statuses answer different questions:** `pi_status` is the state of the *container* the customer may reuse, `transaction_details.status` is the verdict on *this attempt's money*, and on bank/wallet rails they disagree by design. New spec **§6.15** makes `deriveIntentVerdict` (`xpay.mapper.ts`) the **single authority** for *"did this attempt fail?"*, shared by the webhook dispatcher, the retrieve/`?refresh=1` path and the sweeps, so three paths cannot disagree about one PaymentIntent. Precedence: `pi_status: succeeded` wins outright (a stale transaction failure can never block or un-pay fulfilment — A1); a transaction failure is decisive **only** on `requires_payment_method`, `requires_action` or an **absent** PI status, so it can never be read out of a payload that also claims money is committed — `requires_capture` is deliberately excluded; a **present-but-unknown** PI status still acts on nothing (`xpay.indeterminate`, §13 D1) while an absent one no longer blocks a transaction-declared failure; and a transaction verdict can never *promote* an attempt to paid. The failure now routes into the **same** `markIntentFailed` handler the webhook always used (A1 and the attempt ledger intact, the retry offered), `syntheticPayloadFromRetrieve` carries `transaction_details` so a sweep- or refresh-discovered failure is recorded with the same reason a webhook-discovered one gets, and `classifyProviderFailure` maps the payload to a curated §6.7 code (`JAZZCASH_DETAILS_MISMATCH` · `AUTH_FAILED` · `TIMED_OUT` · `PAYMENT_FAILED`) with a `detail` of `pi=<x> txn=<y> [gateway=<g> bank=<n>]` — **provider prose reaches neither the customer nor the log** (§8.3b rule 1 / §7.7). Tests: the new `tests/unit/xpay-failure-verdict.test.ts` (18 cases — the precedence table, the classification, and that the detail carries no provider prose), `xpay-fulfilment.db` 13 → 18 (the live notification through the dispatcher, the status view offering the retry, the guard, a retrieve-shaped payload) and `xpay-intent-guards.db` 18 → 21 (the retrieve classification and `?refresh=1`) — **the 14 `xpay*` suites re-executed 204/204 green, `tsc --noEmit` clean**; spec change-log **2.2m**, frontend spec §8.3b + change-log **2.2c**, and the test-case file's §5b with totals refreshed. On the frontend side, two cases joined `xpay-messages.test.ts` (30 → 32) so the panel answers the new codes explicitly and no definitive failure is dressed up as a bank decline (§8.3b rule 2) — **10 suites / 110 cases green**.
    - **Phase 6m — the two live defects that came *before* the verdict: a payment killed by a housekeeping job, and a JazzCash value that could never work (2026-09-29)** — the same live session's other two findings (spec change-log **2.2l**, written up as `041-Progress.md` §6.15). **(1) The outage:** a live 3DS capture ended because the **process shut down** — the stranded-intent sweep's *opening* read (`prisma.xPayPaymentAttempt.findMany`) threw Prisma **P1008 / `SocketTimeout`**, and that read necessarily sits **outside** the per-item `try` because it is the query that *produces* the work list. The cron wrapper called the job as a bare `void job()`, so the rejection had no handler: it became an **unhandled rejection**, and this API's handler for one is a **graceful shutdown**. A read timeout in housekeeping took the payment path down mid-capture. `containSweepFailure` now wraps **all three** exported sweeps and `jobs/index.ts` registers every task through `runDetached`, so a future bare `void job()` cannot reopen the hole; `tests/unit/xpay-sweep-containment.test.ts` (4 cases) pins that a cycle **resolves** instead of rejecting, that an abort is logged with the error, that it is counted in `xpay.reconcile.errors`, and that one failure costs **exactly one** provider attempt — recorded with the Jest-ESM trap it had to work around (`jest.mock` is not hoisted above static imports here, so it uses `jest.unstable_mockModule` + a dynamic `import()`). **(2) The method:** JazzCash could not create an intent at all — XPay answered `400`, our guard mapped it to `PROVIDER_METHOD_NOT_ENABLED`, and the customer was told *"method unavailable"*. The cause was **vocabulary, not availability**: the registry sent `payment_method_types: 'jazzcash-wallet'`, a *hosted-checkout* spelling (the `payment_methods` enum), while the Payments API accepts only `card | bank | token`. Rather than guess, a probe asked the provider value by value and **only those three were accepted**; it is kept as `scripts/probe-xpay-methods.ts` (referenced from spec §2.7) because that answer is per account — it is now the only authority for the value. Code: JazzCash's `apiValue` is `bank`, every other registered method is `null`, `XPAY_INTENT_METHOD_TYPES` + `isXPayIntentMethodType` define the closed enum, and `resolveCheckoutMethod` **fails fast** on `null` instead of sending an invented string. Tests: `xpay-constants` +2, `xpay-intent-guards` +2
    - **Phase 6n — the test record corrected, the scratch files gone, and FE-X1 fixed (2026-09-29)** — `041-Progress.md` §6.16. The test record had been **understating** the set: the §1 table still read 27 suites / 326 tests because the two suites that *grew* during these fixes (+2 each) and the new containment suite (4) had never been added up. Re-measured per suite with jest's `--json` rather than by hand, the XPay-041 share is **28 suites / 334 tests**, and the whole set was then **re-run end to end — all 334 green** (14 `xpay*` suites 204/204, 14 supporting suites 130/130) instead of carrying a count forward; corrected in the test-case file, `041-Progress.md` and this file. Both throwaway probes were disposed of: `_tmp-inspect-xpay-failure.ts` and the two `_tmp-*.txt` dumps deleted, and `_tmp-probe-xpay-methods.ts` **promoted** to `scripts/probe-xpay-methods.ts`. **FE-X1 is fixed** — `ibd-frontend/.gitignore` no longer ignores `/tests` + `vitest.config.ts`, so the frontend regression net (**19 files**: 16 suites, the config, setup and shared utils) is committable for the first time; until this pass no clone could run `npm test`, including the 110 spec-041 cases that hold the payment panel (the commit itself is still outstanding)
    - **Phase 6o — the PCI question and the CSP origins, both answered by one DevTools session (2026-09-30)** — the two items that had been carried as blockers since the first audit are now **findings**. Spec change-log **2.2n**, frontend spec change-log **2.2d**, gap **G-5** closed, **M27 done**. **(1) B7 / M27 — PCI scope (§7.9):** the spec had called this the *highest-value unknown*, because the docs say "secure iframe" while `confirmPayment()` receives an `encryptionKey`, and the two positions imply materially different obligations. Two real staging checkouts settled it: the card fields render inside a **cross-origin iframe** (`https://js.xstak.com/v5/core-stage/index.html`, identical on both runs); the card POST (`/public/v1/payment/intent/confirm`) is issued **from the iframe** (`Referer: https://js.xstak.com/`) with `number`/`cvc`/`exp_month`/`exp_year`/`cardholder_name` as **ciphertext**; and the only requests reaching our own origin are Next.js server actions carrying `orderId`/`paymentIntentId`/`guestEmail` — no PAN, CVC or expiry in any header or body. **So the element is iframe-isolated and our scope is SAQ-A-EP — observed, not assumed**, which also means §7.9's escalation branch (every third-party script on the page becomes cardholder-data-environment surface) was **not** triggered. The only client-side credential on the wire was the **publishable** key plus `x-account-id`, exactly the S2 set. **(2) FE-Q1 / Q4 — the CSP allow-list (§7.4):** the SDK script **and** the element iframe share one origin, `https://js.xstak.com`, so the policy needs `script-src` + `frame-src` for it and nothing else for XPay; and the evidence **corrected** a documented assumption — the element's calls to `xstak-pay-stg.xstak.com` are made *inside* the iframe and governed by the iframe's own policy, so that host does **not** belong in our `connect-src` (§7.8's table said it did). Recorded rather than rounded off: a **3DS-challenge** frame origin still needs a look during M2/M4, and the production host names differ from stage (`-stg`, `v5/core-stage/`) — neither blocks the diff, since the origin it needs is `js.xstak.com` either way. **What remains is the CSP itself** (named constants, `report-only` first, then zero violations on a full staging run — frontend **FE-12**), which is now the last frontend security item. Evidence and the run-through live in `specs/041-xpay-payment-gateway-TEST-CASES.md` §5d and this file's PCI-scope section. **Addendum (same day, change-log 2.2o): the 3DS2 challenge was captured too, and it changed the CSP plan rather than the scope** — the challenge is an **SDK-injected overlay whose frame is `srcdoc`-based** (so no new `frame-src` origin) that POSTs to the **issuer's ACS**, which means **`form-action` must stay unset** (a srcdoc document inherits our policy; the ACS host varies by issuer) and **`script-src` must keep `'unsafe-inline'`** (the auto-submit is an inline script in a document the SDK writes, so no nonce can be injected) — two decisions that would otherwise have been discovered by breaking 3DS in production. **Addendum 2 — the vendor's guide pinned production, and the CSP it sequenced is now implemented (2026-09-30, spec change-logs 2.2p / frontend 2.2f).** The official **XPay Go-Live Guide** supplied the two values the capture could not: production **API base `https://xstak-pay.xstak.com`** and production **Web SDK `https://js.xstak.com/v5/xpay.js`**. **The origin is identical to stage**, so the policy needs no production variant, and the backend's `.env.example` already documented exactly that pair (which also closes the **G-10** SDK-URL ambiguity). The policy itself is no longer a plan: `ibd-frontend/lib/csp.ts` + one header in `proxy.ts`, sent as **`Content-Security-Policy-Report-Only`** with `CSP_ENFORCE=true` to enforce, holding the two deliberate omissions the challenge DOM demanded (no `form-action`; `'unsafe-inline'` kept in `script-src`) plus `script-src`/`frame-src` = `https://js.xstak.com` and `connect-src 'self'`. Eight guard cases (`tests/unit/xpay-csp.test.ts`, frontend **Suite M**) pin the values *and* the negatives, because a wrong-but-present CSP fails silently on a real card. **One more trap recorded rather than shipped:** the card iframe declares `allow="publickey-credentials-get *"`, so we deliberately send **no `Permissions-Policy`** header — one that omits that feature would leave it at its `self` default and disable passkeys inside the payment frame; if it is ever added it must carry `publickey-credentials-get=(self "https://js.xstak.com")`. Finally, the customer-facing side now matches the architecture: the Terms & Conditions (§5.2, §5.4, §7.5, §11.2, §11.4), Privacy Policy (§2.1, §2.3, new §2.4, §4.4, §5.2, §6.1) and a new About-page section state that XPay by PostEX — a PCI-DSS certified Pakistani gateway with tokenization, 3-D Secure and XShield fraud protection — collects the card data in its own secure frame, that it **never reaches our servers**, that we keep only the payment result and reference, and that we never ask for card details or OTPs by phone or email. Remaining: the **FE-12** observation, then enforcement.
    - Remaining: the sandbox matrices **M1–M28** and FE-1…FE-12 (Phase 7; the backend run sheet now exists in `specs/041-xpay-payment-gateway-TEST-CASES.md` §4 — expectations pre-filled, execution pending), the first **staging scrape** to sanity-check the §13 alert rules (the wiring itself is complete — §13.1; the stack itself is **parked** as of §2.2g — built and verified but not deployed, because the API runs as a single container on Hugging Face Spaces and the Digital Ocean host that would carry a three-container stack does not exist yet; note also that the digest is deliberately opt-in now (`OPS_DIGEST_ENABLED`), so an unwired deployment sends nothing at 03:05, but `METRICS_TOKEN` is unset in staging/prod and no cloud scrape job exists there; the notification channel now exists locally (Alertmanager on `:9093` with Brevo SMTP, whose credentials are still to be pasted, plus the 03:05 digest), so what remains is that threshold validation), and the Phase 8 live cutover — the production env pins (**G-9/G-10**) are now applied to `.env`, so cutover swaps `XPAY_MODE` and `XPAY_SDK_URL` **together**. **Sentry is not integrated at all** (no `@sentry/*` dependency, no `Sentry.init`; the `SENTRY_DSN=` placeholder in `.env.example` has no reader) — error tracking remains a separate deferred item

### Brands and publishers (spec 052, in progress)

`specs/052-brand-filters.md` · API: `specs/052-brand-filters-API.md`

- A product can have one brand, or publisher for books (`Brand` model; `Product.brandId` is optional).
- Admins create, rename, reorder, hide and restore brands under `/api/v1/admin/brands`. Removing a brand hides it
  and keeps its product links. A brand's slug never changes, so shared filter links keep working.
- Products accept `brandId`. The list filters with `?brand=slug,slug`, search matches brand names, and
  `GET /api/v1/brands` lists the filter options with product counts.
- Shoppers never see a hidden brand. The database client hides `Product.brandId` by default; a query that needs it
  must select it.
- `npm run brands:assign` gives existing products their approved brands (spec 052 §8): a dry run unless `--apply`,
  and it reads the database address from the shell only, never from `.env`.
- Still to come: the storefront and admin screens (frontend spec 049).

### Courier tracking (spec 055, backend done 2026-12-01)

`specs/055-courier-tracking.md` · API: `specs/055-courier-tracking-API.md` · tests: `specs/055-courier-tracking-TEST-CASES.md`

- `Shipment` stores manual courier handovers (newest row = current; a re-send adds a row). All writes go through
  `src/services/courier/`, whose provider registry currently holds only `manual`; a future courier API adds a provider
  file, secrets, a signed webhook and a status mapping — no order-code or schema changes.
- Staff save/edit a shipment with `PUT /admin/orders/:orderId/shipment` (`?newShipment=true` adds a re-send). The
  SHIPPED step of `PUT /admin/orders/:orderId/status` may carry the same fields in the same transaction; shipping
  without tracking stays allowed. `GET /admin/orders/courier-names` feeds the storefront's datalist.
- Admin, account and track-order answers include `shipment { courierName, trackingNumber, trackingUrl }` (or `null`),
  never internal fields; `Order.trackingNumber` stays synced for older readers.
- A shipped email (`ORDER_SHIPPED`) goes out once, claimed atomically via `Order.shippedEmailSentAt`; the delivery
  email now shows courier name + a validated `https://` link. All values in both templates are escaped.
- The additive migration was applied to local `ibd_test`; the full suite (88 suites / 1548 tests) passes there. Staging/production rollout needs the owner's go-ahead.

### Review links and approval (spec 056, backend done 2026-12-02)

`specs/056-review-links.md` · API: `specs/056-review-links-API.md` · tests: `specs/056-review-links-TEST-CASES.md`

- `Review` now has moderation states (PENDING/APPROVED/REJECTED) and can belong to an invited guest instead of an
  account. **Every** new review starts PENDING; only APPROVED reviews are public and count towards a product's
  rating. Signed-in reviews without an invite require a delivered purchase.
- `reviewInvites` feature switch is off by default (wait 1–30 days, default 3). On the first admin delivery, with
  the switch on and an email present, one `ReviewInvite` is scheduled. A nightly job (04:03 Asia/Karachi, spec 073) sends due
  invites in batches with atomic claims, up to 3 retries, a 14-day stop and a 20/day cap; tokens are 32 random
  bytes encoded base64url with only their SHA-256 hash stored, and expire after 7 days.
- Public `POST /review-invites/lookup` and `/reviews` accept the token in the body (guest CSRF + 10/15 min limiter)
  and return one generic error for bad/expired/cancelled links. `GET /admin/reviews` and
  `PUT /admin/reviews/:id/status` give admins a moderation queue; the legacy approve route maps `false` to PENDING.
- Additive migrations `20261202000000_review_links` and `20261202010000_review_invite_email_type` were applied to
  local `ibd_test`; the full suite (92 suites / 1575 tests) passes there. Staging/production rollout needs the
  owner's go-ahead. **Rollback note:** hide guest reviews before rolling back past the first one.

### Review links made by staff (spec 072, backend built 2026-12-25)

`specs/072-staff-review-links.md` · API: `specs/072-staff-review-links-API.md`

- Staff make a 30-day link for a delivered order; admins also a quick link for a sale that was never entered as an order.
  Same table, page and approval as the emailed links. Only the token's hash is stored, so a link is shown once.
- `ReviewInvite.orderId` and `email` are optional, with `channel`, `customerName`, `createdById`, and `ReviewInviteItem` for
  quick links. Migration `20261225180000_staff_review_links` (additive).
- **Rollback note:** cancel open quick links before going back to older code, which expects an order on every invite.

### Scheduled jobs run once a night (spec 073, built 2026-12-25)

`specs/073-nightly-jobs.md`: clean-up, XPay report, monitoring digest, review emails and cart reminders run from 04:00
Asia/Karachi within 5 minutes, so they wake Neon once a day. XPay sweeps keep their 10/15 minutes while there is XPay work;
deal starts and ends stay on time. This replaces the times given under spec 049 above.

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

**Public response cache (spec 050, in front of everything below):** anonymous public GETs are answered from memory for 24 h (1 h before 2026-12-21, spec 070) (category tree: until the next write) and emptied by any successful catalogue write — see `specs/050-public-catalogue-cache.md`.

**Service cache configuration:**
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

### "Email me my link" for account holders (spec 058, 2026-12-04)
`POST /api/v1/orders/draft/send-link` also finds a checkout saved on an account, by the account's email. The answer
and the limit are unchanged. Details in `specs/058-lint-cleanup-API.md`.

### Email on a resumed checkout (spec 058, 2026-12-04)
`GET /api/v1/orders/draft/:token` now returns `draftOrder.email`, so a checkout reopened from the emailed link can be
ordered without typing the email again. Details in `specs/058-lint-cleanup-API.md`.

A save (`POST /api/v1/orders/draft`) that sends the draft's current `resumeToken` keeps that link working; any other
save issues a new one. The resume answer also carries `draftOrder.accountCheckout`, true for a checkout saved on an
account, which the storefront only opens signed in (spec 058).
`POST /api/v1/orders/draft/:token/continue-as-guest` turns an account's saved checkout into a guest checkout under
its email, for a link holder who cannot sign in.

### Fixes found during the lint cleanup (spec 058, 2026-12-03)

`specs/058-lint-cleanup-API.md`

- Image uploads keep the `altText` an admin sends; without one, "Product image" is saved.
- New product pictures go after the existing ones, so the order an admin saves (`PUT /api/v1/images/:id`) stays.
- `DELETE /api/v1/auth/account` validates its body. No body is allowed (Google accounts have no password).
- The Brevo webhook accepts only text for `event` and `message-id`.
- All lint rules are errors; `npm run lint:ci` allows no warnings.

## Deployment

### CI and the production gate (spec 051)

Every push runs `.github/workflows/ci.yml`: format, lint (no warnings allowed since spec 058), typecheck, tests, build, npm audit,
gitleaks, Semgrep, a Docker build, and the whole test suite on an empty PostgreSQL after applying the migrations. Dependabot opens weekly update pull requests.

Production is deployed **only** when you start `deploy-production.yml` by hand (Actions → Deploy production → branch
`main` → type `deploy`). It refuses a commit whose CI run did not succeed, applies migrations, pushes to the Space,
waits for that commit to be running and checks the health endpoint. Details: `specs/051-production-foundation-and-signed-api.md`.
Node 24 is required.

### DigitalOcean droplet deployment (spec 060)

The API is moving from the Hugging Face Space to a DigitalOcean droplet (1 vCPU, 2 GB RAM). Until the cutover the Space
stays live and the droplet workflow is not run. The droplet, the production database (Neon) and the Vercel functions move
to **Singapore** together (decided 2026-12-21, spec 060 §12).

- **Deploy:** Actions → "Deploy to droplet" (`.github/workflows/deploy-droplet.yml`) → branch `main` → type `deploy`.
  The same gates as the Space deploy (CI must have passed). The image is built on GitHub's runner, uploaded over SSH
  (`docker save | ssh docker load`, no registry), migrations are applied, then `deploy/droplet/deploy.sh` stops the old
  container, starts the new one and rolls back by itself if `/api/v1/health/db` is not 200 within 2 minutes.
- **On the droplet:** Caddy (HTTPS, `deploy/droplet/Caddyfile.example`) → the API on `127.0.0.1:5000`. Environment in
  `/etc/ibd/backend.env`; optional script settings (memory cap) in `/etc/ibd/deploy.env`.
- **Hand rollback:** `ssh deploy@<droplet> "bash -s -- <older tag>" < deploy/droplet/deploy.sh` (`docker images ibd-backend`
  on the droplet lists the 3 kept tags). The same command with the current tag applies a changed `backend.env`.
- **One-time setup and safety nets:** `deploy/droplet/setup.sh` (run once as root) adds 2 GB swap, Docker with capped
  logs, Caddy, the firewall (SSH, 80, 443 only), the `deploy` user, `/etc/ibd` and the DigitalOcean metrics agent.
  `deploy.sh` caps the API at `API_MEMORY_LIMIT` (default 1200m) and restarts it automatically. Memory and disk alerts
  are set in the DigitalOcean control panel. A Node heap limit is proposed, not set (spec 060 §7).
- **Do not build on the droplet:** it fits in 2 GB now (spec 060 §3) but takes the only CPU from customers for minutes.
- Settings, setup, cutover order and the memory safety nets: `specs/060-digitalocean-droplet-migration.md`.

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
BREVO_API_KEY
BREVO_WEBHOOK_SECRET
EMAIL_FROM
EMAIL_REPLY_TO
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

# Run tests (refuses a remote database: see Testing below)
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

Tests refuse a database that is not on this machine. If `.env` points at Neon, use one of these (more in
`specs/051-production-foundation-and-signed-api.md` §7.1):

- without a database: `DOTENV_CONFIG_PATH=/dev/null npm test`
- with a local one: add `DATABASE_URL` and `DIRECT_URL`, both pointing at `127.0.0.1`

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

### Signed storefront requests (spec 051)

The storefront signs each server-side call with HMAC-SHA256 (`INTERNAL_API_HMAC_SECRET`).
`INTERNAL_API_SIGNATURE_MODE` is `off`, `log` or `enforce`; in `enforce`, an unsigned call gets
`403 INVALID_INTERNAL_SIGNATURE`. Health, provider webhooks, Google OAuth redirects and CORS preflight are not checked.
A signed visitor call carries the visitor's IP, so rate limits count per visitor. With `IP_HASH_SECRET` set, logs
store a keyed hash instead of the address. CORS is unchanged.

A signature shows a request came through the storefront, not that a person made it.

Who may call each route is listed and tested in `tests/unit/route-access.test.ts`; a new route needs a line there
(spec §7.2). Tests refuse a database that is not on this machine, so plain `npm test` stops when `.env` points at
Neon; spec §7.1 has the commands for running them.

Format, rollout and secret rotation: `specs/051-production-foundation-and-signed-api.md`; headers and error reasons:
`specs/051-production-foundation-and-signed-api-API.md`.

### Token revocation (spec 053, phase 1)

Access and refresh JWTs carry `tv` (tokens without it count as 0, so the deploy signs nobody out). `authenticate` reads a
60-second cached user row: the role comes from that row, and a missing, inactive or version-mismatched user gets `401
TOKEN_REVOKED` on protected **and** optional-auth routes. The version is raised and sessions deleted on logout-all,
password reset, both password-change paths, role change, deactivation and account deletion; single-device logout
removes one session only, and that session's access tokens end with it (claim `sid`, spec 071). The account lock is 10 wrong passwords. Refresh, reset and verification tokens are stored as
SHA-256 hashes, with a fallback lookup for rows made before the deploy. Details: `specs/053-api-security-hardening.md`,
`specs/053-api-security-hardening-API.md`. Bot checks are deferred (owner decision 6);
refresh tokens are replaced on use since spec 071.

Spec 053 also adds failure-counted rate limits: login 5/15 min per IP + email and 30/15 min per IP, reset/verify 10/15
min, password change 5/15 min per user, refresh 60/15 min per token hash, saved-checkout reads 30/15 min. A bearer
header only bypasses guest CSRF when it verifies; receipt tokens use `RECEIPT_TOKEN_SECRET` (fallback `JWT_SECRET`);
JSON/form bodies are limited to 2 MB and oversize requests get `413 PAYLOAD_TOO_LARGE`.

### One order per checkout (spec 053, phase 3)

`POST /orders` **requires** an optional-by-rollback `Idempotency-Key` UUID header: without it the answer is `400
IDEMPOTENCY_KEY_REQUIRED`. The service enforces this for both the web and admin (054) order paths. The additive
migration is `idempotency_keys` (unique on scope + key, scope = user id or a SHA-256 of the guest email), the claim is
written before any work and its `orderId` inside the order transaction, so a claim without an order can never point at
a saved one. A repeat with the same key and body returns the saved order with no email and no stock movement; a changed
body gets `422 IDEMPOTENCY_MISMATCH`; a key still running gets `409 ORDER_IN_PROGRESS`; a claim older than two minutes
is retaken; a failed attempt releases the claim. The daily cleanup job deletes claims older than 24 hours. Guest scope
is a hash, so the transient table holds no addresses. `CHECKOUT_IDEMPOTENCY_REQUIRED=false` is a temporary cutover
rollback, not the steady state. Tests: `tests/unit/idempotency-key.test.ts`,
`tests/integration/order-idempotency.db.test.ts`.

Secret rotation (every name, where it is set, what breaks, how to check): `specs/053-secret-rotation-runbook.md`.

### Security Measures Implemented

1. **Authentication**
   - JWT tokens with expiration and a token version (`tv`) checked against the user row (spec 053)
   - Refresh-token rotation is deferred (spec 053 §9: the storefront must first prove every refresh path can save the cookie)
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

### PCI scope for the hosted payment element (Spec 041 §3.1 / §7.9 — finding **B7**, gap **G-5**)

**Status: ✅ RESOLVED 2026-09-30 — the element is iframe-isolated, so our scope is SAQ-A-EP. Observed, not assumed.** This section now carries the finding; the "provisional" wording it replaces is kept in the spec's change-log trail (**2.2n**) because the uncomfortable fact it recorded — that *nothing in the repository said so* — is the reason the observation was made at all.

**The observation (M27 — one staging checkout, two runs):**

| # | Check | Result |
|---|---|---|
| 1 | **Elements** — where the card fields live | Inside a **cross-origin iframe**: `https://js.xstak.com/v5/core-stage/index.html`. The same on both checkouts |
| 2 | **Network** — where the card data goes | `POST https://xstak-pay-stg.xstak.com/public/v1/payment/intent/confirm` issued **from the iframe** (`Referer: https://js.xstak.com/`); `number` / `cvc` / `exp_month` / `exp_year` / `cardholder_name` appear in the body as **ciphertext** |
| 3 | **Our origin** — what reaches us | Only Next.js server actions carrying `orderId` / `paymentIntentId` / `guestEmail`. **No PAN, CVC or expiry** in any header or body |
| 4 | **`encryptionKey`** | The ciphertext is consistent with the browser encrypting *inside* the iframe before sending — so our page never holds plaintext, and the key our config endpoint hands over is not sufficient to expose card data |
| 5 | **On the wire** | `x-api-key` is the **publishable** key plus `x-account-id` — exactly the client-side set S2 allows |

**The position, now established.** XPay documents the element as "XPay-hosted payment fields" and the OpenAPI describes the card form as rendered in a **secure iframe**; the observation confirms that, so:

- Our scope is **SAQ-A-EP** — no cardholder data is stored, processed or transmitted by our systems; the
  provider's iframe collects it.
- Our obligations are **host-side hygiene**: the CSP, no card-field DOM access, no keylogging or script
  injection on our own page, and a tight third-party-JS posture on the checkout route.
- Only `XPAY_PUBLISHABLE_KEY` and `XPAY_ACCOUNT_ID` may reach the browser (both publishable by design, and
  the account id is required by the element). `XPAY_API_KEY`, `XPAY_API_SIGNATURE_SECRET` and
  `XPAY_WEBHOOK_HMAC_SECRET` are **server-only** and must never become `NEXT_PUBLIC_*` (§7.10) — verified
  clean in the Phase 7 sweep (`specs/041-xpay-payment-gateway-TEST-CASES.md` §7).

**Why it was genuinely uncertain (and why the answer mattered).** `confirmPayment()` receives an `encryptionKey`, which implies **client-side encryption** of the collected values — and that pulls in a different direction from "the provider renders it in an iframe we cannot touch". The two statements are not the same architecture, and the answer changes our obligations materially:

| If the card fields are… | Our PCI scope | What we must guarantee |
|---|---|---|
| a **cross-origin iframe** (expected) | **SAQ-A-EP** | Host-side hygiene only — CSP, no card-field DOM access, no keylogging our own page |
| rendered in **our DOM** | **materially higher** — the cardholder-data environment touches our page | Every script on the page is in scope: the CSP becomes mandatory immediately, XSS and third-party-tag posture must be tightened before launch, and the element's own JS becomes part of our audit surface |

**The procedure used (M27 — executed 2026-09-30, ~5 minutes during a staging payment):**

1. DevTools → **Elements**: is the card input inside `<iframe src="…xstak…">`, or a direct `<input>` in our DOM?
2. DevTools → **Network**: does the card-data POST go direct-to-XPay (iframe origin), or through our origin?
3. Confirm where `encryptionKey` is used — if the browser encrypts before sending, a *leaked* key would not expose card data, but our page is still handling it.

**Decision rule — and how it resolved.** If the fields had turned out **not** to be iframe-isolated, then before go-live we would have had to (a) ship the CSP regardless of the sequencing in §7.8, (b) re-audit every third-party script on the checkout route, and (c) **replace this section** with the revised scope. **The fields are iframe-isolated, so the escalation was not triggered** — the scope statement stays SAQ-A-EP and the CSP ships because SAQ-A-EP requires one, not because the scope moved.

**What the same observation gives the frontend (§7.4 / FE-Q1).** The SDK script and the element iframe are both on `https://js.xstak.com`, so the CSP needs `script-src` + `frame-src` for that **one** origin, and `connect-src 'self'` — because the element's calls to `xstak-pay-stg.xstak.com` are made *inside* the iframe and are governed by the iframe's own policy. (The earlier §7.8 assumption that the API host belonged in our `connect-src` was wrong; corrected in the spec.)

**The 3DS challenge, resolved the same day:** it needs **no** extra CSP origin — the SDK injects a full-viewport overlay whose challenge document is a **`srcdoc` frame** (no third-party frame URL at all) — but it does add two hard requirements. Because a srcdoc document **inherits our policy**, the challenge's cross-origin POST to the **issuer-chosen** ACS (`mtf.gateway.mastercard.com` in the observed run) is governed by our **`form-action`**, so that directive must stay **unset** (a conventional `form-action 'self'` would break every challenge, and no single ACS host can be pinned); and its **inline auto-submit script** cannot carry a nonce we inject, so **`script-src` must keep `'unsafe-inline'`**. Nothing here changes the scope — the OTP travels browser → ACS directly. **Still open:** nothing about the scope. The **production host names** were settled the same day by XPay's own Go-Live Guide (production API base `https://xstak-pay.xstak.com`, production SDK `https://js.xstak.com/v5/xpay.js` — **the same origin as stage**, so the CSP needs no production variant), and the CSP itself is **implemented** as report-only (`ibd-frontend/lib/csp.ts` + `proxy.ts`) with 8 guard cases; what remains is the observation (**FE-12**: zero violations on a real payment **plus** a 3DS2 challenge) and the `CSP_ENFORCE=true` switch. Note that `Permissions-Policy` is deliberately **not** sent for a related reason — the card iframe declares `allow="publickey-credentials-get *"`, so a header omitting WebAuthn would silently disable passkeys inside the payment frame (frontend §7.4).

> The run sheet for M27 — steps, the expected values and the surrounding sandbox cases — is in
> `specs/041-xpay-payment-gateway-TEST-CASES.md` §4; the finding itself is recorded there as **§5d** and in the
> spec's §7.9 (change-log **2.2n**).


### XPay fulfilment without a webhook (Spec 041 §5.2 / §8.3 / §9.2)

**The problem this closes.** A sandbox payment could be **captured at XPay while our order stayed
`PENDING`** — the panel spent its poll budget and parked on *still confirming*. The cause was structural
rather than a bug in one branch: `?refresh=1` (the single status call that learns the truth) recorded the
`succeeded` status and deliberately **did not fulfil**, deferring to the webhook — which in local
development cannot arrive at all (XPay cannot POST to `localhost:5000`), and in the deployed Space 404s
until the build is current.

**Three code paths now own the money, and none of them is the webhook alone:**

| Path | Behaviour |
|---|---|
| `GET /api/v1/payments/xpay/order/:orderId/status?refresh=1` (`xpay.service.ts`) | Applies `applySucceededIntent` on a `succeeded` retrieve — the same single writer the webhook uses — then **re-reads** the order so the response reports `PAID`/`CONFIRMED`. Later polls are pure database reads (the attempt is terminal), so the panel still asks XPay exactly once. A failed retrieve degrades to the stored state with `200` instead of a `500`. |
| Any status read — `GET …/order/:orderId/status` (and the PI-keyed `GET …/:paymentIntentId/status`) | A **recorded** success — `piStatus = succeeded` while the `Payment` is still non-terminal — is repaired *before* the view is built, so an order whose notification never arrived settles on the next read, with or without `?refresh=1`. Same `repairStrandedSuccess` the sweep uses, no gateway call (the status was verified when it was recorded), idempotent by A1. Without it that shape is actively harmful: a terminal status is not a *live* attempt, so the view reported `canRetry: true` and the panel invited a second payment for a capture that had already succeeded. |
| `sweepAbandonedOrders` (`xpay-reconciliation.job.ts`) | A `succeeded` attempt on our ledger (a verified success whose fulfilment never completed) is **fulfilled by `repairStrandedSuccess`, never cancelled** — previously it looked terminal to the sweep, so a paid order was cancelled and its stock released, violating §9.2/A2. A non-terminal attempt is still verified with the provider before any cancel, and when the breaker is OPEN the order is **skipped** (`skippedUnverifiable`) rather than cancelled unverified. |

All three sit on the same guarded transitions (A1 terminal guard, X2 amount check, A7 `paid_after_cancel`,
C4 total-changed flag), so they are idempotent: re-running any of them cannot fulfil or restock twice.

**Webhook registration (still required — these fixes make a payment work without it, not instead of it).**
XAP → **Store Info → Keys Details → webhook configuration**: URL `https://<public-host>/api/v1/webhooks/xpay`
(public HTTPS, **no browser-user authentication** in front of it), one event — `PAYMENT_INTENT_NOTIFICATION`
— and copy the **Webhook HMAC secret** into `XPAY_API_WEBHOOK_SECRET` (a separate key from
`XPAY_API_SIGNATURE_SECRET`; the header is `x-signature`, HMAC-SHA256 hex over the raw body). The payload's
`mode` must match `XPAY_MODE` or the event is refused `400 ENVIRONMENT_MISMATCH`.

**Tests:** `tests/integration/xpay-intent-flow.http.test.ts` (refresh fulfils; retrieve failure degrades; a
plain read repairs a recorded success **without calling XPay** and stops offering a retry, while a
non-terminal attempt is still left alone) and `tests/integration/xpay-sweeps.db.test.ts` (stranded success
fulfilled, no restock, idempotent).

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

## Email sending (spec 062)

- All email goes through `services/email.service.ts` to `services/email/brevo-client.ts`: one `POST
  /v3/smtp/email`, 10 s timeout, one retry for `429`/`503` when the wait is 5 s or less, an idempotency key per email,
  and a circuit breaker that pauses calls for a minute after five server or network failures in a row. SMTP,
  Nodemailer and the Brevo SDK are no longer used.
- Every send leaves an `EmailLog` row; the Brevo webhook updates it by message id, with or without angle brackets.
- Customer emails carry `EMAIL_REPLY_TO`; emails to the shop do not.
- Tests cannot reach Brevo: `tests/setup.ts` empties the key and fails a test that tries.
- Shared look (phase 2): `services/email/` (`theme.ts` with `email-theme.json`, `html.ts` escaping by default,
  `components.ts`, `plain-text.ts`). `npm run email:preview` writes sample emails to `email-previews/`.
  `EMAIL_LOGO_URL` overrides the logo; links use `FRONTEND_URL`.
- Customer emails (phase 3): one template per email in `services/email/templates/`; `email.service.ts` builds the data,
  renders and sends it with a plain-text version. Order dates are printed in Karachi time. The saved-checkout email is
  priced by `savedCheckoutEmail` (`draft-order.service.ts`), the same pricing the resume link shows. Pages the emails
  link to must stay where they are: the storefront checks this in `tests/unit/email-links.test.ts`.
- Internal emails (phase 4): `templates/staff-*.ts`, short footer, no reply address. Order notices link to
  `/admin/orders?order=<id>`. No email markup remains in `email.service.ts`, `ops-alert.service.ts` or the report jobs.
- Settings: `BREVO_API_KEY`, `EMAIL_FROM`, `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO`, `EMAIL_LOGO_URL`, `ADMIN_EMAIL`,
  `BREVO_WEBHOOK_SECRET`. `EMAIL_SERVICE`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_SECURE`, `EMAIL_USER`, `EMAIL_PASSWORD`
  and `BREVO_TEMPLATE_*` are read by nothing since this spec: delete them from a deployment only **after** it has run
  this code for a day (the release before it still needs `EMAIL_SERVICE=brevo`). Steps: spec 062 §5.1.
- Header: a navy band with the storefront's `ibd-logo-main.png`; `EMAIL_LOGO_URL` replaces it (for the planned
  navy-background logo). Requirements and steps: `specs/062-email-logo-guide.md`.
- Shop-taken orders have no receipt upload: `POST /orders/track` returns `receiptUploadAllowed`, and
  `POST /orders/:orderId/receipt` refuses a manual order with `400` (spec 062 §10).

## Shared code (spec 061, not released)

Moves only, except one rule: `POST /orders/draft` now requires a Pakistani phone number on the shipping and billing
address and stores it as `+92…`, as orders do. Another value answers `422` `Invalid Pakistani phone number`.

- Checkout fields: `validators/shared/order-fields.ts`. Session start: `startSession` in `auth.service.ts`.
- Product list and product page: `services/product-listing.service.ts` (was `product.service.optimized.ts`).
- List answers: `generatePaginationMeta` (`utils/pagination.ts`). Sale targets: the `SaleTargets` type.
- Web and manual orders: `services/order-shared.ts` holds delivery cost, totals, line building (`checkedLine`),
  `insertOrder`, stock and the idempotency link. A change there changes both kinds of order.

`GET /admin/reports` (`type=sales|customers`) takes `startDate` and `endDate`: a plain `YYYY-MM-DD` is a whole Karachi
day, a date with a time is taken as written, an impossible date answers `422`. Details: `specs/061-shared-code-refactor-API.md`.

## Reports, CSV and order filters (spec 064, 2026-12-14)

- What counts as a sale lives in `services/order-filters.ts` (`REVENUE_STATUSES`: Confirmed, Processing, Shipped,
  Delivered) and is used by the dashboard and the reports. So do the order filters `status`, `paymentMethod` and
  `payment=collected|uncollected`; "uncollected" never includes closed orders.
- `GET /admin/reports?format=csv` answers a file. The customer report and every CSV are admin only.
- `GET /admin/dashboard/orders` gives count, sum and newest 8 orders for a filter (admin and moderator).
- Details: `specs/064-report-exports-API.md`.

## Category pages support (spec 067)

- Category and product slugs are fixed after creation: `PUT` with another slug answers `400`.
- Product lists break ties by `id`, so pages do not overlap.
- `GET /categories/tree-view` counts active products only, unless inactive ones are asked for.
- Campaigns cannot use the slugs `category` and `brand`. Details: `specs/067-seo-catalogue-support-API.md`.

## Delivery prices by region (spec 063, 2026-12-14)

Delivery can be priced for eight regions: every province, with Karachi apart from the rest of Sindh. The switch is the
feature `regionalDelivery`, off by default, and it can be on only while every region has a delivery method. Karachi uses
the method's own prices; the other regions use `ShippingRate` rows (`PUT /shipping-methods/admin/:id/rates`, admin only).
`priceDelivery` (`src/services/delivery-pricing.ts`) is the one price rule for quotes, web orders, saved checkouts and
manual orders. It works the region out from the address; a region or price sent by a browser is never used. Orders store
`shippingRegion`. Details: `specs/063-delivery-prices-by-region.md` and `-API.md`.

## Logging out and the last admin (spec 071)

- Access tokens carry `sid`, their `sessions` row. A token whose row is gone gets `401 TOKEN_REVOKED`; the check is
  remembered for 60 seconds in `utils/auth-user-cache.ts`.
- `services/last-admin.service.ts` keeps at least one active admin when an account is demoted, deactivated or deleted,
  also when two requests arrive together. Details: `specs/071-logout-and-last-admin.md`.
- Adding to a cart and placing its order take turns (`lockCart`). `POST /orders` answers `400` when the customer's cart
  changed since it was priced, and only the ordered lines leave the cart.
- `POST /orders` with `createAccount`: the address is saved in small letters, `password` follows the sign-up rules
  (`422` otherwise), and the verification email is sent, because the account cannot sign in before it is verified (§5).
- `services/session-refresh.service.ts` replaces the refresh token for callers that can save it. The old one works until
  the new one is used; a replaced one that comes back later ends that login (`[Security]` in the log).
