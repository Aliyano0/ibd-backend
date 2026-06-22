# IBD Frontend - Quick API Reference

Quick reference guide for using the IBD backend APIs in the Next.js frontend.

## Server Actions Import Path

All server actions are located in `/app/actions/`:

```typescript
import { loginUser, registerUser } from '@/app/actions/auth';
import { getProducts, getProductById } from '@/app/actions/products';
import { getCart, addToCart } from '@/app/actions/cart';
import { placeOrder, getOrders } from '@/app/actions/orders';
import { createReview, getProductReviews } from '@/app/actions/reviews';
import { getUserProfile, getUserAddresses } from '@/app/actions/user';
import { getDashboardStats, getUsers } from '@/app/actions/admin';
```

## Common Patterns

### Pattern 1: Server Component (Fetch Data)

```typescript
// app/products/page.tsx
import { getProducts } from '@/app/actions/products';

export default async function ProductsPage() {
  const result = await getProducts({ page: 1, limit: 20 });

  if (!result.success) {
    return <div>Error: {result.message}</div>;
  }

  return <ProductList products={result.data.products} />;
}
```

### Pattern 2: Client Component (User Actions)

```typescript
// components/LoginForm.tsx
'use client';
import { loginUser } from '@/app/actions/auth';

export function LoginForm() {
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const result = await loginUser({ email, password });

    if (!result.success) {
      setError(result.message);
      return;
    }

    router.push('/');
  }

  return <form onSubmit={handleSubmit}>...</form>;
}
```

### Pattern 3: With Loading States

```typescript
'use client';
import { addToCart } from '@/app/actions/cart';

export function AddToCartButton({ productId }: { productId: string }) {
  const [loading, setLoading] = useState(false);

  async function handleClick() {
    setLoading(true);
    try {
      const result = await addToCart({ productId, quantity: 1 });
      if (result.success) {
        toast.success('Added to cart!');
        router.refresh();
      } else {
        toast.error(result.message);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <button onClick={handleClick} disabled={loading}>
      {loading ? 'Adding...' : 'Add to Cart'}
    </button>
  );
}
```

## API Response Format

All server actions return this format:

```typescript
interface ApiResponse<T> {
  success: boolean;
  message: string;
  data?: T;
  meta?: PaginationMeta; // For paginated responses
}
```

Always check `success` before accessing `data`:

```typescript
const result = await getProducts();

if (!result.success) {
  // Handle error
  console.error(result.message);
  return;
}

// Safe to access result.data
const products = result.data.products;
```

## Authentication

### Check if User is Logged In

```typescript
import { getCurrentUser } from '@/app/actions/auth';

const result = await getCurrentUser();
const isLoggedIn = result.success && result.data;
```

### Protect Routes

```typescript
// app/dashboard/page.tsx
import { getCurrentUser } from '@/app/actions/auth';
import { redirect } from 'next/navigation';

export default async function DashboardPage() {
  const result = await getCurrentUser();

  if (!result.success) {
    redirect('/login');
  }

  return <div>Welcome, {result.data.fullName}</div>;
}
```

## Common Endpoints

### Products
- `getProducts(filters)` - List with filters/pagination
- `getProductById(id)` - Single product
- `getProductBySlug(slug)` - Single product by slug
- `searchProducts(query, page, limit)` - Search
- `getFeaturedProducts(limit)` - Featured only
- `getNewArrivals(limit)` - New arrivals

### Cart
- `getCart()` - Current user's cart
- `addToCart({ productId, quantity, variantId? })` - Add item
- `updateCartItem(itemId, { quantity })` - Update quantity
- `removeFromCart(itemId)` - Remove item
- `clearCart()` - Clear all items
- `getCartCount()` - Item count

### Orders
- `placeOrder({ shippingAddress, billingAddress, paymentMethod, notes? })` - Create order
- `getOrders(filters?)` - User's orders
- `getOrderById(id)` - Order details
- `cancelOrder(id, reason?)` - Cancel order

### Reviews
- `createReview({ productId, rating, title?, comment? })` - Create review
- `getProductReviews(productId, filters?)` - Product reviews
- `getMyReviews(filters?)` - User's reviews
- `updateReview(id, data)` - Update review
- `deleteReview(id)` - Delete review

### User Profile
- `getUserProfile()` - Get profile
- `updateUserProfile(data)` - Update profile
- `updatePassword(currentPassword, newPassword)` - Change password
- `getUserAddresses()` - Get addresses
- `addAddress(data)` - Add address
- `updateAddress(id, data)` - Update address
- `deleteAddress(id)` - Delete address

### Admin (Role: ADMIN required)
- `getDashboardStats(period?, startDate?, endDate?)` - Dashboard
- `generateSalesReport(period?, startDate?, endDate?)` - Sales report
- `generateInventoryReport()` - Inventory report
- `getUsers(filters?)` - All users
- `updateUserRole(userId, role)` - Update role
- `getAllOrders(filters?)` - All orders
- `updateOrderStatus(orderId, status, notes?)` - Update status

## TypeScript Types

Import from `@/types/api`:

```typescript
import type {
  User,
  Product,
  Cart,
  Order,
  Review,
  Address,
  ProductFilters,
  OrderFilters,
  ApiResponse,
} from '@/types/api';
```

## Error Handling

```typescript
try {
  const result = await someAction();

  if (!result.success) {
    // User-facing error
    setError(result.message);
    return;
  }

  // Success
  const data = result.data;
} catch (error) {
  // Network or unexpected error
  console.error('Unexpected error:', error);
  setError('Something went wrong. Please try again.');
}
```

## Environment

Ensure `.env.local` exists:

```env
NEXT_PUBLIC_API_URL=http://localhost:5000/api/v1
NEXT_PUBLIC_API_TIMEOUT=30000
```

## Backend Must Be Running

```bash
cd ibd-backend
npm run dev  # Port 5000
```

---

For detailed documentation, see `API_INTEGRATION_GUIDE.md`
