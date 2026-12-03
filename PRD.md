# Product Requirements Document (PRD)
## Iqbal Book Depot - E-Commerce Backend

---

## 1. Project Overview

**Project Name:** Iqbal Book Depot Backend
**Version:** 1.0
**Date:** May 2026
**Status:** Planning Phase

### 1.1 Executive Summary
Iqbal Book Depot is an e-commerce platform specializing in stationery items and locally-manufactured registers/journals. The backend system will provide a robust, secure, and scalable API to support the online store, enabling customers to browse products, manage carts, place orders, and track deliveries. The system will also provide comprehensive admin capabilities for inventory management, product uploads, and order processing.

### 1.2 Business Objectives
- Create a reliable e-commerce backend to support online sales of stationery and custom registers/journals
- Streamline inventory management for both third-party stationery items and locally-manufactured products
- Provide secure user authentication and role-based access control
- Enable efficient order processing and tracking
- Build a foundation for future payment gateway integration
- Establish a scalable architecture to support business growth

---

## 2. Target Users

### 2.1 Primary Users
- **Customers:** Individuals and businesses purchasing stationery items and custom registers/journals
- **Administrators:** Staff members managing inventory, products, orders, and system operations

### 2.2 User Personas

**Persona 1: Regular Customer**
- Needs: Browse products, add to cart, place orders, track deliveries, view order history
- Pain Points: Wants easy navigation, secure checkout, reliable delivery tracking

**Persona 2: Business Customer**
- Needs: Bulk ordering, custom register specifications, invoice generation
- Pain Points: Requires detailed product information, stock availability, order management

**Persona 3: Admin/Store Manager**
- Needs: Upload products, manage inventory, process orders, update stock levels, generate reports
- Pain Points: Needs efficient tools to manage large product catalogs and order volumes

---

## 3. Core Features & Requirements

### 3.1 User Authentication & Authorization

#### 3.1.1 User Registration
- **FR-AUTH-001:** Users can register with email, password, full name, and phone number
- **FR-AUTH-002:** Email validation (valid format, unique in system)
- **FR-AUTH-003:** Password requirements: minimum 8 characters, at least one uppercase, one lowercase, one number, one special character
- **FR-AUTH-004:** Send email verification link upon registration
- **FR-AUTH-005:** Account remains inactive until email is verified
- **FR-AUTH-006:** Verification link expires after 24 hours

#### 3.1.2 User Login
- **FR-AUTH-007:** Users can log in with email and password
- **FR-AUTH-008:** Return JWT access token (short-lived, 15 minutes) and refresh token (long-lived, 7 days)
- **FR-AUTH-009:** Failed login attempts tracked (max 5 attempts, then 15-minute lockout)
- **FR-AUTH-010:** Support "Remember Me" functionality via refresh tokens

#### 3.1.3 Password Management
- **FR-AUTH-011:** Users can request password reset via email
- **FR-AUTH-012:** Send password reset link to registered email
- **FR-AUTH-013:** Reset link expires after 1 hour
- **FR-AUTH-014:** Users can set new password via reset link
- **FR-AUTH-015:** Password history: prevent reuse of last 3 passwords

