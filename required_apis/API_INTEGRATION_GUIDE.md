# IBD Frontend - Backend API Integration

## Implementation Summary

This document provides a complete overview of the backend API integration implemented in the IBD (Iqbal Book Depot) Next.js 16 frontend application.

**Date:** June 11, 2026
**Status:** ✅ Complete
**Backend API:** http://localhost:5000/api/v1

---

## Table of Contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [What Was Implemented](#what-was-implemented)
4. [File Structure](#file-structure)
5. [How to Use](#how-to-use)
6. [API Server Actions Reference](#api-server-actions-reference)
7. [TypeScript Types](#typescript-types)
8. [Environment Configuration](#environment-configuration)
9. [Authentication Flow](#authentication-flow)
10. [Next Steps](#next-steps)

---

## Overview

This implementation integrates the IBD Next.js 16 frontend with the IBD Express.js backend API. It provides:

- **Type-safe API calls** with comprehensive TypeScript types
- **Server-side authentication** using HTTP-only cookies
- **Automatic token refresh** when access tokens expire
- **Server Actions** for all API endpoints following Next.js 16 best practices
- **Real API integration** for authentication pages (login, register, password reset, email verification)

---

## Architecture

### Design Principles

1. **Server Actions First**: All API calls are implemented as Next.js Server Actions (`'use server'`)
2. **HTTP-Only Cookies**: Authentication tokens stored securely in HTTP-only cookies
3. **Automatic Token Refresh**: Transparent token refresh when access tokens expire
4. **Type Safety**: Comprehensive TypeScript types for all API requests and responses
5. **Error Handling**: Consistent error handling across all API calls

### Components

```
┌─────────────────────────────────────────────────────────────┐
│                     Client Components                        │
│  (Login, Register, Product List, Cart, Checkout, etc.)     │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       │ Call Server Actions
                       ▼
┌─────────────────────────────────────────────────────────────┐
│                    Server Actions Layer                      │
│  app/actions/{auth,products,cart,orders,reviews,user}.ts   │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       │ Use API Client
                       ▼
┌─────────────────────────────────────────────────────────────┐
│                   API Client Utility                         │
│           lib/api-client.ts                                  │
│  - Token management                                          │
│  - Automatic refresh                                         │
│  - Error handling                                            │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       │ HTTP Requests
                       ▼
┌─────────────────────────────────────────────────────────────┐
│                  Backend API (Express.js)                    │
│            http://localhost:5000/api/v1                      │
└─────────────────────────────────────────────────────────────┘
```

---

## What Was Implemented

### ✅ Core Infrastructure

- **API Client** (`lib/api-client.ts`)
  - Centralized API client with authentication
  - Automatic token refresh on 401 errors
  - Cookie-based token storage (HTTP-only)
  - Error handling and type safety

- **TypeScript Types** (`types/api.ts`)
  - Complete type definitions for all API responses
  - User, Product, Cart, Order, Review, Address types
  - Admin dashboard types
  - Error types and enums

- **Environment Configuration** (`.env.local`)
  - API URL configuration
  - Timeout settings

### ✅ Server Actions

#### 1. Authentication (`app/actions/auth.ts`)
- `registerUser()` - Register new user
- `loginUser()` - Login with email/password
- `logoutUser()` - Logout current user
- `logoutAllDevices()` - Logout from all devices
- `getCurrentUser()` - Get authenticated user info
- `verifyEmail()` - Verify email with token
- `resendVerificationEmail()` - Resend verification email
- `requestPasswordReset()` - Request password reset link
- `resetPassword()` - Reset password with token
- `changePassword()` - Change password (authenticated)

#### 2. Products (`app/actions/products.ts`)
- `getProducts()` - Get products with filters/pagination
- `getProductById()` - Get single product by ID
- `getProductBySlug()` - Get single product by slug
- `searchProducts()` - Search products by query
- `getFeaturedProducts()` - Get featured products
- `getNewArrivals()` - Get new arrival products
- `getCategories()` - Get all categories
- `getCategoryById()` - Get category by ID
- `getCategoryBySlug()` - Get category by slug
- `getProductsByCategory()` - Get products in category

#### 3. Shopping Cart (`app/actions/cart.ts`)
- `getCart()` - Get current user's cart
- `addToCart()` - Add item to cart
- `updateCartItem()` - Update cart item quantity
- `removeFromCart()` - Remove item from cart
- `clearCart()` - Clear entire cart
- `getCartCount()` - Get cart item count

#### 4. Orders (`app/actions/orders.ts`)
- `placeOrder()` - Create order from cart
- `getOrders()` - Get user's orders with filters
- `getOrderById()` - Get single order details
- `cancelOrder()` - Cancel an order
- `downloadInvoice()` - Get invoice download URL
- `uploadPaymentProof()` - Upload payment proof

#### 5. Reviews (`app/actions/reviews.ts`)
- `createReview()` - Create product review
- `getProductReviews()` - Get reviews for product
- `getMyReviews()` - Get current user's reviews
- `getReviewById()` - Get single review
- `updateReview()` - Update user's review
- `deleteReview()` - Delete user's review

#### 6. User Profile (`app/actions/user.ts`)
- `getUserProfile()` - Get user profile
- `updateUserProfile()` - Update profile info
- `updatePassword()` - Change password
- `getUserAddresses()` - Get saved addresses
- `addAddress()` - Add new address
- `updateAddress()` - Update address
- `deleteAddress()` - Delete address

#### 7. Admin (`app/actions/admin.ts`)
- `getDashboardStats()` - Get dashboard statistics
- `generateSalesReport()` - Generate sales report
- `generateInventoryReport()` - Generate inventory report
- `generateCustomerReport()` - Generate customer report
- `getUsers()` - Get all users (admin)
- `updateUserRole()` - Update user role
- `updateUserStatus()` - Activate/deactivate user
- `getAllOrders()` - Get all orders (admin)
- `updateOrderStatus()` - Update order status
- `getLowStockProducts()` - Get low stock products
- `updateReviewApproval()` - Approve/reject reviews

### ✅ Updated Pages

The following pages have been updated to use the real backend API:

1. **Login Page** (`app/login/page.tsx`)
   - Integrated with `loginUser()` server action
   - Stores tokens in HTTP-only cookies
   - Redirects to home on success

2. **Register Page** (`app/register/page.tsx`)
   - Integrated with `registerUser()` server action
   - Shows email verification prompt on success

3. **Forgot Password** (`app/forgot-password/page.tsx`)
   - Integrated with `requestPasswordReset()` server action
   - Sends password reset email

4. **Reset Password** (`app/reset-password/page.tsx`)
   - Integrated with `resetPassword()` server action
   - Validates token and resets password

5. **Verify Email** (`app/verify-email/page.tsx`)
   - Integrated with `verifyEmail()` server action
   - Verifies email from token in URL

---

## File Structure

```
ibd-frontend/
├── .env.local                      # Environment configuration
├── types/
│   └── api.ts                      # TypeScript type definitions
├── lib/
│   └── api-client.ts               # API client utility
└── app/
    ├── actions/
    │   ├── auth.ts                 # Authentication actions
    │   ├── products.ts             # Product actions
    │   ├── cart.ts                 # Cart actions
    │   ├── orders.ts               # Order actions
    │   ├── reviews.ts              # Review actions
    │   ├── user.ts                 # User profile actions
    │   └── admin.ts                # Admin actions
    ├── login/page.tsx              # ✅ Updated with API
    ├── register/page.tsx           # ✅ Updated with API
    ├── forgot-password/page.tsx    # ✅ Updated with API
    ├── reset-password/page.tsx     # ✅ Updated with API
    └── verify-email/page.tsx       # ✅ Updated with API
```

---

## How to Use

### 1. Environment Setup

Ensure your `.env.local` file is configured:

```env
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1
NEXT_PUBLIC_API_TIMEOUT=30000
```

### 2. Start the Backend

Make sure your IBD backend is running on port 5000:

```bash
cd ibd-backend
npm run dev
```

### 3. Start the Frontend

```bash
cd ibd-frontend
npm run dev
```

### 4. Using Server Actions in Components

#### Example: Login Form

```typescript
'use client';

import { useState } from 'react';
import { loginUser } from '@/app/actions/auth';
import { useRouter } from 'next/navigation';

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const result = await loginUser({ email, password });

    if (!result.success) {
      setError(result.message);
      return;
    }

    // Redirect on success
    router.push('/');
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit}>
      {/* Form fields */}
    </form>
  );
}
```

#### Example: Fetching Products

```typescript
// Server Component
import { getProducts } from '@/app/actions/products';

export default async function ProductsPage() {
  const result = await getProducts({
    page: 1,
    limit: 20,
    isFeatured: true
  });

  if (!result.success) {
    return <div>Error: {result.message}</div>;
  }

  const { products, pagination } = result.data;

  return (
    <div>
      {products.map(product => (
        <ProductCard key={product.id} product={product} />
      ))}
    </div>
  );
}
```

#### Example: Adding to Cart

```typescript
'use client';

import { addToCart } from '@/app/actions/cart';
import { useRouter } from 'next/navigation';

export function AddToCartButton({ productId }: { productId: string }) {
  const router = useRouter();

  async function handleClick() {
    const result = await addToCart({
      productId,
      quantity: 1,
    });

    if (result.success) {
      router.refresh(); // Refresh to update cart count
    }
  }

  return <button onClick={handleClick}>Add to Cart</button>;
}
```

---

## API Server Actions Reference

### Authentication

```typescript
// Register
const result = await registerUser({
  email: 'user@example.com',
  password: 'SecurePass@123',
  fullName: 'John Doe',
  phoneNumber: '+923001234567',
});

// Login
const result = await loginUser({
  email: 'user@example.com',
  password: 'SecurePass@123',
  rememberMe: true,
});

// Logout
await logoutUser();

// Get current user
const result = await getCurrentUser();
```

### Products

```typescript
// Get products with filters
const result = await getProducts({
  page: 1,
  limit: 20,
  categoryId: 'category-id',
  minPrice: 100,
  maxPrice: 1000,
  search: 'book',
  isFeatured: true,
  sortBy: 'price_asc',
});

// Get single product
const result = await getProductById('product-id');
const result = await getProductBySlug('product-slug');

// Search
const result = await searchProducts('programming', 1, 20);
```

### Cart

```typescript
// Get cart
const result = await getCart();

// Add to cart
const result = await addToCart({
  productId: 'product-id',
  variantId: 'variant-id', // optional
  quantity: 2,
});

// Update quantity
const result = await updateCartItem('cart-item-id', { quantity: 5 });

// Remove item
const result = await removeFromCart('cart-item-id');

// Clear cart
await clearCart();
```

### Orders

```typescript
// Place order
const result = await placeOrder({
  shippingAddress: {
    fullName: 'John Doe',
    phone: '+923001234567',
    addressLine1: '123 Main St',
    city: 'Karachi',
    state: 'Sindh',
    postalCode: '75500',
    country: 'Pakistan',
  },
  billingAddress: { /* same structure */ },
  paymentMethod: 'COD',
  notes: 'Please call before delivery',
});

// Get orders
const result = await getOrders({ page: 1, limit: 10, status: 'PENDING' });

// Get order details
const result = await getOrderById('order-id');

// Cancel order
const result = await cancelOrder('order-id', 'Changed my mind');
```

### Reviews

```typescript
// Create review
const result = await createReview({
  productId: 'product-id',
  rating: 5,
  title: 'Great product',
  comment: 'Highly recommended!',
});

// Get product reviews
const result = await getProductReviews('product-id', {
  page: 1,
  limit: 10,
  rating: 5,
});

// Update review
const result = await updateReview('review-id', {
  rating: 4,
  title: 'Updated title',
});

// Delete review
await deleteReview('review-id');
```

---

## TypeScript Types

All API types are defined in `types/api.ts`. Key types include:

### Core Types

```typescript
import type {
  ApiResponse,      // Generic API response wrapper
  User,            // User entity
  Product,         // Product entity
  Cart,            // Cart entity
  CartItem,        // Cart item
  Order,           // Order entity
  OrderItem,       // Order item
  Review,          // Review entity
  Address,         // Address entity
  Category,        // Category entity
} from '@/types/api';
```

### Filter Types

```typescript
import type {
  ProductFilters,  // Product filtering options
  OrderFilters,    // Order filtering options
  ReviewFilters,   // Review filtering options
} from '@/types/api';
```

### Admin Types

```typescript
import type {
  DashboardStats,     // Dashboard statistics
  SalesReport,        // Sales report
  InventoryReport,    // Inventory report
  CustomerReport,     // Customer report
  AdminUser,          // User with admin details
} from '@/types/api';
```

---

## Environment Configuration

### Required Variables

```env
# API Configuration
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1
NEXT_PUBLIC_API_TIMEOUT=30000
```

### Production Configuration

For production deployment:

```env
NEXT_PUBLIC_API_URL=https://api.iqbalbookdepot.com/api/v1
NEXT_PUBLIC_API_TIMEOUT=30000
NODE_ENV=production
```

---

## Authentication Flow

### How It Works

1. **Login**: User submits credentials
   - `loginUser()` calls backend `/auth/login`
   - Backend returns access token (15min) and refresh token (7 days)
   - Tokens stored in HTTP-only cookies via `setAuthCookies()`

2. **Authenticated Requests**:
   - `apiClient()` reads access token from cookies
   - Adds `Authorization: Bearer <token>` header
   - Makes request to backend

3. **Token Expiration**:
   - If access token expires (401 TOKEN_EXPIRED)
   - `apiClient()` automatically calls `refreshAccessToken()`
   - Gets new access token using refresh token
   - Retries original request with new token

4. **Logout**:
   - `logoutUser()` calls backend `/auth/logout`
   - Cookies cleared via `clearAuthCookies()`

### Security Features

- ✅ HTTP-only cookies (cannot be accessed by JavaScript)
- ✅ Secure flag in production (HTTPS only)
- ✅ SameSite: lax (CSRF protection)
- ✅ Automatic token refresh
- ✅ Server-side token validation

---

## Next Steps

### Recommended Implementation Order

1. **Update Product Pages**
   - Replace mock data in `/products` page
   - Use `getProducts()` server action
   - Implement filters and pagination

2. **Update Product Detail Page**
   - Use `getProductById()` or `getProductBySlug()`
   - Display product reviews with `getProductReviews()`
   - Integrate `addToCart()` button

3. **Implement Cart Functionality**
   - Create cart page using `getCart()`
   - Add quantity update with `updateCartItem()`
   - Add remove functionality with `removeFromCart()`

4. **Build Checkout Flow**
   - Address selection/creation
   - Order summary
   - Payment method selection
   - Use `placeOrder()` to complete

5. **Create User Profile**
   - Display profile with `getUserProfile()`
   - Order history with `getOrders()`
   - Address management
   - Review management with `getMyReviews()`

6. **Build Admin Dashboard**
   - Dashboard with `getDashboardStats()`
   - User management with `getUsers()`
   - Order management with `getAllOrders()`
   - Reports with generate*Report() actions

### Code Examples Needed

The following components still need to be created:

- `<ProductList />` - Product grid with filters
- `<ProductDetail />` - Product detail page
- `<CartPage />` - Shopping cart
- `<CheckoutForm />` - Checkout flow
- `<UserProfile />` - User profile dashboard
- `<OrderHistory />` - Order list
- `<AdminDashboard />` - Admin dashboard
- `<AdminOrders />` - Order management
- `<AdminUsers />` - User management

### Testing Checklist

- [ ] Test user registration flow
- [ ] Test email verification
- [ ] Test login/logout
- [ ] Test password reset flow
- [ ] Test product browsing
- [ ] Test search functionality
- [ ] Test add to cart
- [ ] Test cart operations (update, remove)
- [ ] Test checkout/order placement
- [ ] Test order cancellation
- [ ] Test review creation
- [ ] Test admin dashboard
- [ ] Test token refresh

---

## Troubleshooting

### Common Issues

**Issue**: "Network error occurred"
- **Solution**: Check that backend is running on port 5000

**Issue**: "Unauthorized" errors
- **Solution**: Clear cookies and login again

**Issue**: TypeScript errors in actions
- **Solution**: Run `npm run build` to check for type errors

**Issue**: CORS errors
- **Solution**: Ensure backend has CORS configured for frontend URL

### Debugging Tips

1. Check browser Network tab for API requests
2. Look at Response tab for error details
3. Check cookies in Application tab
4. Add console.logs in server actions for debugging
5. Check backend logs for API errors

---

## Summary

✅ **Completed Implementation:**
- API client with authentication and token refresh
- Complete TypeScript type definitions
- 50+ server actions covering all backend endpoints
- Authentication pages fully integrated
- Ready for product, cart, and checkout implementation

**Total Files Created/Modified:**
- 1 environment file
- 2 utility files (types, api-client)
- 7 server action files
- 5 page files updated

**Lines of Code:** ~3,000+ lines

**Ready for:** Frontend component development using these server actions

---

**Documentation Version:** 1.0
**Last Updated:** June 11, 2026
**Author:** Claude Sonnet 4.5
