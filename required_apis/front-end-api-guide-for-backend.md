# Frontend API Integration Guide
## Iqbal Book Depot - Backend API Documentation for Next.js Developers

---

## Table of Contents
1. [Getting Started](#getting-started)
2. [Authentication Flow](#authentication-flow)
3. [API Response Format](#api-response-format)
4. [Error Handling](#error-handling)
5. [API Endpoints Reference](#api-endpoints-reference)
6. [Product Image Upload with Cloudinary](#product-image-upload-with-cloudinary)
7. [TypeScript Types](#typescript-types)
8. [Code Examples](#code-examples)
9. [Best Practices](#best-practices)

---

## Product Image Upload with Cloudinary

### Overview

The backend provides a robust product image upload feature with Cloudinary integration and an AI enhancement framework. Admins can upload up to 5 images per product with automatic optimization and optional AI-powered features.

### Endpoints

#### Upload Product Images
**Endpoint:** `POST /api/v1/admin/products/:id/images`

**Authentication:** Required (Admin role only)

**Content-Type:** `multipart/form-data`

**Request:**
- Path Parameter: `:id` - Product ID
- Form Data: `images` - Image files (max 5 files)

**File Constraints:**
- Maximum 5 images per product
- Supported formats: JPEG, PNG, WebP
- Maximum file size: 5MB per image
- Automatic optimization: max 1200x1200px, quality auto

**Response (MVP Mode):**
```json
{
  "success": true,
  "message": "Product images uploaded successfully",
  "data": [
    {
      "id": "img_clx123",
      "productId": "prod_clx456",
      "url": "https://res.cloudinary.com/your-cloud/image/upload/v1234567890/ibd/products/abc123.jpg",
      "altText": "Product image",
      "displayOrder": 0,
      "createdAt": "2026-06-19T10:00:00Z"
    }
  ]
}
```

**Response (AI-Enhanced Mode - When Enabled):**
```json
{
  "success": true,
  "message": "Product images uploaded successfully",
  "data": [
    {
      "id": "img_clx123",
      "productId": "prod_clx456",
      "url": "https://res.cloudinary.com/your-cloud/image/upload/v1234567890/ibd/products/abc123.jpg",
      "altText": "Red spiral notebook with elastic band closure",
      "displayOrder": 0,
      "createdAt": "2026-06-19T10:00:00Z",
      "aiAnalysis": {
        "caption": "Red spiral notebook with elastic band closure",
        "qualityScore": 92,
        "moderationPassed": true,
        "moderationFlags": [],
        "tags": ["notebook", "stationery", "red", "spiral", "office"]
      }
    }
  ]
}
```

#### Delete Product Image
**Endpoint:** `DELETE /api/v1/admin/products/:productId/images/:id`

**Authentication:** Required (Admin role only)

**Response:**
```json
{
  "success": true,
  "message": "Image deleted successfully"
}
```

### AI Enhancement Features (Optional)

The system includes an AI framework that can be enabled for:

1. **Automatic Alt Text Generation** - AI-generated descriptive captions for accessibility
2. **Image Quality Assessment** - Quality scoring (0-100) to flag low-quality images
3. **Content Moderation** - Automatic inappropriate content detection
4. **Smart Tagging** - Google Vision API integration for auto-tagging products

**Note:** AI features are disabled by default (MVP mode). The system works perfectly without them.

### Frontend Implementation Example

```typescript
// app/actions/admin/products.ts
'use server'

import { cookies } from 'next/headers';

export async function uploadProductImages(productId: string, images: File[]) {
  const cookieStore = cookies();
  const accessToken = cookieStore.get('accessToken')?.value;

  const formData = new FormData();
  images.forEach((image) => {
    formData.append('images', image);
  });

  const response = await fetch(
    `${process.env.NEXT_PUBLIC_API_URL}/admin/products/${productId}/images`,
    {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
      body: formData,
    }
  );

  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.message || 'Failed to upload images');
  }

  return await response.json();
}
```

### Error Responses

**400 Bad Request - Invalid File:**
```json
{
  "success": false,
  "message": "Invalid file type. Only JPEG, PNG, and WebP are allowed",
  "error": {
    "code": "VALIDATION_ERROR"
  }
}
```

**400 Bad Request - Too Many Files:**
```json
{
  "success": false,
  "message": "Maximum 5 images allowed per product",
  "error": {
    "code": "VALIDATION_ERROR"
  }
}
```

**400 Bad Request - File Too Large:**
```json
{
  "success": false,
  "message": "File size exceeds 5MB limit",
  "error": {
    "code": "VALIDATION_ERROR"
  }
}
```

**404 Not Found:**
```json
{
  "success": false,
  "message": "Product not found",
  "error": {
    "code": "NOT_FOUND"
  }
}
```

---

## TypeScript Types

---

## Getting Started

### Base URL
```
Development: http://localhost:5000/api/v1
Production: https://api.iqbalbookdepot.com/api/v1
```

### Required Headers
```typescript
{
  'Content-Type': 'application/json',
  'Authorization': 'Bearer <access_token>' // For authenticated requests
}
```

### Setting Up Environment Variables
Create a `.env.local` file in your Next.js project:

```env
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1
NEXT_PUBLIC_API_TIMEOUT=30000
```

---

## Authentication Flow

### 1. User Registration
**Endpoint:** `POST /auth/register`

**Request Body:**
```typescript
{
  email: string;
  password: string;
  fullName: string;
  phone: string;
}
```

**Response:**
```typescript
{
  success: true;
  message: "Registration successful. Please check your email to verify your account.";
  data: {
    userId: string;
    email: string;
  }
}
```

**Next.js Example:**
```typescript
// app/actions/auth.ts
'use server'

export async function registerUser(formData: FormData) {
  const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: formData.get('email'),
      password: formData.get('password'),
      fullName: formData.get('fullName'),
      phone: formData.get('phone'),
    }),
  });

  return await response.json();
}
```

### 2. Email Verification
**Endpoint:** `POST /auth/verify-email`

**Request Body:**
```typescript
{
  token: string; // Token from email link
}
```

### 3. User Login
**Endpoint:** `POST /auth/login`

**Request Body:**
```typescript
{
  email: string;
  password: string;
  rememberMe?: boolean;
}
```

**Response:**
```typescript
{
  success: true;
  message: "Login successful";
  data: {
    user: {
      id: string;
      email: string;
      fullName: string;
      role: "USER" | "ADMIN";
    };
    accessToken: string;
    refreshToken: string;
    expiresIn: number; // seconds
  }
}
```

**Next.js Example with Cookies:**
```typescript
// app/actions/auth.ts
'use server'
import { cookies } from 'next/headers';

export async function loginUser(email: string, password: string) {
  const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  const data = await response.json();

  if (data.success) {
    // Store tokens in HTTP-only cookies
    cookies().set('accessToken', data.data.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 15 * 60, // 15 minutes
    });

    cookies().set('refreshToken', data.data.refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60, // 7 days
    });
  }

  return data;
}
```

### 4. Token Refresh
**Endpoint:** `POST /auth/refresh`

**Request Body:**
```typescript
{
  refreshToken: string;
}
```

**Response:**
```typescript
{
  success: true;
  data: {
    accessToken: string;
    expiresIn: number;
  }
}
```

### 5. Logout
**Endpoint:** `POST /auth/logout`

**Headers:** Requires `Authorization: Bearer <access_token>`

**Request Body:**
```typescript
{
  refreshToken: string;
}
```

### 6. Password Reset Flow

**Step 1: Request Reset**
**Endpoint:** `POST /auth/forgot-password`

**Request Body:**
```typescript
{
  email: string;
}
```

**Step 2: Reset Password**
**Endpoint:** `POST /auth/reset-password`

**Request Body:**
```typescript
{
  token: string; // From email link
  newPassword: string;
}
```

---

## API Response Format

### Success Response
```typescript
{
  success: true;
  message: string;
  data: any; // Response data
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
  }
}
```

### Error Response
```typescript
{
  success: false;
  message: string;
  error: {
    code: string;
    details?: any;
  }
}
```

---

## Error Handling

### HTTP Status Codes
- `200` - Success
- `201` - Created
- `400` - Bad Request (validation errors)
- `401` - Unauthorized (invalid/expired token)
- `403` - Forbidden (insufficient permissions)
- `404` - Not Found
- `409` - Conflict (duplicate resource)
- `429` - Too Many Requests (rate limit exceeded)
- `500` - Internal Server Error

### Common Error Codes
```typescript
enum ErrorCode {
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  UNAUTHORIZED = 'UNAUTHORIZED',
  FORBIDDEN = 'FORBIDDEN',
  NOT_FOUND = 'NOT_FOUND',
  DUPLICATE_ENTRY = 'DUPLICATE_ENTRY',
  RATE_LIMIT_EXCEEDED = 'RATE_LIMIT_EXCEEDED',
  INTERNAL_ERROR = 'INTERNAL_ERROR',
  INSUFFICIENT_STOCK = 'INSUFFICIENT_STOCK',
  INVALID_TOKEN = 'INVALID_TOKEN',
  TOKEN_EXPIRED = 'TOKEN_EXPIRED',
}
```

### Error Handling Utility
```typescript
// lib/api-error-handler.ts
export class ApiError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: any
  ) {
    super(message);
  }
}

export function handleApiError(error: any) {
  if (error.response) {
    const { status, data } = error.response;
    throw new ApiError(
      status,
      data.error?.code || 'UNKNOWN_ERROR',
      data.message || 'An error occurred',
      data.error?.details
    );
  }
  throw new ApiError(500, 'NETWORK_ERROR', 'Network error occurred');
}
```

---

## API Endpoints Reference

### Authentication Endpoints

| Method | Endpoint | Auth Required | Description |
|--------|----------|---------------|-------------|
| POST | `/auth/register` | No | Register new user |
| POST | `/auth/verify-email` | No | Verify email address |
| POST | `/auth/login` | No | User login |
| POST | `/auth/logout` | Yes | Logout user |
| POST | `/auth/logout-all` | Yes | Logout from all devices |
| POST | `/auth/refresh` | No | Refresh access token |
| POST | `/auth/forgot-password` | No | Request password reset |
| POST | `/auth/reset-password` | No | Reset password |
| GET | `/auth/me` | Yes | Get current user info |

### User Profile Endpoints

| Method | Endpoint | Auth Required | Description |
|--------|----------|---------------|-------------|
| GET | `/users/profile` | Yes | Get user profile |
| PUT | `/users/profile` | Yes | Update user profile |
| PUT | `/users/password` | Yes | Change password |
| GET | `/users/addresses` | Yes | Get user addresses |
| POST | `/users/addresses` | Yes | Add new address |
| PUT | `/users/addresses/:id` | Yes | Update address |
| DELETE | `/users/addresses/:id` | Yes | Delete address |

### Product Endpoints (Public)

| Method | Endpoint | Auth Required | Description |
|--------|----------|---------------|-------------|
| GET | `/products` | No | List products with filters |
| GET | `/products/:id` | No | Get product details |
| GET | `/products/:id/reviews` | No | Get product reviews |
| POST | `/products/:id/reviews` | Yes | Add product review |
| GET | `/categories` | No | List categories |
| GET | `/categories/:id/products` | No | Get products by category |

### Shopping Cart Endpoints

| Method | Endpoint | Auth Required | Description |
|--------|----------|---------------|-------------|
| GET | `/cart` | Yes | Get user cart |
| POST | `/cart/items` | Yes | Add item to cart |
| PUT | `/cart/items/:id` | Yes | Update cart item |
| DELETE | `/cart/items/:id` | Yes | Remove cart item |
| DELETE | `/cart` | Yes | Clear cart |

### Order Endpoints

| Method | Endpoint | Auth Required | Description |
|--------|----------|---------------|-------------|
| POST | `/orders` | Yes | Place order |
| GET | `/orders` | Yes | Get user orders |
| GET | `/orders/:id` | Yes | Get order details |
| GET | `/orders/:id/invoice` | Yes | Download invoice PDF |
| POST | `/orders/:id/payment-proof` | Yes | Upload payment proof |

### Admin Endpoints

| Method | Endpoint | Auth Required | Role Required | Description |
|--------|----------|---------------|---------------|-------------|
| POST | `/admin/products` | Yes | ADMIN | Create product |
| PUT | `/admin/products/:id` | Yes | ADMIN | Update product |
| DELETE | `/admin/products/:id` | Yes | ADMIN | Delete product |
| POST | `/admin/products/:id/images` | Yes | ADMIN | Upload images |
| PUT | `/admin/products/:id/stock` | Yes | ADMIN | Update stock |
| GET | `/admin/orders` | Yes | ADMIN | List all orders |
| PUT | `/admin/orders/:id/status` | Yes | ADMIN | Update order status |
| GET | `/admin/dashboard/stats` | Yes | ADMIN | Get dashboard stats |
| GET | `/admin/users` | Yes | ADMIN | List all users |

---

## TypeScript Types

### Shared Types
```typescript
// types/api.ts

export interface ApiResponse<T = any> {
  success: boolean;
  message: string;
  data?: T;
  meta?: PaginationMeta;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginationParams {
  page?: number;
  limit?: number;
}

// User Types
export interface User {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  role: 'USER' | 'ADMIN';
  isEmailVerified: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface LoginResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

// Address Types
export interface Address {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

// Product Types
export interface Product {
  id: string;
  name: string;
  description: string;
  sku: string;
  price: number;
  stockQuantity: number;
  lowStockThreshold: number;
  weight?: number;
  dimensions?: string;
  isFeatured: boolean;
  isNewArrival: boolean;
  isLocallyManufactured: boolean;
  isActive: boolean;
  categoryId: string;
  category: Category;
  images: ProductImage[];
  variants: ProductVariant[];
  specifications: ProductSpecification[];
  averageRating: number;
  totalReviews: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProductImage {
  id: string;
  productId: string;
  url: string;
  altText?: string;
  order: number;
}

export interface ProductVariant {
  id: string;
  productId: string;
  name: string;
  sku: string;
  price: number;
  stockQuantity: number;
  attributes: Record<string, string>; // e.g., { "size": "A4", "color": "Blue" }
}

export interface ProductSpecification {
  id: string;
  productId: string;
  key: string;
  value: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string;
  parentId?: string;
  order: number;
  isActive: boolean;
}

// Review Types
export interface Review {
  id: string;
  productId: string;
  userId: string;
  user: {
    fullName: string;
  };
  rating: number; // 1-5
  comment: string;
  isVerifiedPurchase: boolean;
  createdAt: string;
  updatedAt: string;
}

// Cart Types
export interface Cart {
  id: string;
  userId: string;
  items: CartItem[];
  totalItems: number;
  subtotal: number;
  createdAt: string;
  updatedAt: string;
}

export interface CartItem {
  id: string;
  cartId: string;
  productId: string;
  variantId?: string;
  product: Product;
  variant?: ProductVariant;
  quantity: number;
  price: number;
  subtotal: number;
}

// Order Types
export type OrderStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'PROCESSING'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'REFUNDED';

export type PaymentMethod = 'COD' | 'BANK_TRANSFER' | 'ONLINE';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  items: OrderItem[];
  shippingAddress: Address;
  billingAddress: Address;
  subtotal: number;
  tax: number;
  shippingCost: number;
  total: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  variantId?: string;
  product: Product;
  variant?: ProductVariant;
  quantity: number;
  price: number;
  subtotal: number;
}

// Filter Types
export interface ProductFilters extends PaginationParams {
  search?: string;
  categoryId?: string;
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
  isLocallyManufactured?: boolean;
  isFeatured?: boolean;
  isNewArrival?: boolean;
  sortBy?: 'price_asc' | 'price_desc' | 'newest' | 'popular' | 'rating';
}

export interface OrderFilters extends PaginationParams {
  status?: OrderStatus;
  paymentMethod?: PaymentMethod;
  startDate?: string;
  endDate?: string;
}
```

---

## Code Examples

### 1. API Client Setup (Recommended Approach)

```typescript
// lib/api-client.ts
import { cookies } from 'next/headers';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api/v1';

interface RequestOptions extends RequestInit {
  requireAuth?: boolean;
}

export async function apiClient<T>(
  endpoint: string,
  options: RequestOptions = {}
): Promise<ApiResponse<T>> {
  const { requireAuth = false, headers = {}, ...restOptions } = options;

  const requestHeaders: HeadersInit = {
    'Content-Type': 'application/json',
    ...headers,
  };

  // Add auth token if required
  if (requireAuth) {
    const cookieStore = cookies();
    const accessToken = cookieStore.get('accessToken')?.value;

    if (accessToken) {
      requestHeaders['Authorization'] = `Bearer ${accessToken}`;
    }
  }

  try {
    const response = await fetch(`${API_URL}${endpoint}`, {
      ...restOptions,
      headers: requestHeaders,
    });

    const data = await response.json();

    // Handle token expiration
    if (response.status === 401 && data.error?.code === 'TOKEN_EXPIRED') {
      // Attempt to refresh token
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        // Retry the original request
        return apiClient<T>(endpoint, options);
      }
    }

    if (!response.ok) {
      throw new ApiError(
        response.status,
        data.error?.code || 'UNKNOWN_ERROR',
        data.message || 'An error occurred',
        data.error?.details
      );
    }

    return data;
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(500, 'NETWORK_ERROR', 'Network error occurred');
  }
}

async function refreshAccessToken(): Promise<boolean> {
  try {
    const cookieStore = cookies();
    const refreshToken = cookieStore.get('refreshToken')?.value;

    if (!refreshToken) return false;

    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok) return false;

    const data = await response.json();

    // Update access token cookie
    cookieStore.set('accessToken', data.data.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 15 * 60,
    });

    return true;
  } catch {
    return false;
  }
}
```

### 2. Fetching Products with Filters

```typescript
// app/actions/products.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { Product, ProductFilters, ApiResponse } from '@/types/api';

export async function getProducts(filters: ProductFilters = {}) {
  const queryParams = new URLSearchParams();

  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      queryParams.append(key, String(value));
    }
  });

  const endpoint = `/products?${queryParams.toString()}`;
  return apiClient<Product[]>(endpoint);
}

export async function getProductById(id: string) {
  return apiClient<Product>(`/products/${id}`);
}

export async function searchProducts(query: string, page = 1, limit = 20) {
  return getProducts({ search: query, page, limit });
}
```

**Usage in Component:**
```typescript
// app/products/page.tsx
import { getProducts } from '@/app/actions/products';

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: { page?: string; search?: string; category?: string };
}) {
  const page = Number(searchParams.page) || 1;
  const response = await getProducts({
    page,
    limit: 20,
    search: searchParams.search,
    categoryId: searchParams.category,
  });

  return (
    <div>
      <h1>Products</h1>
      {response.data?.map((product) => (
        <ProductCard key={product.id} product={product} />
      ))}
      <Pagination meta={response.meta} />
    </div>
  );
}
```

### 3. Shopping Cart Management

```typescript
// app/actions/cart.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { Cart, ApiResponse } from '@/types/api';

export async function getCart() {
  return apiClient<Cart>('/cart', { requireAuth: true });
}

export async function addToCart(productId: string, variantId?: string, quantity = 1) {
  return apiClient<Cart>('/cart/items', {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify({ productId, variantId, quantity }),
  });
}

export async function updateCartItem(itemId: string, quantity: number) {
  return apiClient<Cart>(`/cart/items/${itemId}`, {
    method: 'PUT',
    requireAuth: true,
    body: JSON.stringify({ quantity }),
  });
}

export async function removeFromCart(itemId: string) {
  return apiClient<void>(`/cart/items/${itemId}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}

export async function clearCart() {
  return apiClient<void>('/cart', {
    method: 'DELETE',
    requireAuth: true,
  });
}
```

**Usage in Client Component:**
```typescript
// components/add-to-cart-button.tsx
'use client'

import { useState } from 'react';
import { addToCart } from '@/app/actions/cart';
import { useRouter } from 'next/navigation';

export function AddToCartButton({ productId }: { productId: string }) {
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleAddToCart() {
    setLoading(true);
    try {
      await addToCart(productId, undefined, 1);
      router.refresh(); // Refresh server components
      // Show success toast
    } catch (error) {
      // Show error toast
    } finally {
      setLoading(false);
    }
  }

  return (
    <button onClick={handleAddToCart} disabled={loading}>
      {loading ? 'Adding...' : 'Add to Cart'}
    </button>
  );
}
```

### 4. Order Placement

```typescript
// app/actions/orders.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { Order, ApiResponse } from '@/types/api';

interface PlaceOrderData {
  shippingAddressId: string;
  billingAddressId: string;
  paymentMethod: 'COD' | 'BANK_TRANSFER';
  notes?: string;
}

export async function placeOrder(data: PlaceOrderData) {
  return apiClient<Order>('/orders', {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify(data),
  });
}

export async function getOrders(page = 1, limit = 10) {
  return apiClient<Order[]>(`/orders?page=${page}&limit=${limit}`, {
    requireAuth: true,
  });
}

export async function getOrderById(orderId: string) {
  return apiClient<Order>(`/orders/${orderId}`, {
    requireAuth: true,
  });
}

export async function downloadInvoice(orderId: string) {
  // Note: This returns a PDF blob
  const response = await fetch(
    `${process.env.NEXT_PUBLIC_API_URL}/orders/${orderId}/invoice`,
    {
      headers: {
        Authorization: `Bearer ${cookies().get('accessToken')?.value}`,
      },
    }
  );

  if (!response.ok) {
    throw new Error('Failed to download invoice');
  }

  return response.blob();
}
```

### 5. Product Reviews

```typescript
// app/actions/reviews.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { Review, ApiResponse } from '@/types/api';

export async function getProductReviews(productId: string, page = 1) {
  return apiClient<Review[]>(
    `/products/${productId}/reviews?page=${page}&limit=10`
  );
}

export async function addProductReview(
  productId: string,
  rating: number,
  comment: string
) {
  return apiClient<Review>(`/products/${productId}/reviews`, {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify({ rating, comment }),
  });
}
```

### 6. User Profile Management

```typescript
// app/actions/user.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { User, Address, ApiResponse } from '@/types/api';

export async function getUserProfile() {
  return apiClient<User>('/users/profile', { requireAuth: true });
}

export async function updateUserProfile(data: Partial<User>) {
  return apiClient<User>('/users/profile', {
    method: 'PUT',
    requireAuth: true,
    body: JSON.stringify(data),
  });
}

export async function changePassword(currentPassword: string, newPassword: string) {
  return apiClient<void>('/users/password', {
    method: 'PUT',
    requireAuth: true,
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function getUserAddresses() {
  return apiClient<Address[]>('/users/addresses', { requireAuth: true });
}

export async function addAddress(address: Omit<Address, 'id' | 'userId' | 'createdAt' | 'updatedAt'>) {
  return apiClient<Address>('/users/addresses', {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify(address),
  });
}

export async function updateAddress(addressId: string, address: Partial<Address>) {
  return apiClient<Address>(`/users/addresses/${addressId}`, {
    method: 'PUT',
    requireAuth: true,
    body: JSON.stringify(address),
  });
}

export async function deleteAddress(addressId: string) {
  return apiClient<void>(`/users/addresses/${addressId}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}
```

---

## Best Practices

### 1. Token Management
- Store tokens in HTTP-only cookies (server-side)
- Never store tokens in localStorage or sessionStorage
- Implement automatic token refresh before expiration
- Clear tokens on logout

### 2. Error Handling
- Always wrap API calls in try-catch blocks
- Display user-friendly error messages
- Log errors for debugging
- Handle network errors gracefully

### 3. Loading States
- Show loading indicators during API calls
- Disable buttons during submission
- Use optimistic UI updates where appropriate

### 4. Caching
- Use Next.js built-in caching for static data
- Implement SWR or React Query for client-side caching
- Revalidate data after mutations

### 5. Security
- Never expose sensitive data in client components
- Validate user input before sending to API
- Use HTTPS in production
- Implement CSRF protection for forms

### 6. Performance
- Implement pagination for large lists
- Use lazy loading for images
- Debounce search inputs
- Minimize API calls with proper caching

### 7. Type Safety
- Use TypeScript for all API interactions
- Define interfaces for all API responses
- Use Zod for runtime validation

---

## Rate Limiting

The API implements rate limiting to prevent abuse:

- **Authentication endpoints:** 5 requests per minute
- **General API endpoints:** 100 requests per minute per user

When rate limit is exceeded, you'll receive a `429 Too Many Requests` response:

```typescript
{
  success: false,
  message: "Too many requests. Please try again later.",
  error: {
    code: "RATE_LIMIT_EXCEEDED",
    details: {
      retryAfter: 60 // seconds
    }
  }
}
```

**Handling Rate Limits:**
```typescript
if (error.statusCode === 429) {
  const retryAfter = error.details?.retryAfter || 60;
  // Show message to user
  console.log(`Rate limit exceeded. Retry after ${retryAfter} seconds`);
}
```

---

## Webhooks (Future Feature)

In future versions, the API will support webhooks for real-time updates:

- Order status changes
- Low stock alerts
- Payment confirmations

---

## Support & Contact

For API issues or questions:
- **Email:** dev@iqbalbookdepot.com
- **Documentation:** https://docs.iqbalbookdepot.com
- **Status Page:** https://status.iqbalbookdepot.com

---

## Changelog

| Version | Date | Changes |
|---------|------|---------|
| 1.0 | May 21, 2026 | Initial API documentation for frontend developers |

---

**End of Document**