#### 3.1.4 Token Management
- **FR-AUTH-016:** Access tokens contain user ID, email, role, and expiration
- **FR-AUTH-017:** Refresh tokens stored securely in database with user association
- **FR-AUTH-018:** Endpoint to refresh access token using valid refresh token
- **FR-AUTH-019:** Endpoint to logout (invalidate refresh token)
- **FR-AUTH-020:** Endpoint to logout from all devices (invalidate all user's refresh tokens)

#### 3.1.5 Role-Based Access Control (RBAC)
- **FR-AUTH-021:** Two roles: `USER` and `ADMIN`
- **FR-AUTH-022:** Middleware to protect routes based on authentication status
- **FR-AUTH-023:** Middleware to protect routes based on user role
- **FR-AUTH-024:** Default role for new registrations: `USER`
- **FR-AUTH-025:** Only existing admins can promote users to `ADMIN` role

---

### 3.2 Product Management

#### 3.2.1 Product Catalog
- **FR-PROD-001:** Products have: name, description, slug (URL-friendly unique identifier), category, subcategory, price, SKU, images (multiple), stock quantity, weight, dimensions
- **FR-PROD-002:** Support for product variants (e.g., size, color, binding type for registers)
- **FR-PROD-003:** Each variant has its own SKU, price, and stock quantity
- **FR-PROD-004:** Products can be marked as "featured" or "new arrival"
- **FR-PROD-005:** Products have a "locally_manufactured" flag for workshop items
- **FR-PROD-006:** Support for product specifications (key-value pairs, e.g., "Paper Quality: 70 GSM")
- **FR-PROD-007:** Products accessible by both ID and slug for SEO-friendly URLs

#### 3.2.2 Categories & Organization
- **FR-PROD-008:** Hierarchical category structure (Category → Subcategory)
- **FR-PROD-009:** Categories have slug field for SEO-friendly URLs
- **FR-PROD-010:** Example categories: Notebooks & Registers, Writing Instruments, Art Supplies, Office Supplies, School Supplies, Custom Registers
- **FR-PROD-011:** Products can belong to multiple categories/tags
- **FR-PROD-012:** Categories accessible by both ID and slug

#### 3.2.3 Product Search & Filtering
- **FR-PROD-013:** Search products by name, description, SKU, tags
- **FR-PROD-014:** Filter by category, subcategory, price range, availability (in stock/out of stock)
- **FR-PROD-015:** Filter by "locally manufactured" products
- **FR-PROD-016:** Filter by "featured" and "new arrival" flags
- **FR-PROD-017:** Sort by: price (low to high, high to low), newest, popularity, rating
- **FR-PROD-018:** Pagination support for product listings
- **FR-PROD-019:** Dedicated endpoints for featured products and new arrivals

#### 3.2.4 Product Reviews & Ratings
- **FR-PROD-020:** Authenticated users can rate products (1-5 stars)
- **FR-PROD-021:** Authenticated users can write text reviews with optional title
- **FR-PROD-022:** Users can only review products they have purchased (verified purchase badge); spec 056 extends this to invited guests and makes every new review pending admin approval
- **FR-PROD-023:** Users can update their own reviews
- **FR-PROD-024:** Users can delete their own reviews
- **FR-PROD-025:** Users can view all their reviews across products
- **FR-PROD-026:** Display average rating and total review count for each product
- **FR-PROD-027:** Support filtering reviews by rating (1-5 stars)
- **FR-PROD-028:** Support sorting reviews (most recent, most helpful)
- **FR-PROD-029:** Admins can moderate/delete inappropriate reviews

#### 3.2.5 Inventory Management
- **FR-PROD-030:** Real-time stock quantity tracking
- **FR-PROD-031:** Automatic stock deduction upon order confirmation
- **FR-PROD-032:** Low stock alerts when quantity falls below threshold (configurable per product)
- **FR-PROD-033:** Email notifications to admins for low stock items
- **FR-PROD-034:** Stock history tracking (additions, deductions, reasons)

---

### 3.3 Admin Product Management

#### 3.3.1 Product CRUD Operations
- **FR-ADMIN-001:** Admins can create new products with all attributes
- **FR-ADMIN-002:** Admins can upload multiple product images (max 5 per product)
- **FR-ADMIN-003:** Admins can update product details, pricing, and stock
- **FR-ADMIN-004:** Admins can soft-delete products (mark as inactive, not visible to customers)
- **FR-ADMIN-005:** Admins can restore soft-deleted products

#### 3.3.2 Bulk Operations
- **FR-ADMIN-006:** Admins can bulk update stock quantities via CSV upload
- **FR-ADMIN-007:** Admins can bulk update prices
- **FR-ADMIN-008:** Admins can export product catalog to CSV

#### 3.3.3 Category Management
- **FR-ADMIN-009:** Admins can create, update, delete categories and subcategories
- **FR-ADMIN-010:** Admins can reorder categories for display priority

---

### 3.4 Wishlist Management

#### 3.4.1 Wishlist Operations
- **FR-WISH-001:** Authenticated users can add products to wishlist
- **FR-WISH-002:** Users can view all items in their wishlist
- **FR-WISH-003:** Users can remove items from wishlist
- **FR-WISH-004:** Wishlist persists across sessions (stored in database)
- **FR-WISH-005:** Users can move items from wishlist to cart
- **FR-WISH-006:** Display product availability status in wishlist (in stock/out of stock)

---

### 3.5 Shopping Cart

#### 3.5.1 Cart Operations
- **FR-CART-001:** Authenticated users can add products to cart
- **FR-CART-002:** Users can specify quantity and product variant
- **FR-CART-003:** Users can update item quantities in cart
- **FR-CART-004:** Users can remove items from cart
- **FR-CART-005:** Users can view cart with item details, quantities, and total price
- **FR-CART-006:** Cart persists across sessions (stored in database)
- **FR-CART-007:** Cart automatically removes items if product becomes unavailable
- **FR-CART-008:** Cart shows warning if item quantity exceeds available stock
- **FR-CART-009:** Endpoint to get cart item count (lightweight query for header badge)

#### 3.5.2 Cart Validation
- **FR-CART-010:** Validate stock availability before checkout
- **FR-CART-011:** Validate product prices (use current price at checkout, not cached price)
- **FR-CART-012:** Calculate total with tax and shipping (if applicable)

---

### 3.6 Order Management

#### 3.6.1 Order Placement
- **FR-ORDER-001:** Users can place orders from cart
- **FR-ORDER-002:** Order requires: shipping address, billing address, phone number, payment method
- **FR-ORDER-003:** Users can save multiple addresses for future use
- **FR-ORDER-004:** Order generates unique order ID/number
- **FR-ORDER-005:** Order captures: items, quantities, prices at time of order, total amount, tax, shipping cost
- **FR-ORDER-006:** Send order confirmation email to customer
- **FR-ORDER-007:** Support for order notes/special instructions from customer

#### 3.6.2 Order Status & Tracking
- **FR-ORDER-008:** Order statuses: `PENDING`, `CONFIRMED`, `PROCESSING`, `SHIPPED`, `DELIVERED`, `CANCELLED`, `REFUNDED`
- **FR-ORDER-009:** Users can view order history with status and filters (status, date range)
- **FR-ORDER-010:** Users can view detailed order information including all items
- **FR-ORDER-011:** Users can track order status in real-time
- **FR-ORDER-012:** Users can cancel pending/confirmed orders with optional reason
- **FR-ORDER-013:** Send email notifications on status changes (spec 055: once-only shipped email with courier and tracking details; the delivery email also carries them)
- **FR-ORDER-014:** Support pagination for order history

#### 3.6.3 Admin Order Management
- **FR-ORDER-015:** Admins can view all orders with filtering (status, date range, customer)
- **FR-ORDER-016:** Admins can update order status with optional notes
- **FR-ORDER-017:** Admins can cancel orders (with reason)
- **FR-ORDER-018:** Admins can process refunds
- **FR-ORDER-019:** Admins can add internal notes to orders
- **FR-ORDER-020:** Admins can search orders by order ID, customer name, email, phone

#### 3.6.4 Invoice Generation
- **FR-ORDER-021:** Generate PDF invoice for each order
- **FR-ORDER-022:** Invoice includes: order details, itemized list, prices, tax, total, business information, customer information
- **FR-ORDER-023:** Users can download invoice from order history
- **FR-ORDER-024:** Admins can regenerate invoices if needed
- **FR-ORDER-025:** Every order has a short customer-facing number in the form `IBD-QK418` (prefix `IBD-`, two upper-case letters, three digits). It is random, unique, never uses the letters I or O (mistaken for 1 and 0 when read aloud), and is what customers and staff see in emails, the website and the admin screens. The long unguessable `orderNumber` stays as the secret reference. (Spec 046.)
- **FR-ORDER-026:** Guests can track an order with their email plus the short number (any case, with or without `IBD-` or `#`); the long reference still works for orders placed before short numbers existed. A wrong number and a wrong email give the same generic answer.
- **FR-ORDER-027:** Guest order tracking is rate-limited per IP (5 per 15 minutes) and per target email (10 failed lookups per hour; successful lookups do not count)
- **FR-ORDER-028:** Customers can add gift wrap to a product line (one fee per line, whatever the quantity) with an optional printed message of up to 120 characters, when the Gift wrap feature is on and the product allows it. The fee comes from the shop settings, is applied by the server, and is shown separately from the goods. (Spec 047.)
- **FR-ORDER-029:** The gift-wrap fee is stored on its own (`giftWrapTotal`, per-line snapshot) and does not count towards promo discounts or the free-delivery threshold.
- **FR-ORDER-030:** A wrapped item is not returnable; the gift-wrap fee is refunded if the order is cancelled before the item is wrapped. Staff mark a line as wrapped in the admin order screen; the policy is shown before purchase, in the terms, shipping & returns and the FAQ.
- **FR-ORDER-031:** Order emails show the wrap, its fee and the message (escaped) so the packer sees what to print.

- **FR-FEATURE-001:** Optional features are controlled by on/off switches stored in the database and managed in Admin → Features; every feature is off until the owner switches it on. (Spec 047.)
- **FR-FEATURE-002:** Numeric settings of a feature (e.g. the gift-wrap fee) are editable in the same screen within allowed limits; changes apply within a minute.
- **FR-FEATURE-003:** The storefront reads the switches from a public settings endpoint and treats a missing answer as "off".
- **FR-ADMIN-020:** A MODERATOR role exists beside ADMIN. A moderator can see the dashboard, list and open orders, change order status (not refund), verify bank-transfer payments and mark gift wraps; they cannot manage products, categories, users, shipping, promo codes, features or refunds. Customers never reach the admin area. Enforced on the server for every route. (Spec 048.)
- **FR-ADMIN-021:** The last active admin cannot be demoted or deactivated.
- **FR-ADMIN-022:** The admin dashboard shows what needs attention now (receipts to verify, confirmed orders waiting, gift wraps to do, low/out-of-stock), today against yesterday, a 7/30-day sales trend, the latest orders, best sellers and low stock, using Karachi days; registered accounts and guest orders are shown separately.

---

### 3.7 Payment Management

#### 3.7.1 Payment Methods (Phase 1)
- **FR-PAY-001:** Support Cash on Delivery (COD)
- **FR-PAY-002:** Support Bank Transfer with manual verification
- **FR-PAY-003:** Users select payment method during checkout
- **FR-PAY-004:** For bank transfer, display bank account details after order placement
- **FR-PAY-005:** Users can upload payment proof for bank transfer orders
- **FR-PAY-006:** Admins verify bank transfer payments and update order status

#### 3.7.2 Payment Methods (Future - Phase 2)
- **FR-PAY-007:** Integration with online payment gateway (Stripe/Razorpay/PayPal)
- **FR-PAY-008:** Support credit/debit cards and digital wallets
- **FR-PAY-009:** Automatic payment verification and order confirmation

---

### 3.8 User Profile Management

- **FR-USER-001:** Users can view profile information (name, email, phone, role, registration date)
- **FR-USER-002:** Users can update profile information (name, phone)
- **FR-USER-003:** Users cannot change email directly (requires verification flow)
- **FR-USER-004:** Users can change password (requires current password)
- **FR-USER-005:** Users can manage saved addresses (add, edit, delete, set default)
- **FR-USER-006:** Users can view order history with pagination and filters
- **FR-USER-007:** Users can view and manage their product reviews
- **FR-USER-008:** Users can view their wishlist

---

### 3.9 Admin Dashboard

#### 3.9.1 Dashboard Overview
- **FR-DASH-001:** Display key metrics with configurable time periods (daily, weekly, monthly, yearly, custom date range)
- **FR-DASH-002:** Display order statistics by status (pending, confirmed, processing, shipped, delivered, cancelled)
- **FR-DASH-003:** Display revenue metrics (total revenue, currency)
- **FR-DASH-004:** Display customer metrics (total customers, new customers in period)
- **FR-DASH-005:** Display low stock alerts count
- **FR-DASH-006:** Display recent orders (last 10) with user and item details
- **FR-DASH-007:** Display top-selling products (top 10 by quantity sold)

#### 3.9.2 User Management
- **FR-DASH-008:** Admins can view all users with pagination
- **FR-DASH-009:** Admins can search users by name, email, phone (case-insensitive)
- **FR-DASH-010:** Admins can filter users by role (USER, ADMIN)
- **FR-DASH-011:** Admins can filter users by active status
- **FR-DASH-012:** Admins can sort users by any field (name, email, createdAt, etc.)
- **FR-DASH-013:** Admins can view user details including order count and review count
- **FR-DASH-014:** Admins can deactivate/activate user accounts
- **FR-DASH-015:** Admins can promote users to admin role
- **FR-DASH-016:** System prevents deactivating the last active admin (safety check)

#### 3.9.3 Reports & Analytics
- **FR-DASH-017:** Generate sales reports (daily, weekly, monthly, custom date range)
- **FR-DASH-018:** Sales reports include: total orders, total revenue, average order value, orders by status, orders by payment method
- **FR-DASH-019:** Generate inventory reports with stock status (in stock, low stock, out of stock)
- **FR-DASH-020:** Inventory reports include: total products, total stock value, low stock count, out of stock count
- **FR-DASH-021:** Generate customer reports with lifetime value analysis
- **FR-DASH-022:** Customer reports include: total customers, active customers, customers with orders, total revenue, individual customer spending
- **FR-DASH-023:** Export reports to CSV/PDF (future enhancement)

#### 3.9.4 Low Stock Management
- **FR-DASH-024:** Admins can view low stock products with pagination
- **FR-DASH-025:** Support custom threshold override for low stock queries
- **FR-DASH-026:** Display product details including category and primary image
- **FR-DASH-027:** Sort low stock products by quantity (lowest first)

---

### 3.10 System & Infrastructure

#### 3.10.1 RESTful API Design
- **FR-SYS-001:** All endpoints follow REST conventions
- **FR-SYS-002:** Consistent response format (success/error structure with standardized fields)
- **FR-SYS-003:** Proper HTTP status codes (200, 201, 400, 401, 403, 404, 409, 429, 500, etc.)
- **FR-SYS-004:** API versioning (e.g., `/api/v1/`)
- **FR-SYS-005:** Request validation and sanitization using Zod schemas
- **FR-SYS-006:** Rate limiting to prevent abuse
- **FR-SYS-007:** Support for query parameters: pagination (page, limit), sorting (sortBy, sortOrder), filtering

#### 3.10.2 Health Check & Monitoring
- **FR-SYS-008:** `/health` endpoint for system health check
- **FR-SYS-009:** Health check includes: API status, database connectivity, external service status
- **FR-SYS-010:** Logging for all API requests and errors
- **FR-SYS-011:** Error tracking and monitoring

#### 3.10.3 File Management
- **FR-SYS-012:** Support for image uploads (product images, payment proofs)
- **FR-SYS-013:** Image optimization and compression
- **FR-SYS-014:** Secure file storage (cloud storage or local with proper permissions)
- **FR-SYS-015:** File size limits and type validation
- **FR-SYS-016:** Support multiple image uploads per product (max 5)

### 3.11 Business Inquiries — Bulk Orders & School Lists

Offices, schools and businesses (section 2.2) need to ask for a quote for large orders. Most customers
in Pakistan prefer WhatsApp, so the website offers WhatsApp first and a short form as the quieter second
route. (Spec 045.)

- **FR-INQ-001:** Any visitor (guest or registered) can submit a bulk-order or school-list inquiry with their name, phone number, a description of what they need, and optionally email, approximate quantity and delivery area
- **FR-INQ-002:** The phone number is normalised to international digits so it can be used directly as a WhatsApp link
- **FR-INQ-003:** Each inquiry is stored, and the shop owner is emailed a notification; a failed email must not lose the inquiry or fail the customer's request
- **FR-INQ-004:** The endpoint is public but protected: CSRF token, per-IP rate limits (5 per hour, 20 per day), and a hidden honeypot field that silently discards bot submissions
- **FR-INQ-005:** Customer contact details are never written to application logs, and the submitter's IP address is stored only as a salted hash
- **FR-INQ-006:** No file attachments in this version — customers send school lists as photos or PDFs on WhatsApp
- **FR-INQ-007:** A category may carry an optional photo (Cloudinary URL) used by the homepage quick-category tiles

---

## 4. Technical Requirements

### 4.1 Technology Stack (Finalized - Latest Stable Versions)

**Core Technologies:**
- **Backend Framework:** Express.js ^5.2.1
- **Language:** TypeScript ^6.0.3
- **Runtime:** Node.js 22.x LTS (latest LTS)
- **Database:** Neon PostgreSQL (Serverless, PostgreSQL 17)
- **ORM:** Prisma ^7.8.0
- **Authentication:** Better-auth ^1.6.11 with JWT
- **Token Management:** JWT access tokens (15 min) + Refresh tokens (7 days)

**Supporting Libraries & Tools:**
- **Validation:** Zod ^4.4.3 (type-safe schema validation)
- **Security:**
  - Helmet.js ^8.1.0 (security headers)
  - express-rate-limit ^8.5.2 (rate limiting)
  - cors ^2.8.6 (CORS configuration)
- **File Upload:** Multer ^2.1.1
- **File Storage:** Cloudinary ^2.10.0 or AWS SDK v3 (@aws-sdk/client-s3 ^3.1051.0)
- **Email Service:**
  - **Provider Abstraction Layer** with support for multiple providers
  - **Nodemailer ^8.0.7** (SMTP - default, backward compatible)
  - **Brevo SDK (@getbrevo/brevo ^latest)** (recommended for production - 3x free tier)
  - Flexible provider switching via environment variable
  - Enhanced security: HMAC-signed tokens, rate limiting, token invalidation
- **PDF Generation:** PDFKit ^0.18.0 or Puppeteer ^25.0.4
- **Background Jobs:** Bull ^4.16.5 or BullMQ ^5.77.0 (Redis-based queue)
- **Logging:** Winston ^3.19.0 or Pino ^10.3.1
- **API Documentation:** Swagger/OpenAPI with swagger-ui-express ^5.0.1 + swagger-jsdoc ^6.2.8
- **Testing:** Jest ^30.4.2 + Supertest ^7.2.2 + ts-jest ^29.4.11
- **Code Quality:** ESLint ^10.4.0 + Prettier ^3.8.3
- **Process Management:** PM2 ^7.0.1 (production)
- **Development:** tsx ^4.22.3 (TypeScript execution), nodemon ^3.1.14 (optional)

**Better-auth Integration:**
Better-auth provides a comprehensive authentication solution with built-in support for:
- Email/password authentication
- Email verification
- Password reset flows
- Session management
- JWT token generation and validation
- Refresh token rotation
- Role-based access control
- Rate limiting on auth endpoints

**Neon PostgreSQL Benefits:**
- Serverless architecture with auto-scaling
- Instant database branching for development
- Built-in connection pooling
- Cost-effective pay-per-use model
- Excellent Prisma integration

### 4.2 Project Structure

```
iqbal-book-depot-backend/
├── src/
│   ├── config/
│   │   ├── database.ts           # Prisma client initialization
│   │   ├── auth.ts                # Better-auth configuration
│   │   ├── cloudinary.ts          # File storage configuration
│   │   ├── email.ts               # Email service configuration
│   │   ├── redis.ts               # Redis client for caching/queues
│   │   └── swagger.ts             # API documentation config
│   │
│   ├── controllers/
│   │   ├── auth.controller.ts     # Authentication endpoints
│   │   ├── user.controller.ts     # User profile management
│   │   ├── product.controller.ts  # Product CRUD operations
│   │   ├── cart.controller.ts     # Shopping cart operations
│   │   ├── order.controller.ts    # Order management
│   │   ├── review.controller.ts   # Product reviews
│   │   ├── category.controller.ts # Category management
│   │   └── admin.controller.ts    # Admin dashboard operations
│   │
│   ├── services/
│   │   ├── auth.service.ts        # Authentication business logic
│   │   ├── user.service.ts        # User operations
│   │   ├── product.service.ts     # Product business logic
│   │   ├── cart.service.ts        # Cart operations
│   │   ├── order.service.ts       # Order processing
│   │   ├── payment.service.ts     # Payment handling
│   │   ├── email.service.ts       # Email sending
│   │   ├── upload.service.ts      # File upload handling
│   │   ├── pdf.service.ts         # Invoice PDF generation
│   │   └── inventory.service.ts   # Stock management
│   │
│   ├── middleware/
│   │   ├── auth.middleware.ts     # JWT verification
│   │   ├── role.middleware.ts     # RBAC middleware
│   │   ├── validate.middleware.ts # Request validation
│   │   ├── error.middleware.ts    # Global error handler
│   │   ├── rateLimit.middleware.ts # Rate limiting
│   │   └── upload.middleware.ts   # File upload middleware
│   │
│   ├── routes/
│   │   ├── index.ts               # Main router
│   │   ├── auth.routes.ts         # Auth endpoints
│   │   ├── user.routes.ts         # User endpoints
│   │   ├── product.routes.ts      # Product endpoints
│   │   ├── cart.routes.ts         # Cart endpoints
│   │   ├── order.routes.ts        # Order endpoints
│   │   ├── category.routes.ts     # Category endpoints
│   │   ├── admin.routes.ts        # Admin endpoints
│   │   └── health.routes.ts       # Health check endpoints
│   │
│   ├── validators/
│   │   ├── auth.validator.ts      # Auth request schemas (Zod)
│   │   ├── user.validator.ts      # User request schemas
│   │   ├── product.validator.ts   # Product request schemas
│   │   ├── cart.validator.ts      # Cart request schemas
│   │   └── order.validator.ts     # Order request schemas
│   │
│   ├── types/
│   │   ├── express.d.ts           # Express type extensions
│   │   ├── auth.types.ts          # Auth-related types
│   │   ├── product.types.ts       # Product-related types
│   │   ├── order.types.ts         # Order-related types
│   │   └── common.types.ts        # Shared types
│   │
│   ├── utils/
│   │   ├── logger.ts              # Winston/Pino logger
│   │   ├── response.ts            # Standardized API responses
│   │   ├── errors.ts              # Custom error classes
│   │   ├── jwt.ts                 # JWT utilities
│   │   ├── pagination.ts          # Pagination helpers
│   │   └── constants.ts           # App constants
│   │
│   ├── jobs/
│   │   ├── email.job.ts           # Email queue processor
│   │   ├── invoice.job.ts         # Invoice generation queue
│   │   └── stock-alert.job.ts     # Low stock alert job
│   │
│   ├── app.ts                     # Express app setup
│   └── server.ts                  # Server entry point
│
├── prisma/
│   ├── schema.prisma              # Prisma schema definition
│   ├── migrations/                # Database migrations
│   └── seed.ts                    # Database seeding script
│
├── tests/
│   ├── unit/
│   │   ├── services/              # Service unit tests
│   │   └── utils/                 # Utility unit tests
│   ├── integration/
│   │   ├── auth.test.ts           # Auth integration tests
│   │   ├── product.test.ts        # Product integration tests
│   │   ├── cart.test.ts           # Cart integration tests
│   │   └── order.test.ts          # Order integration tests
│   └── setup.ts                   # Test setup and teardown
│
├── docs/
│   ├── API.md                     # API documentation
│   ├── SETUP.md                   # Setup instructions
│   └── DEPLOYMENT.md              # Deployment guide
│
├── scripts/
│   ├── seed-categories.ts         # Seed initial categories
│   └── create-admin.ts            # Create first admin user
│
├── .env.example                   # Environment variables template
├── .env                           # Environment variables (gitignored)
├── .gitignore                     # Git ignore rules
├── .eslintrc.json                 # ESLint configuration
├── .prettierrc                    # Prettier configuration
├── tsconfig.json                  # TypeScript configuration
├── jest.config.js                 # Jest testing configuration
├── package.json                   # Dependencies and scripts
├── pnpm-lock.yaml                 # Lock file (or yarn.lock/package-lock.json)
├── README.md                      # Project documentation
└── PRD.md                         # This document
```

### 4.3 Database Schema (High-Level)

**Core Tables:**
- `users` - User accounts and authentication
- `sessions` - Better-auth session management
- `verification_tokens` - Email verification tokens
- `password_reset_tokens` - Password reset tokens
- `categories` - Product categories
- `products` - Product catalog
- `product_variants` - Product variations
- `product_images` - Product image URLs
- `product_specifications` - Product specs (key-value)
- `inventory_logs` - Stock change history
- `reviews` - Product reviews and ratings
- `carts` - Shopping cart
- `cart_items` - Items in shopping cart
- `addresses` - User shipping/billing addresses
- `orders` - Order information
- `order_items` - Items in each order
- `payments` - Payment records
- `invoices` - Invoice generation records

### 4.4 Environment Variables

```env
# Application
NODE_ENV=development
PORT=5000
API_VERSION=v1

# Database (Neon PostgreSQL)
DATABASE_URL="postgresql://user:password@host.neon.tech/dbname?sslmode=require"
DIRECT_URL="postgresql://user:password@host.neon.tech/dbname?sslmode=require"

# Better-auth Configuration
BETTER_AUTH_SECRET=your-super-secret-key-min-32-chars
BETTER_AUTH_URL=http://localhost:5000
JWT_ACCESS_TOKEN_EXPIRY=15m
JWT_REFRESH_TOKEN_EXPIRY=7d

# Frontend URL (for CORS)
FRONTEND_URL=http://localhost:3000

# Email Service Configuration (Enhanced v2.0 - July 2026)
# Choose email provider: 'nodemailer' (SMTP) or 'brevo' (recommended)
EMAIL_SERVICE=nodemailer  # Default: nodemailer (backward compatible)
EMAIL_FROM=noreply@iqbalbookdepot.com
EMAIL_FROM_NAME=Iqbal Book Depot

# Nodemailer SMTP Configuration (if EMAIL_SERVICE=nodemailer)
# Supports Gmail, SendGrid, AWS SES, Mailgun, etc.
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_SECURE=false
EMAIL_USER=your-email@gmail.com
EMAIL_PASSWORD=your-app-password
# For Gmail: Use App Password (not your regular password)
# Generate at: https://myaccount.google.com/apppasswords

# Brevo Configuration (if EMAIL_SERVICE=brevo)
# Sign up at: https://app.brevo.com/
# Benefits: 300 emails/day free (3x SendGrid), better deliverability, SMS support
BREVO_API_KEY=your-brevo-api-key
BREVO_TEMPLATE_VERIFICATION=0      # Template ID or 0 for inline HTML
BREVO_TEMPLATE_PASSWORD_RESET=0    # Template ID or 0 for inline HTML
BREVO_TEMPLATE_WELCOME=0           # Template ID or 0 for inline HTML
BREVO_TEMPLATE_ORDER_CONFIRMATION=0 # Template ID or 0 for inline HTML
BREVO_WEBHOOK_SECRET=generate-random-secret-string-here

# File Storage (Cloudinary)
CLOUDINARY_CLOUD_NAME=your-cloud-name
CLOUDINARY_API_KEY=your-api-key
CLOUDINARY_API_SECRET=your-api-secret
# OR for AWS S3
AWS_S3_BUCKET=your-bucket-name
AWS_S3_REGION=us-east-1
AWS_S3_ACCESS_KEY=your-aws-access-key
AWS_S3_SECRET_KEY=your-aws-secret-key

# Redis (for caching and job queues)
REDIS_URL=redis://localhost:6379
REDIS_PASSWORD=your-redis-password

# Rate Limiting
RATE_LIMIT_WINDOW_MS=60000
RATE_LIMIT_MAX_REQUESTS=100
AUTH_RATE_LIMIT_MAX_REQUESTS=5

# Payment Configuration
BANK_ACCOUNT_NAME=Iqbal Book Depot
BANK_ACCOUNT_NUMBER=1234567890
BANK_NAME=Example Bank
BANK_BRANCH=Main Branch

# Business Information (for invoices)
BUSINESS_NAME=Iqbal Book Depot
BUSINESS_ADDRESS=123 Main Street, City, Country
BUSINESS_PHONE=+1234567890
BUSINESS_EMAIL=info@iqbalbookdepot.com
BUSINESS_TAX_ID=TAX123456

# Logging
LOG_LEVEL=info
LOG_FILE_PATH=./logs

# Monitoring (optional)
SENTRY_DSN=your-sentry-dsn
```

### 4.6 NPM Scripts (package.json)

```json
{
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "build": "tsc",
    "start": "node dist/server.js",
    "start:prod": "pm2 start dist/server.js --name ibd-backend",
    "prisma:generate": "prisma generate",
    "prisma:migrate": "prisma migrate dev",
    "prisma:migrate:prod": "prisma migrate deploy",
    "prisma:studio": "prisma studio",
    "prisma:seed": "tsx prisma/seed.ts",
    "db:push": "prisma db push",
    "db:reset": "prisma migrate reset",
    "test": "jest",
    "test:watch": "jest --watch",
    "test:coverage": "jest --coverage",
    "test:integration": "jest --testPathPattern=integration",
    "lint": "eslint src/**/*.ts",
    "lint:fix": "eslint src/**/*.ts --fix",
    "format": "prettier --write \"src/**/*.ts\"",
    "format:check": "prettier --check \"src/**/*.ts\"",
    "type-check": "tsc --noEmit",
    "create-admin": "tsx scripts/create-admin.ts",
    "seed-categories": "tsx scripts/seed-categories.ts"
  }
}
```

### 4.7 Security Requirements

- **SEC-001:** All passwords hashed using bcrypt via Better-auth (minimum 10 rounds)
- **SEC-002:** JWT tokens signed with secure secret key (minimum 256-bit)
- **SEC-003:** HTTPS only in production
- **SEC-004:** CORS configuration for frontend domain only
- **SEC-005:** SQL injection prevention via Prisma ORM (parameterized queries)
- **SEC-006:** XSS prevention via input sanitization and Zod validation
- **SEC-007:** CSRF protection for state-changing operations
- **SEC-008:** Rate limiting on authentication endpoints (5 requests/minute)
- **SEC-009:** Rate limiting on API endpoints (100 requests/minute per user)
- **SEC-010:** Secure headers via Helmet.js
- **SEC-011:** Environment variables for sensitive configuration
- **SEC-012:** Regular security audits and dependency updates
- **SEC-013:** Better-auth built-in protection against timing attacks
- **SEC-014:** Refresh token rotation to prevent token reuse attacks (deferred; spec 053 §9 — every storefront refresh
  path must first prove it can save the rotated cookie)
- **SEC-015:** Access tokens carry a token version checked against the user row; logout-everywhere, password
  change/reset, role change, deactivation and account deletion end existing logins immediately. Refresh, reset and
  verification tokens are stored as SHA-256 hashes, with a one-release fallback for plain rows (spec 053 §3).
- **SEC-016:** Failure-counted limits on login (per IP + email and per IP), password reset/verification, password
  change, token refresh and saved-checkout reads; a bearer header skips guest CSRF only when it verifies; JSON/form
  bodies are limited to 2 MB (spec 053 §4, §7).

### 4.8 Performance Requirements

- **PERF-001:** API response time < 200ms for 95% of requests
- **PERF-002:** Support 1000 concurrent users
- **PERF-003:** Database query optimization with proper indexing via Prisma
- **PERF-004:** Caching for frequently accessed data (products, categories) using Redis
- **PERF-005:** Image optimization (WebP format, lazy loading)
- **PERF-006:** Pagination for large datasets (max 50 items per page)
- **PERF-007:** Neon PostgreSQL connection pooling for optimal performance

### 4.9 Scalability Requirements

- **SCALE-001:** Stateless API design for horizontal scaling
- **SCALE-002:** Database connection pooling via Prisma and Neon
- **SCALE-003:** Separate read/write database replicas (future - Neon supports this)
- **SCALE-004:** CDN for static assets and images (Cloudinary/S3)
- **SCALE-005:** Background job processing for emails, PDF generation using Bull + Redis
- **SCALE-006:** Neon serverless architecture auto-scales with demand

### 4.10 Development Workflow

**Initial Setup:**
1. Clone repository
2. Install dependencies: `pnpm install`
3. Set up environment variables: Copy `.env.example` to `.env`
4. Set up Neon PostgreSQL database and add connection string
5. Run Prisma migrations: `pnpm prisma:migrate`
6. Generate Prisma client: `pnpm prisma:generate`
7. Seed database: `pnpm prisma:seed`
8. Create first admin user: `pnpm create-admin`
9. Start development server: `pnpm dev`

**Development Cycle:**
1. Create feature branch from `main`
2. Write code following TypeScript and ESLint standards
3. Write unit and integration tests
4. Run tests: `pnpm test`
5. Run linter: `pnpm lint:fix`
6. Format code: `pnpm format`
7. Type check: `pnpm type-check`
8. Commit changes with descriptive message
9. Push to remote and create pull request
10. Code review and merge to `main`

**Database Changes:**
1. Modify `prisma/schema.prisma`
2. Create migration: `pnpm prisma:migrate`
3. Review generated migration SQL
4. Test migration on development database
5. Commit schema and migration files

---

## 5. API Endpoints Structure

### 5.1 Authentication & Authorization
```
POST   /api/v1/auth/register              - User registration
POST   /api/v1/auth/verify-email          - Verify email with token
POST   /api/v1/auth/resend-verification   - Resend verification email
POST   /api/v1/auth/login                 - User login
POST   /api/v1/auth/logout                - Logout (invalidate refresh token)
POST   /api/v1/auth/logout-all            - Logout from all devices
POST   /api/v1/auth/refresh               - Refresh access token
POST   /api/v1/auth/forgot-password       - Request password reset
POST   /api/v1/auth/reset-password        - Reset password with token
POST   /api/v1/auth/change-password       - Change password (authenticated)
GET    /api/v1/auth/me                    - Get current user info
```

### 5.2 User Profile
```
GET    /api/v1/users/profile              - Get user profile
PUT    /api/v1/users/profile              - Update user profile (name, phone)
PUT    /api/v1/users/password             - Change password (requires current password)
GET    /api/v1/users/addresses            - Get user addresses
POST   /api/v1/users/addresses            - Add new address
PUT    /api/v1/users/addresses/:id        - Update address
DELETE /api/v1/users/addresses/:id        - Delete address
```

### 5.3 Products (Public)
```
GET    /api/v1/products                   - List products (with filters, search, pagination, sorting)
GET    /api/v1/products/featured          - Get featured products
GET    /api/v1/products/new-arrivals      - Get new arrival products
GET    /api/v1/products/:id               - Get product details by ID
GET    /api/v1/products/slug/:slug        - Get product details by slug (SEO-friendly)
GET    /api/v1/categories                 - List all categories
GET    /api/v1/categories/:id             - Get category by ID
GET    /api/v1/categories/slug/:slug      - Get category by slug (SEO-friendly)
GET    /api/v1/categories/:id/products    - Get products by category ID
GET    /api/v1/categories/slug/:slug/products - Get products by category slug
```

### 5.4 Reviews
```
GET    /api/v1/products/:id/reviews       - Get product reviews (with filters, pagination)
POST   /api/v1/reviews                    - Create product review (authenticated)
GET    /api/v1/reviews/my-reviews         - Get current user's reviews (authenticated)
GET    /api/v1/reviews/:id                - Get single review by ID
PUT    /api/v1/reviews/:id                - Update user's own review (authenticated)
DELETE /api/v1/reviews/:id                - Delete user's own review (authenticated)
```

### 5.5 Wishlist
```
GET    /api/v1/wishlist                   - Get user's wishlist (authenticated)
POST   /api/v1/wishlist/items             - Add product to wishlist (authenticated)
DELETE /api/v1/wishlist/items/:productId  - Remove product from wishlist (authenticated)
```

### 5.6 Admin - Products
```
POST   /api/v1/admin/products             - Create product
PUT    /api/v1/admin/products/:id         - Update product
DELETE /api/v1/admin/products/:id         - Delete product (soft delete)
POST   /api/v1/admin/products/:id/images  - Upload product images
PUT    /api/v1/admin/products/:id/stock   - Update stock quantity
POST   /api/v1/admin/products/bulk-stock  - Bulk update stock (CSV)
GET    /api/v1/admin/products/low-stock   - Get low stock products (with pagination, custom threshold)
```

### 5.7 Admin - Categories
```
POST   /api/v1/admin/categories           - Create category
PUT    /api/v1/admin/categories/:id       - Update category
DELETE /api/v1/admin/categories/:id       - Delete category
```

### 5.8 Shopping Cart
```
GET    /api/v1/cart                       - Get user cart (authenticated)
GET    /api/v1/cart/count                 - Get cart item count (lightweight, authenticated)
POST   /api/v1/cart/items                 - Add item to cart (authenticated)
PUT    /api/v1/cart/items/:id             - Update cart item quantity (authenticated)
DELETE /api/v1/cart/items/:id             - Remove item from cart (authenticated)
DELETE /api/v1/cart                       - Clear entire cart (authenticated)
```

### 5.9 Orders
```
POST   /api/v1/orders                     - Place order from cart (authenticated)
GET    /api/v1/orders                     - Get user orders (with filters, pagination, authenticated)
GET    /api/v1/orders/:id                 - Get order details (authenticated)
POST   /api/v1/orders/:id/cancel          - Cancel order (authenticated)
GET    /api/v1/orders/:id/invoice         - Download invoice PDF (authenticated)
POST   /api/v1/orders/:id/payment-proof   - Upload payment proof for bank transfer (authenticated)
```

### 5.10 Admin - Orders
```
POST   /api/v1/admin/orders               - Create a staff manual order (WhatsApp/phone; COD or bank transfer; required Idempotency-Key)
GET    /api/v1/admin/orders               - List all orders (with filters, pagination)
GET    /api/v1/admin/orders/:id           - Get order details
PUT    /api/v1/admin/orders/:id/status    - Update order status (with optional notes)
POST   /api/v1/admin/orders/:id/cancel    - Cancel order (with reason)
POST   /api/v1/admin/orders/:id/refund    - Process refund
PUT    /api/v1/admin/orders/:id/notes     - Add internal notes
```

### 5.11 Admin - Dashboard & Reports
```
GET    /api/v1/admin/dashboard/stats      - Get dashboard statistics (with period filters)
GET    /api/v1/admin/reports?type=sales   - Generate sales report (with period filters)
GET    /api/v1/admin/reports?type=inventory - Generate inventory report
GET    /api/v1/admin/reports?type=customers - Generate customer report (with period filters)
GET    /api/v1/admin/users                - List all users (with search, filters, pagination, sorting)
PUT    /api/v1/admin/users/:id/role       - Update user role
PUT    /api/v1/admin/users/:id/status     - Activate/deactivate user
PUT    /api/v1/admin/reviews/:id/approval - Approve/reject review (review moderation)
```

### 5.12 System
```
GET    /api/v1/health                     - Health check endpoint
GET    /api/v1/health/db                  - Database health check
```

### 5.13 Inquiries
```
POST   /api/v1/inquiries                  - Submit a bulk-order / school-list inquiry (public, CSRF + rate limited)
```

---

## 6. Non-Functional Requirements

### 6.1 Availability
- **NFR-001:** 99.5% uptime during business hours
- **NFR-002:** Scheduled maintenance windows communicated 48 hours in advance

### 6.2 Reliability
- **NFR-003:** Automated database backups (daily)
- **NFR-004:** Point-in-time recovery capability
- **NFR-005:** Transaction rollback on order placement failures

### 6.3 Maintainability
- **NFR-006:** Code documentation and inline comments
- **NFR-007:** API documentation (Swagger/OpenAPI)
- **NFR-008:** Unit test coverage > 70%
- **NFR-009:** Integration tests for critical flows
- **NFR-010:** Consistent code style (ESLint/Prettier or Black/Flake8)

### 6.4 Usability
- **NFR-011:** Clear, descriptive error messages
- **NFR-012:** Consistent API response format
- **NFR-013:** Comprehensive API documentation for frontend developers

---

## 7. Future Enhancements (Phase 3+)

### 7.1 Payment Integration
- Online payment gateway integration (Stripe, Razorpay, PayPal)
- Automatic payment verification
- Partial payments and installments

### 7.2 Advanced Features
- Product recommendations based on browsing/purchase history
- Coupon and discount code system
- Loyalty points program
- Multi-language support
- SMS notifications for order updates
- Live chat support integration
- Advanced analytics and business intelligence dashboard
- Helpful/unhelpful review voting system

### 7.3 Mobile App Support
- Mobile app-specific endpoints
- Push notification support
- Mobile-optimized image formats

### 7.4 Third-Party Integrations
- Shipping provider integration (tracking APIs)
- Accounting software integration
- CRM integration
- Marketing automation tools

---

## 8. Success Metrics

### 8.1 Technical Metrics
- API uptime: > 99.5%
- Average response time: < 200ms
- Error rate: < 0.1%
- Test coverage: > 70%

### 8.2 Business Metrics
- Order completion rate: > 80%
- Cart abandonment rate: < 30%
- Average order value
- Customer retention rate
- Product review rate: > 20% of purchases

### 8.3 User Metrics
- User registration conversion rate
- Active users (daily, weekly, monthly)
- Average session duration
- Pages per session

---

## 9. Risks & Mitigation

| Risk | Impact | Probability | Mitigation Strategy |
|------|--------|-------------|---------------------|
| Data breach / security vulnerability | High | Medium | Regular security audits, penetration testing, secure coding practices |
| Database failure | High | Low | Automated backups, database replication, disaster recovery plan |
| Payment fraud (COD abuse) | Medium | Medium | Order verification, customer history tracking, fraud detection rules |
| Inventory sync issues | Medium | Medium | Transaction management, inventory locking, audit logs |
| Third-party service downtime (email, storage) | Medium | Low | Fallback mechanisms, queue-based retry logic, multiple provider options |
| Scalability bottlenecks | Medium | Medium | Performance monitoring, load testing, horizontal scaling architecture |

---

## 10. Development Phases

### Phase 1: MVP (Minimum Viable Product)
**Duration:** 8-12 weeks
**Priority:** CRITICAL - Required for frontend integration

- User authentication and authorization (register, login, logout, email verification, password reset)
- Product catalog with search and filtering (including featured and new arrivals)
- Product slug support for SEO-friendly URLs
- Category management with slug support
- Shopping cart operations (add, update, remove, clear, count)
- Order placement (COD and Bank Transfer)
- Order management (view, cancel)
- Product reviews (create, read, update, delete)
- User profile management (view, update, change password)
- Address management (CRUD operations)
- Basic admin dashboard with statistics
- Admin user management
- Admin order management
- Email notifications
- Health check endpoint

### Phase 2: Enhanced Features
**Duration:** 4-6 weeks
**Priority:** HIGH - Improves user experience

- **Wishlist functionality** (add, view, remove items)
- Invoice generation (PDF download)
- Advanced admin analytics and reports (sales, inventory, customer)
- Low stock alerts with pagination
- Product variants support
- Bulk operations for admins (CSV import/export)
- Payment proof upload and verification
- Review moderation by admins
- My reviews page for users

### Phase 3: Optimization & Scaling
**Duration:** 4-6 weeks
**Priority:** MEDIUM - Performance improvements

- Performance optimization
- Redis caching implementation
- Advanced search and filtering
- Database query optimization
- Security hardening
- Load testing and optimization
- API response time improvements
- Image optimization and CDN integration

### Phase 4: Future Enhancements
**Duration:** Ongoing
**Priority:** LOW - Nice to have

- Online payment gateway integration (Stripe/Razorpay/PayPal)
- Advanced features (product recommendations, coupons, loyalty points)
- Review voting system (helpful/unhelpful)
- Mobile app support
- Third-party integrations (shipping, CRM, accounting)
- SMS notifications
- Multi-language support

---

## 11. Appendix

### 11.1 Glossary
- **SKU:** Stock Keeping Unit - unique identifier for each product/variant
- **JWT:** JSON Web Token - token-based authentication mechanism
- **RBAC:** Role-Based Access Control - authorization based on user roles
- **COD:** Cash on Delivery - payment method where customer pays upon delivery
- **ORM:** Object-Relational Mapping - database abstraction layer

### 11.2 References
- REST API Design Best Practices
- OWASP Top 10 Security Risks
- JWT Best Practices
- E-commerce Database Design Patterns

### 11.3 Document History
| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | May 21, 2026 | Initial Draft | Complete PRD for Iqbal Book Depot Backend |
| 2.0 | May 21, 2026 | Technology Stack Update | Finalized tech stack: Express.js, TypeScript, Neon PostgreSQL, Prisma, Better-auth. Added project structure, environment variables, NPM scripts, and development workflow |
| 2.1 | May 21, 2026 | Version Update | Updated all dependencies to latest stable versions: Express 5.2.1, TypeScript 6.0.3, Prisma 7.8.0, Better-auth 1.6.11, Zod 4.4.3, Jest 30.4.2, ESLint 10.4.0, and all supporting libraries |
| 3.0 | June 12, 2026 | Frontend Integration Update | **Major update based on frontend API requirements analysis.** Added missing APIs and features required by the Next.js frontend. Key additions: (1) **Wishlist Management** - Complete CRUD operations for user wishlists (FR-WISH-001 to FR-WISH-006); (2) **SEO-Friendly URLs** - Added slug support for products and categories (FR-PROD-007, FR-PROD-009, FR-PROD-012); (3) **Enhanced Product Discovery** - Dedicated endpoints for featured products and new arrivals (FR-PROD-019); (4) **Review Management** - Full CRUD for user reviews with filtering (FR-PROD-020 to FR-PROD-029); (5) **Cart Count Endpoint** - Lightweight endpoint for header badge (FR-CART-009); (6) **Order Cancellation** - User-initiated order cancellation (FR-ORDER-012); (7) **Enhanced Admin Features** - Comprehensive dashboard with configurable periods, advanced user management with search/filter/sort, detailed reports (FR-DASH-001 to FR-DASH-027); (8) **Review Moderation** - Admin approval/rejection of reviews; (9) **API Endpoints** - Added 15+ new endpoints including wishlist operations, slug-based lookups, review CRUD, cart count, order cancellation, and admin review moderation; (10) **Development Phases** - Moved wishlist from future to Phase 2 (HIGH priority), reorganized priorities based on frontend integration needs. This update ensures complete alignment between backend capabilities and frontend requirements documented in the required_apis directory. |
| 3.1 | July 14, 2026 | Email System Upgrade | **Email system enhancement with security fixes and provider flexibility.** Implemented in two phases: **Phase 1 (Security Fixes)** - (1) Enhanced token generation with HMAC-SHA256 signatures for tamper-proof verification and password reset tokens; (2) Token signature verification using timing-safe comparison to prevent timing attacks; (3) Rate limiting on email endpoints (3 verification emails/hour, 5 password resets/day) to prevent email bombing and abuse; (4) Token invalidation after successful use to prevent replay attacks; (5) Email preview text for better inbox experience across email clients. **Phase 2 (Brevo Migration)** - (1) Integrated Brevo SDK (@getbrevo/brevo) as recommended email provider with 300 emails/day free tier (3x better than SendGrid); (2) Implemented provider abstraction layer allowing seamless switching between Nodemailer (SMTP) and Brevo via EMAIL_SERVICE environment variable; (3) **100% backward compatible** - existing deployments continue working without any configuration changes (defaults to Nodemailer); (4) Template support for Brevo dashboard templates with fallback to inline HTML; (5) Enhanced error handling and timeout protection. **Documentation** - Created comprehensive documentation in specs/email-upgrade/ including technical specification, implementation plan, and deployment guide. **Benefits** - Improved security against token tampering and email abuse, better deliverability rates, lower costs with larger free tier, future-ready for SMS/WhatsApp integration, zero-downtime migration path with instant rollback capability. All security enhancements apply to both email providers. Updated Supporting Libraries section and Environment Variables with new email configuration options. |
| 3.2 | December 3, 2026 | Code quality | Backend lint cleanup (spec 058): 0 ESLint warnings and a limit of 0 in CI; unused Cloudinary AI placeholders removed. No API change. |

---

## 12. Frontend Integration Summary

### 12.1 Missing APIs Identified and Added

Based on comprehensive analysis of frontend documentation in `/required_apis/` directory, the following critical APIs were identified as missing and have been added to this PRD:

#### Critical for Frontend (Phase 1 - MVP)
1. **Wishlist System** - Complete API missing, now documented in Section 3.4
2. **Product/Category Slugs** - SEO-friendly URLs missing, now added
3. **Featured/New Arrivals Endpoints** - Dedicated endpoints missing, now added
4. **Review CRUD Operations** - Full CRUD for user reviews missing, now added
5. **Cart Count Endpoint** - Lightweight count endpoint missing, now added
6. **Order Cancellation by Users** - User cancellation missing, now added
7. **Resend Email Verification** - Endpoint missing, now added

#### High Priority (Phase 2)
1. **Admin Review Moderation** - Review approval/rejection missing, now added
2. **Enhanced Dashboard Stats** - Configurable periods and detailed metrics missing, now added
3. **Advanced User Management** - Search, filter, sort capabilities missing, now added
4. **Comprehensive Reports** - Sales, inventory, customer reports missing, now added

### 12.2 Frontend Documentation Reviewed

The following frontend documentation files were analyzed:
1. `FRONTEND_API_INTEGRATION_ROADMAP.md` - Comprehensive feature tracking and integration status
2. `API_INTEGRATION_GUIDE.md` - Complete API implementation guide
3. `front-end-api-guide-for-backend.md` - Backend API documentation for frontend developers
4. `AUTH_SYNC_IMPLEMENTATION.md` - Authentication synchronization patterns
5. `QUICK_API_REFERENCE.md` - Quick reference for common API patterns

### 12.3 Key Findings

**Frontend Completion Status (from roadmap):**
- Authentication: ✅ 100% Complete
- Product Catalog: ❌ 0% - Using mock data (requires backend APIs from this PRD)
- Shopping Cart: ❌ 0% - Local storage only (requires backend sync)
- Orders: ❌ 0% - Using mock data (requires backend integration)
- User Profile: ❌ 0% - Hardcoded profile (requires backend APIs)
- Wishlist: ❌ 0% - Local storage only (requires NEW backend endpoints)
- Reviews: ❌ 0% - Embedded in mock data (requires backend APIs)
- Admin Dashboard: ❌ 0% - No UI yet (requires backend APIs)

**Impact:** This PRD update addresses 100% of the missing backend requirements identified by the frontend team, enabling full integration of all frontend features.

---

## 13. Approval & Sign-off

**Product Owner:** _________________________
**Technical Lead:** _________________________
**Date:** _________________________

---

**End of Document**
