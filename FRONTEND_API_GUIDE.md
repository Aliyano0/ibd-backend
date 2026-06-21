# Frontend API Integration Guide
## Iqbal Book Depot - Backend API Documentation for Next.js Developers

---

## Table of Contents
1. [Getting Started](#getting-started)
2. [Authentication Flow](#authentication-flow)
3. [API Response Format](#api-response-format)
4. [Error Handling](#error-handling)
5. [API Endpoints Reference](#api-endpoints-reference)
6. [TypeScript Types](#typescript-types)
7. [Code Examples](#code-examples)
8. [Best Practices](#best-practices)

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
| GET | `/products/featured` | No | Get featured products |
| GET | `/products/new-arrivals` | No | Get new arrival products |
| GET | `/products/:id` | No | Get product details |
| GET | `/products/:id/reviews` | No | Get product reviews |
| POST | `/products/:id/reviews` | Yes | Add product review |
| GET | `/categories` | No | List categories |
| GET | `/categories/:id/products` | No | Get products by category ID |
| GET | `/categories/slug/:slug/products` | No | Get products by category slug |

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

#### Product Management

| Method | Endpoint | Auth Required | Role Required | Description |
|--------|----------|---------------|---------------|-------------|
| POST | `/admin/products` | Yes | ADMIN | Create product |
| PUT | `/admin/products/:id` | Yes | ADMIN | Update product |
| DELETE | `/admin/products/:id` | Yes | ADMIN | Delete product |
| POST | `/admin/products/:id/images` | Yes | ADMIN | Upload images |
| PUT | `/admin/products/:id/stock` | Yes | ADMIN | Update stock |
| GET | `/admin/products/low-stock` | Yes | ADMIN | Get low stock products |

#### Order Management

| Method | Endpoint | Auth Required | Role Required | Description |
|--------|----------|---------------|---------------|-------------|
| GET | `/admin/orders` | Yes | ADMIN | List all orders |
| PUT | `/admin/orders/:id/status` | Yes | ADMIN | Update order status |

#### Dashboard & Analytics

| Method | Endpoint | Auth Required | Role Required | Description |
|--------|----------|---------------|---------------|-------------|
| GET | `/admin/dashboard/stats` | Yes | ADMIN | Get dashboard statistics |
| GET | `/admin/reports` | Yes | ADMIN | Generate reports (sales/inventory/customers) |

#### User Management

| Method | Endpoint | Auth Required | Role Required | Description |
|--------|----------|---------------|---------------|-------------|
| GET | `/admin/users` | Yes | ADMIN | List all users |
| PUT | `/admin/users/:id/role` | Yes | ADMIN | Update user role |
| PUT | `/admin/users/:id/status` | Yes | ADMIN | Activate/deactivate user |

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

// Admin Dashboard Types
export type ReportPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface DashboardStats {
  period: ReportPeriod;
  dateRange: {
    from: string;
    to: string;
  };
  orders: {
    total: number;
    pending: number;
    confirmed: number;
    processing: number;
    shipped: number;
    delivered: number;
    cancelled: number;
  };
  revenue: {
    total: number;
    currency: string;
  };
  customers: {
    total: number;
    new: number;
  };
  lowStockCount: number;
  recentOrders: Order[];
  topSellingProducts: TopSellingProduct[];
}

export interface TopSellingProduct {
  product: {
    id: string;
    name: string;
    slug: string;
    price: number;
    stockQuantity: number;
  };
  totalQuantitySold: number;
  totalOrders: number;
}

export interface LowStockProduct extends Product {
  stockStatus: 'LOW_STOCK' | 'OUT_OF_STOCK';
}

export interface SalesReport {
  period: ReportPeriod;
  dateRange: {
    from: string;
    to: string;
  };
  summary: {
    totalOrders: number;
    totalRevenue: number;
    averageOrderValue: number;
    ordersByStatus: Record<OrderStatus, number>;
    ordersByPaymentMethod: Record<PaymentMethod, number>;
  };
  orders: Order[];
}

export interface InventoryReport {
  summary: {
    totalProducts: number;
    totalStockValue: number;
    lowStockProducts: number;
    outOfStockProducts: number;
  };
  products: Array<{
    id: string;
    name: string;
    sku: string;
    category: string;
    price: number;
    stockQuantity: number;
    lowStockThreshold: number;
    stockValue: number;
    status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  }>;
}

export interface CustomerReport {
  period: ReportPeriod;
  dateRange: {
    from: string;
    to: string;
  };
  summary: {
    totalCustomers: number;
    activeCustomers: number;
    customersWithOrders: number;
    totalRevenue: number;
  };
  customers: Array<{
    id: string;
    fullName: string;
    email: string;
    phoneNumber: string | null;
    isActive: boolean;
    totalOrders: number;
    ordersInPeriod: number;
    totalReviews: number;
    totalSpent: number;
    averageOrderValue: number;
    joinedAt: string;
  }>;
}

export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  phoneNumber: string | null;
  role: 'USER' | 'ADMIN';
  isActive: boolean;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
  _count: {
    orders: number;
    reviews: number;
  };
}

export interface UserListFilters extends PaginationParams {
  search?: string;
  role?: 'USER' | 'ADMIN';
  isActive?: boolean;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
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

export async function getFeaturedProducts(limit = 10) {
  return apiClient<Product[]>(`/products/featured?limit=${limit}`);
}

export async function getNewArrivals(limit = 10) {
  return apiClient<Product[]>(`/products/new-arrivals?limit=${limit}`);
}

export async function getProductsByCategory(categoryId: string, page = 1, limit = 20) {
  return apiClient<{
    products: Product[];
    pagination: PaginationMeta;
  }>(`/categories/${categoryId}/products?page=${page}&limit=${limit}`);
}

export async function getProductsByCategorySlug(categorySlug: string, page = 1, limit = 20) {
  return apiClient<{
    products: Product[];
    pagination: PaginationMeta;
  }>(`/categories/slug/${categorySlug}/products?page=${page}&limit=${limit}`);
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

**Featured Products on Homepage:**
```typescript
// app/page.tsx
import { getFeaturedProducts } from '@/app/actions/products';

export default async function HomePage() {
  const featuredResponse = await getFeaturedProducts(8);

  return (
    <section>
      <h2>Featured Products</h2>
      <div className="product-grid">
        {featuredResponse.data?.map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </div>
    </section>
  );
}
```

**New Arrivals Section:**
```typescript
// app/new-arrivals/page.tsx
import { getNewArrivals } from '@/app/actions/products';

export default async function NewArrivalsPage() {
  const response = await getNewArrivals(20);

  return (
    <div>
      <h1>New Arrivals</h1>
      <div className="product-grid">
        {response.data?.map((product) => (
          <ProductCard key={product.id} product={product} showNewBadge />
        ))}
      </div>
    </div>
  );
}
```

**Category Products Page:**
```typescript
// app/categories/[slug]/page.tsx
import { getProductsByCategorySlug } from '@/app/actions/products';

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: { slug: string };
  searchParams: { page?: string };
}) {
  const page = Number(searchParams.page) || 1;
  const response = await getProductsByCategorySlug(params.slug, page, 20);

  return (
    <div>
      <h1>Category: {params.slug}</h1>
      <div className="product-grid">
        {response.data?.products.map((product) => (
          <ProductCard key={product.id} product={product} />
        ))}
      </div>
      <Pagination meta={response.data?.pagination} />
    </div>
  );
}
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

### 7. Admin Dashboard APIs

#### Dashboard Statistics

```typescript
// app/actions/admin/dashboard.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { DashboardStats, ApiResponse } from '@/types/api';

export async function getDashboardStats(
  period: 'daily' | 'weekly' | 'monthly' | 'yearly' = 'monthly',
  startDate?: string,
  endDate?: string
) {
  const params = new URLSearchParams({ period });
  if (startDate) params.append('startDate', startDate);
  if (endDate) params.append('endDate', endDate);

  return apiClient<DashboardStats>(`/admin/dashboard/stats?${params.toString()}`, {
    requireAuth: true,
  });
}
```

**Usage in Admin Dashboard:**
```typescript
// app/admin/dashboard/page.tsx
import { getDashboardStats } from '@/app/actions/admin/dashboard';

export default async function AdminDashboard() {
  const stats = await getDashboardStats('monthly');

  return (
    <div className="dashboard-grid">
      <StatCard
        title="Total Orders"
        value={stats.data.orders.total}
        trend="+12%"
      />
      <StatCard
        title="Revenue"
        value={`${stats.data.revenue.currency} ${stats.data.revenue.total.toFixed(2)}`}
        trend="+8%"
      />
      <StatCard
        title="New Customers"
        value={stats.data.customers.new}
      />
      <StatCard
        title="Low Stock Items"
        value={stats.data.lowStockCount}
        alert={stats.data.lowStockCount > 0}
      />

      {/* Order Status Breakdown */}
      <OrderStatusChart data={stats.data.orders} />

      {/* Top Selling Products */}
      <TopProductsTable products={stats.data.topSellingProducts} />

      {/* Recent Orders */}
      <RecentOrdersList orders={stats.data.recentOrders} />
    </div>
  );
}
```

#### User Management

```typescript
// app/actions/admin/users.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { AdminUser, UserListFilters, ApiResponse } from '@/types/api';

export async function getUsers(filters: UserListFilters = {}) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      params.append(key, String(value));
    }
  });

  return apiClient<AdminUser[]>(`/admin/users?${params.toString()}`, {
    requireAuth: true,
  });
}

export async function updateUserRole(userId: string, role: 'USER' | 'ADMIN') {
  return apiClient<AdminUser>(`/admin/users/${userId}/role`, {
    method: 'PUT',
    requireAuth: true,
    body: JSON.stringify({ role }),
  });
}

export async function updateUserStatus(userId: string, isActive: boolean) {
  return apiClient<AdminUser>(`/admin/users/${userId}/status`, {
    method: 'PUT',
    requireAuth: true,
    body: JSON.stringify({ isActive }),
  });
}
```

**Usage Example:**
```typescript
// components/admin/user-management-table.tsx
'use client'

import { useState } from 'react';
import { updateUserRole, updateUserStatus } from '@/app/actions/admin/users';
import { useRouter } from 'next/navigation';

export function UserManagementTable({ users }: { users: AdminUser[] }) {
  const router = useRouter();
  const [loading, setLoading] = useState<string | null>(null);

  async function handleRoleChange(userId: string, newRole: 'USER' | 'ADMIN') {
    if (!confirm(`Are you sure you want to change this user's role to ${newRole}?`)) {
      return;
    }

    setLoading(userId);
    try {
      await updateUserRole(userId, newRole);
      router.refresh();
    } catch (error) {
      alert('Failed to update user role');
    } finally {
      setLoading(null);
    }
  }

  async function handleStatusToggle(userId: string, currentStatus: boolean) {
    setLoading(userId);
    try {
      await updateUserStatus(userId, !currentStatus);
      router.refresh();
    } catch (error) {
      alert('Failed to update user status');
    } finally {
      setLoading(null);
    }
  }

  return (
    <table>
      <thead>
        <tr>
          <th>Name</th>
          <th>Email</th>
          <th>Role</th>
          <th>Status</th>
          <th>Orders</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        {users.map((user) => (
          <tr key={user.id}>
            <td>{user.fullName}</td>
            <td>{user.email}</td>
            <td>
              <select
                value={user.role}
                onChange={(e) => handleRoleChange(user.id, e.target.value as 'USER' | 'ADMIN')}
                disabled={loading === user.id}
              >
                <option value="USER">User</option>
                <option value="ADMIN">Admin</option>
              </select>
            </td>
            <td>
              <button
                onClick={() => handleStatusToggle(user.id, user.isActive)}
                disabled={loading === user.id}
                className={user.isActive ? 'active' : 'inactive'}
              >
                {user.isActive ? 'Active' : 'Inactive'}
              </button>
            </td>
            <td>{user._count.orders}</td>
            <td>
              <button>View Details</button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
```

#### Reports Generation

```typescript
// app/actions/admin/reports.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { SalesReport, InventoryReport, CustomerReport, ApiResponse } from '@/types/api';

export async function generateSalesReport(
  period: 'daily' | 'weekly' | 'monthly' = 'monthly',
  startDate?: string,
  endDate?: string
) {
  const params = new URLSearchParams({ type: 'sales', period });
  if (startDate) params.append('startDate', startDate);
  if (endDate) params.append('endDate', endDate);

  return apiClient<SalesReport>(`/admin/reports?${params.toString()}`, {
    requireAuth: true,
  });
}

export async function generateInventoryReport() {
  return apiClient<InventoryReport>('/admin/reports?type=inventory', {
    requireAuth: true,
  });
}

export async function generateCustomerReport(
  period: 'daily' | 'weekly' | 'monthly' = 'monthly',
  startDate?: string,
  endDate?: string
) {
  const params = new URLSearchParams({ type: 'customers', period });
  if (startDate) params.append('startDate', startDate);
  if (endDate) params.append('endDate', endDate);

  return apiClient<CustomerReport>(`/admin/reports?${params.toString()}`, {
    requireAuth: true,
  });
}
```

**Usage in Reports Page:**
```typescript
// app/admin/reports/page.tsx
import { generateSalesReport, generateInventoryReport, generateCustomerReport } from '@/app/actions/admin/reports';

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: { type?: string; period?: string };
}) {
  const reportType = searchParams.type || 'sales';
  const period = (searchParams.period || 'monthly') as 'daily' | 'weekly' | 'monthly';

  let report;
  switch (reportType) {
    case 'sales':
      report = await generateSalesReport(period);
      break;
    case 'inventory':
      report = await generateInventoryReport();
      break;
    case 'customers':
      report = await generateCustomerReport(period);
      break;
  }

  return (
    <div>
      <h1>Reports</h1>

      {/* Report Type Selector */}
      <ReportTypeSelector currentType={reportType} />

      {/* Report Display */}
      {reportType === 'sales' && <SalesReportView data={report.data} />}
      {reportType === 'inventory' && <InventoryReportView data={report.data} />}
      {reportType === 'customers' && <CustomerReportView data={report.data} />}

      {/* Export Options */}
      <ExportButtons reportData={report.data} reportType={reportType} />
    </div>
  );
}
```

#### Low Stock Products

```typescript
// app/actions/admin/inventory.ts
'use server'

import { apiClient } from '@/lib/api-client';
import type { LowStockProduct, ApiResponse, PaginationParams } from '@/types/api';

export async function getLowStockProducts(
  page = 1,
  limit = 20,
  threshold?: number
) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit)
  });
  if (threshold) params.append('threshold', String(threshold));

  return apiClient<LowStockProduct[]>(`/admin/products/low-stock?${params.toString()}`, {
    requireAuth: true,
  });
}
```

**Usage Example:**
```typescript
// app/admin/inventory/low-stock/page.tsx
import { getLowStockProducts } from '@/app/actions/admin/inventory';

export default async function LowStockPage({
  searchParams,
}: {
  searchParams: { page?: string };
}) {
  const page = Number(searchParams.page) || 1;
  const response = await getLowStockProducts(page, 20);

  return (
    <div>
      <h1>Low Stock Products</h1>

      {response.data.products.length === 0 ? (
        <p>No low stock products found.</p>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>SKU</th>
                <th>Category</th>
                <th>Current Stock</th>
                <th>Threshold</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {response.data.products.map((product) => (
                <tr key={product.id}>
                  <td>{product.name}</td>
                  <td>{product.sku}</td>
                  <td>{product.category.name}</td>
                  <td className={product.stockQuantity === 0 ? 'text-red-600' : 'text-orange-600'}>
                    {product.stockQuantity}
                  </td>
                  <td>{product.lowStockThreshold}</td>
                  <td>
                    <span className={`badge ${product.stockQuantity === 0 ? 'badge-danger' : 'badge-warning'}`}>
                      {product.stockQuantity === 0 ? 'Out of Stock' : 'Low Stock'}
                    </span>
                  </td>
                  <td>
                    <button>Restock</button>
                    <button>Edit</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <Pagination
            currentPage={page}
            totalPages={response.meta.totalPages}
          />
        </>
      )}
    </div>
  );
}
```

### 8. Admin API Request/Response Examples

#### Dashboard Stats Request
```typescript
GET /api/v1/admin/dashboard/stats?period=monthly
Authorization: Bearer <admin_token>
```

**Response:**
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
      "total": 15,
      "pending": 2,
      "confirmed": 3,
      "processing": 5,
      "shipped": 3,
      "delivered": 1,
      "cancelled": 1
    },
    "revenue": {
      "total": 45678.50,
      "currency": "PKR"
    },
    "customers": {
      "total": 125,
      "new": 15
    },
    "lowStockCount": 3,
    "recentOrders": [...],
    "topSellingProducts": [...]
  }
}
```

#### Update User Role Request
```typescript
PUT /api/v1/admin/users/{userId}/role
Authorization: Bearer <admin_token>
Content-Type: application/json

{
  "role": "ADMIN"
}
```

**Response:**
```json
{
  "success": true,
  "message": "User role updated successfully",
  "data": {
    "id": "user_123",
    "email": "user@example.com",
    "fullName": "John Doe",
    "role": "ADMIN",
    "isActive": true,
    "createdAt": "2026-06-01T10:00:00.000Z",
    "updatedAt": "2026-06-10T15:30:00.000Z"
  }
}
```

#### Sales Report Request
```typescript
GET /api/v1/admin/reports?type=sales&period=monthly
Authorization: Bearer <admin_token>
```

**Response:**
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
      "totalOrders": 15,
      "totalRevenue": 45678.50,
      "averageOrderValue": 3045.23,
      "ordersByStatus": {
        "PROCESSING": 5,
        "DELIVERED": 1,
        "CANCELLED": 1
      },
      "ordersByPaymentMethod": {
        "COD": 12,
        "BANK_TRANSFER": 3
      }
    },
    "orders": [...]
  }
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

### 8. Admin Dashboard Considerations
- Always verify admin role before rendering admin UI components
- Implement proper authorization checks on both client and server
- Display user-friendly error messages when users lack permissions
- Use optimistic updates for user management actions (with rollback on error)
- Implement confirmation dialogs for destructive actions (role changes, status updates)
- Cache dashboard statistics with appropriate revalidation periods
- Handle large datasets with pagination in reports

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
| 1.1 | June 10, 2026 | Added Admin Dashboard APIs documentation including dashboard stats, user management, reports generation, and low stock monitoring |

---

**End of Document**
