# Frontend API Integration Roadmap

**Status:** In Progress
**Last Updated:** June 11, 2026
**Purpose:** Track which frontend features still need to be connected to backend APIs

---

## Overview

This document identifies all features in the IBD frontend that are currently using mock/hardcoded data instead of real backend APIs. Each feature is prioritized based on its importance to core e-commerce functionality.

**Legend:**
- 🔴 **HIGH** - Blocks core functionality, must be implemented
- 🟡 **MEDIUM** - Degrades user experience, should be implemented
- 🟢 **LOW** - Feature enhancement, nice to have

---

## Table of Contents

1. [High Priority Features](#high-priority-features)
2. [Medium Priority Features](#medium-priority-features)
3. [Low Priority Features](#low-priority-features)
4. [Implementation Checklist](#implementation-checklist)
5. [Dependencies](#dependencies)

---

## High Priority Features

### 🔴 1. Product Catalog System

**Current State:** Using hardcoded `PRODUCTS` array from `/lib/products.ts` with 30+ mock products.

#### Affected Files & Required Changes:

| File | Current Implementation | Required Action | Server Action |
|------|----------------------|----------------|---------------|
| `components/Header.tsx` (Line 8, 239-243) | Search uses local PRODUCTS array filtering | Implement real-time product search | `searchProducts()` from `/app/actions/products.ts` |
| `components/FeaturedSection.tsx` (Line 5) | Filters PRODUCTS for featured flag | Fetch featured products from backend | `getFeaturedProducts()` |
| `components/NewArrivals.tsx` (Line 5) | Filters PRODUCTS for new arrivals | Fetch new arrivals from backend | `getNewArrivals()` |
| `app/products/ProductsPageClient.tsx` (Line 9) | Client-side filtering of PRODUCTS array | Server-side filtering with pagination | `getProducts(filters)` |
| `app/product/[id]/page.tsx` (Line 3) | Uses PRODUCTS.find() for product detail | Fetch single product by ID | `getProductById()` or `getProductBySlug()` |
| `components/CategorySection.tsx` (Lines 17-24) | Hardcoded 6 categories | Fetch dynamic category list | `getCategories()` |

**Implementation Notes:**
- Products should be fetched server-side for SEO benefits
- Implement proper error handling for product not found
- Add loading states for better UX
- Consider implementing product caching strategy

---

### 🔴 2. Shopping Cart Synchronization

**Current State:** Cart is managed entirely client-side using Zustand with localStorage persistence. No backend synchronization.

#### Current Implementation:

**File:** `store/useCartStore.ts`
- addItem() - local only
- removeItem() - local only
- updateQuantity() - local only
- clearCart() - local only
- All operations persist to localStorage

#### Affected Files:

| File | Component | Issue |
|------|-----------|-------|
| `app/cart/page.tsx` | Cart page | Displays local cart only, no backend validation |
| `components/Buttons.tsx` | AddToCartButton | Adds to local cart, no inventory check |
| `components/Header.tsx` | Cart icon | Shows local count only |

#### Required Changes:

1. **For Authenticated Users:**
   - `addToCart({ productId, variantId?, quantity })` - Sync to backend
   - `updateCartItem(itemId, { quantity })` - Sync quantity changes
   - `removeFromCart(itemId)` - Sync removal
   - `getCart()` - Fetch cart on login/page load
   - `clearCart()` - Sync cart clearing

2. **For Guest Users:**
   - Keep local cart in Zustand
   - On login, merge local cart with backend cart
   - Implement cart migration logic

**Implementation Steps:**
1. Create `useCart()` hook that checks authentication status
2. If authenticated, sync all cart operations with backend
3. If guest, keep using local storage
4. On login, call merge endpoint or migrate items one by one
5. Add optimistic updates for better UX
6. Handle backend validation errors (out of stock, price changes)

**Server Actions Available:**
- `getCart()` - `/app/actions/cart.ts`
- `addToCart(data)` - `/app/actions/cart.ts`
- `updateCartItem(itemId, data)` - `/app/actions/cart.ts`
- `removeFromCart(itemId)` - `/app/actions/cart.ts`
- `clearCart()` - `/app/actions/cart.ts`

---

### 🔴 3. Order Management System

**Current State:** Using `MOCK_ORDERS` array with 7 hardcoded orders stored in Zustand + localStorage.

#### Current Implementation:

**File:** `store/userStore.ts` (Lines 62-118)
```typescript
const MOCK_ORDERS: Order[] = [
  { id: "IBD-2024-001", date: "12 May 2024", status: "DELIVERED", ... },
  // ... 6 more mock orders
];
```

#### Affected Files:

| File | Component | Current Behavior | Required Action |
|------|-----------|-----------------|----------------|
| `app/user/ProfileClient.tsx` | OrdersTab | Displays mock orders from userStore | Fetch real orders with `getOrders()` |
| `app/checkout/CheckoutClient.tsx` | Checkout form | ⚠️ Needs verification | Ensure `placeOrder()` is called |

#### Required Changes:

**In User Profile (Orders Tab):**
```typescript
// Replace: const { orders } = useUserStore();
// With:
const [orders, setOrders] = useState<Order[]>([]);

useEffect(() => {
  async function fetchOrders() {
    const result = await getOrders({ page: 1, limit: 50 });
    if (result.success) {
      setOrders(result.data.orders);
    }
  }
  fetchOrders();
}, []);
```

**In Checkout:**
```typescript
async function handlePlaceOrder(formData) {
  const result = await placeOrder({
    shippingAddress: formData.shippingAddress,
    billingAddress: formData.billingAddress,
    paymentMethod: formData.paymentMethod,
    notes: formData.notes,
  });

  if (result.success) {
    // Clear cart
    await clearCart();
    // Redirect to success page
    router.push(`/order-confirmation/${result.data.id}`);
  }
}
```

**Server Actions Available:**
- `placeOrder(data)` - `/app/actions/orders.ts`
- `getOrders(filters?)` - `/app/actions/orders.ts`
- `getOrderById(id)` - `/app/actions/orders.ts`
- `cancelOrder(id, reason?)` - `/app/actions/orders.ts`

**Implementation Priority:** CRITICAL - This is the revenue-generating flow

---

### 🔴 4. Checkout Flow Integration

**Current State:** ⚠️ Requires verification

**File:** `app/checkout/CheckoutClient.tsx`

**Required Verification:**
1. Does checkout call `placeOrder()` server action?
2. Does it validate cart items with backend before order?
3. Does it handle payment method correctly?
4. Does it clear cart after successful order?

**Implementation Checklist:**
- [ ] Verify backend integration exists
- [ ] Add cart validation before checkout
- [ ] Implement address selection from saved addresses
- [ ] Add order summary with real-time pricing
- [ ] Handle out-of-stock scenarios
- [ ] Add payment proof upload (for bank transfer)
- [ ] Implement order confirmation page
- [ ] Send confirmation email (backend)

**Server Actions Needed:**
- `placeOrder()` - Create order
- `getUserAddresses()` - For shipping address selection
- `getCart()` - Validate cart before checkout

---

### 🔴 5. Product Search Functionality

**Current State:** Search in header uses local filtering of PRODUCTS array.

**File:** `components/Header.tsx` (SearchModal component, lines 239-243)

```typescript
// Current implementation
const results = query.trim().length > 1
  ? PRODUCTS.filter((p) =>
      p.name.toLowerCase().includes(query.toLowerCase()) ||
      p.category.toLowerCase().includes(query.toLowerCase()) ||
      p.tags.some((t) => t.toLowerCase().includes(query.toLowerCase()))
    ).slice(0, 6)
  : [];
```

**Required Changes:**

```typescript
// Replace with:
const [results, setResults] = useState<Product[]>([]);
const [loading, setLoading] = useState(false);

// Debounced search
useEffect(() => {
  if (query.trim().length < 2) {
    setResults([]);
    return;
  }

  const timer = setTimeout(async () => {
    setLoading(true);
    const result = await searchProducts(query, 1, 6);
    if (result.success) {
      setResults(result.data.products);
    }
    setLoading(false);
  }, 300);

  return () => clearTimeout(timer);
}, [query]);
```

**Server Action:**
- `searchProducts(query, page, limit)` - `/app/actions/products.ts`

**Additional Features to Add:**
- Search history (optional)
- Search suggestions/autocomplete
- Recent searches
- Popular searches

---

## Medium Priority Features

### 🟡 6. User Profile Management

**Current State:** Hardcoded user profile in Zustand store.

**File:** `store/userStore.ts` (Lines 123-131)

```typescript
profile: {
  name: "Ayesha Khan",
  email: "ayesha@example.com",
  phone: "+92 300 123 4567",
  address: "Shop 12, Craft Lane, Clifton",
  city: "Karachi",
  avatar: "https://images.unsplash.com/...",
  isAdmin: true,
}
```

**Affected Files:**
- `app/user/ProfileClient.tsx` - Profile tab, Settings tab

**Required Changes:**

**Profile Tab:**
```typescript
// Fetch real user data on mount
useEffect(() => {
  async function fetchProfile() {
    const result = await getUserProfile();
    if (result.success) {
      // Display real user data
      setUserData(result.data);
    }
  }
  fetchProfile();
}, []);
```

**Settings Tab:**
```typescript
async function handleSaveProfile(formData) {
  const result = await updateUserProfile({
    fullName: formData.name,
    phoneNumber: formData.phone,
  });

  if (result.success) {
    setSaved(true);
  }
}
```

**Address Management:**
```typescript
// Fetch addresses
const result = await getUserAddresses();

// Add new address
await addAddress(addressData);

// Update address
await updateAddress(addressId, updatedData);

// Delete address
await deleteAddress(addressId);
```

**Server Actions Available:**
- `getUserProfile()` - `/app/actions/user.ts`
- `updateUserProfile(data)` - `/app/actions/user.ts`
- `updatePassword(currentPassword, newPassword)` - `/app/actions/user.ts`
- `getUserAddresses()` - `/app/actions/user.ts`
- `addAddress(data)` - `/app/actions/user.ts`
- `updateAddress(id, data)` - `/app/actions/user.ts`
- `deleteAddress(id)` - `/app/actions/user.ts`

**Implementation Notes:**
- Remove hardcoded profile from Zustand store
- Fetch real profile data on app load (use AuthSync pattern)
- Implement proper form validation
- Add success/error notifications

---

### 🟡 7. Wishlist Backend Synchronization

**Current State:** Wishlist managed purely client-side in Zustand store with localStorage.

**File:** `store/useCartStore.ts`

Operations:
- addToWishlist()
- removeFromWishlist()
- toggleWishlist()
- isWishlisted()

**Affected Files:**
- `app/user/ProfileClient.tsx` - WishlistTab
- `components/Buttons.tsx` - WishListButton

**Issue:** Wishlist doesn't persist across devices or survive logout.

**Required Implementation:**

**⚠️ Backend Endpoints Needed:** Wishlist endpoints don't exist yet in backend or frontend actions.

**Backend Requirements:**
```
GET    /api/v1/wishlist          - Get user's wishlist
POST   /api/v1/wishlist/items    - Add item to wishlist
DELETE /api/v1/wishlist/items/:id - Remove item from wishlist
```

**Frontend Actions to Create:**
```typescript
// Create: app/actions/wishlist.ts

export async function getWishlist() {
  return apiClient('/wishlist', { requireAuth: true });
}

export async function addToWishlist(productId: string) {
  return apiClient('/wishlist/items', {
    method: 'POST',
    requireAuth: true,
    body: JSON.stringify({ productId }),
  });
}

export async function removeFromWishlist(productId: string) {
  return apiClient(`/wishlist/items/${productId}`, {
    method: 'DELETE',
    requireAuth: true,
  });
}
```

**Implementation Strategy:**
1. Create backend wishlist endpoints first
2. Create frontend wishlist actions
3. Update WishListButton to sync with backend
4. Keep local state for optimistic updates
5. Sync on login/logout

---

### 🟡 8. Authentication State Management Enhancement

**Current State:** Auth state is manually managed in Zustand store.

**Current Implementation:**
- Login: Manually call `login()` after `loginUser()` succeeds
- Logout: Manually call `logout()` after `logoutUser()` succeeds
- AuthSync component validates on page load

**Improvement Opportunities:**

1. **Auto-login after registration:**
   - Currently: User registers → must login separately
   - Should: User registers → automatically logged in

2. **Session timeout handling:**
   - Currently: No automatic logout on session expiry
   - Should: Detect 401 errors → show session expired message → logout

3. **Remember me functionality:**
   - Currently: Login has `rememberMe` option but not fully implemented
   - Should: Extend token expiry for remember me

**Files to Update:**
- `app/register/page.tsx` - Auto-login after registration
- `lib/api-client.ts` - Better 401 handling
- `components/AuthSync.tsx` - Add session timeout detection

**Implementation:**

```typescript
// In register page
async function handleRegister(data) {
  const result = await registerUser(data);

  if (result.success) {
    // Auto-login
    const loginResult = await loginUser({
      email: data.email,
      password: data.password,
    });

    if (loginResult.success) {
      login(); // Update Zustand
      router.push('/'); // Redirect to home
    }
  }
}
```

---

### 🟡 9. Dynamic Categories

**Current State:** Hardcoded categories in multiple files.

**Files with Hardcoded Categories:**
- `lib/products.ts` - CATEGORIES array
- `components/CategorySection.tsx` - 6 hardcoded categories
- `app/products/ProductsPageClient.tsx` - Uses CATEGORIES from lib

**Required Changes:**

Create a categories hook:
```typescript
// hooks/useCategories.ts
export function useCategories() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchCategories() {
      const result = await getCategories();
      if (result.success) {
        setCategories(result.data.categories);
      }
      setLoading(false);
    }
    fetchCategories();
  }, []);

  return { categories, loading };
}
```

**Server Action:**
- `getCategories()` - `/app/actions/products.ts`

**Update Components:**
```typescript
// In CategorySection.tsx
const { categories } = useCategories();

// In ProductsPageClient.tsx
const { categories } = useCategories();
const filters = ['All', ...categories.map(c => c.name)];
```

---

## Low Priority Features

### 🟢 10. Product Reviews System

**Current State:** Reviews are embedded in mock PRODUCTS data.

**File:** `app/product/[id]/ProductDetailClient.tsx`
- Displays product.reviews from mock data

**Required Changes:**

1. **Display Reviews:**
```typescript
const [reviews, setReviews] = useState<Review[]>([]);

useEffect(() => {
  async function fetchReviews() {
    const result = await getProductReviews(productId, { page: 1, limit: 10 });
    if (result.success) {
      setReviews(result.data.reviews);
    }
  }
  fetchReviews();
}, [productId]);
```

2. **Add Review Form:**
```typescript
async function handleSubmitReview(data) {
  const result = await createReview({
    productId,
    rating: data.rating,
    title: data.title,
    comment: data.comment,
  });

  if (result.success) {
    // Refresh reviews
    fetchReviews();
  }
}
```

3. **User Reviews Page:**
```typescript
// In ProfileClient.tsx - add new tab for user reviews
const result = await getMyReviews({ page: 1, limit: 20 });
```

**Server Actions Available:**
- `getProductReviews(productId, filters?)` - `/app/actions/reviews.ts`
- `createReview(data)` - `/app/actions/reviews.ts`
- `getMyReviews(filters?)` - `/app/actions/reviews.ts`
- `updateReview(id, data)` - `/app/actions/reviews.ts`
- `deleteReview(id)` - `/app/actions/reviews.ts`

**Features to Add:**
- Review pagination
- Filter by rating
- Sort by helpful/recent
- Mark review as helpful
- Admin review moderation

---

### 🟢 11. Admin Dashboard

**Current State:** Admin server actions exist but no UI implemented.

**Server Actions Available in `/app/actions/admin.ts`:**
- `getDashboardStats()` - Dashboard overview
- `getAllOrders()` - Order management
- `updateOrderStatus()` - Update order status
- `getUsers()` - User management
- `updateUserRole()` - Change user roles
- `updateUserStatus()` - Activate/deactivate users
- `generateSalesReport()` - Sales analytics
- `generateInventoryReport()` - Stock reports
- `generateCustomerReport()` - Customer analytics
- `getLowStockProducts()` - Inventory alerts
- `updateReviewApproval()` - Review moderation

**Required Implementation:**

**Pages to Create:**
1. `/app/admin/dashboard/page.tsx` - Overview stats
2. `/app/admin/orders/page.tsx` - Order management
3. `/app/admin/products/page.tsx` - Product management
4. `/app/admin/users/page.tsx` - User management
5. `/app/admin/reports/page.tsx` - Analytics reports

**Note:** Admin features have LOW priority as they don't affect customer-facing functionality.

---

## Implementation Checklist

### Phase 1: Core E-commerce (High Priority)

- [ ] **Products**
  - [ ] Update FeaturedSection to use `getFeaturedProducts()`
  - [ ] Update NewArrivals to use `getNewArrivals()`
  - [ ] Update ProductsPageClient to use `getProducts()`
  - [ ] Update product detail page to use `getProductById()`
  - [ ] Update search in Header to use `searchProducts()`
  - [ ] Update CategorySection to use `getCategories()`

- [ ] **Cart**
  - [ ] Create `useCart()` hook with auth detection
  - [ ] Update cart operations to sync with backend
  - [ ] Implement cart merge on login
  - [ ] Add cart validation before checkout
  - [ ] Update AddToCartButton with backend sync

- [ ] **Orders**
  - [ ] Update OrdersTab to fetch real orders
  - [ ] Verify checkout calls `placeOrder()`
  - [ ] Implement order confirmation page
  - [ ] Add order cancellation functionality

- [ ] **Checkout**
  - [ ] Verify full checkout integration
  - [ ] Add address selection from saved addresses
  - [ ] Implement payment method handling
  - [ ] Add order summary validation

### Phase 2: User Experience (Medium Priority)

- [ ] **Profile**
  - [ ] Fetch real user profile data
  - [ ] Implement profile update functionality
  - [ ] Add password change functionality
  - [ ] Implement address management CRUD

- [ ] **Wishlist**
  - [ ] Create backend wishlist endpoints (backend task)
  - [ ] Create frontend wishlist actions
  - [ ] Update WishListButton with backend sync
  - [ ] Sync wishlist on login

- [ ] **Auth Enhancement**
  - [ ] Auto-login after registration
  - [ ] Improve session timeout handling
  - [ ] Implement remember me duration

- [ ] **Categories**
  - [ ] Create useCategories hook
  - [ ] Update all components to use dynamic categories

### Phase 3: Feature Enhancements (Low Priority)

- [ ] **Reviews**
  - [ ] Fetch reviews dynamically
  - [ ] Add review submission form
  - [ ] Implement review pagination
  - [ ] Add user reviews page in profile

- [ ] **Admin Dashboard**
  - [ ] Create admin layout
  - [ ] Implement dashboard overview
  - [ ] Build order management UI
  - [ ] Build user management UI
  - [ ] Add analytics reports

---

## Dependencies

### External Dependencies

All server actions are already implemented in `/app/actions/`:
- ✅ `products.ts` - Complete
- ✅ `cart.ts` - Complete
- ✅ `orders.ts` - Complete
- ✅ `reviews.ts` - Complete
- ✅ `user.ts` - Complete
- ✅ `auth.ts` - Complete
- ✅ `admin.ts` - Complete

### Backend Dependencies

- ✅ Backend API running at `http://localhost:5000/api/v1`
- ✅ All endpoints documented in backend `/spec` folder
- ❌ Wishlist endpoints - **Need to be created**

### Frontend Dependencies

- ✅ Next.js 16 with App Router
- ✅ TypeScript types in `/types/api.ts`
- ✅ API client utility in `/lib/api-client.ts`
- ✅ Authentication sync in `/components/AuthSync.tsx`

---

## Testing Strategy

### For Each Feature Implementation:

1. **Unit Tests** (Optional but recommended)
   - Test server action calls
   - Test error handling
   - Test loading states

2. **Integration Tests**
   - Test complete user flows
   - Test with real backend
   - Test error scenarios

3. **Manual Testing Checklist**
   - [ ] Feature works with real data
   - [ ] Loading states display correctly
   - [ ] Error messages are user-friendly
   - [ ] Success feedback is clear
   - [ ] Works on mobile and desktop
   - [ ] Handles backend errors gracefully

---

## Progress Tracking

**Last Updated:** June 11, 2026

| Feature Area | Status | Completion | Notes |
|-------------|--------|------------|-------|
| Authentication | ✅ Complete | 100% | Login, register, logout working |
| Product Catalog | ❌ Not Started | 0% | Still using mock PRODUCTS |
| Shopping Cart | ❌ Not Started | 0% | Local storage only |
| Orders | ❌ Not Started | 0% | Using MOCK_ORDERS |
| Checkout | ⚠️ Needs Verification | 50% | Verify placeOrder() integration |
| User Profile | ❌ Not Started | 0% | Hardcoded profile |
| Wishlist | ❌ Not Started | 0% | Local storage only |
| Reviews | ❌ Not Started | 0% | Embedded in mock data |
| Admin Dashboard | ❌ Not Started | 0% | No UI yet |

**Overall Progress:** 10% Complete (Auth only)

---

## Estimated Effort

Based on the analysis:

| Priority | Features | Estimated Time | Developer Days |
|----------|----------|----------------|----------------|
| High | Products, Cart, Orders, Checkout | 20-30 hours | 3-4 days |
| Medium | Profile, Wishlist, Categories, Auth | 12-16 hours | 2 days |
| Low | Reviews, Admin Dashboard | 16-24 hours | 2-3 days |
| **Total** | | **48-70 hours** | **7-9 days** |

*Note: Estimates assume one developer working full-time*

---

## Next Steps

**Recommended Implementation Order:**

1. **Day 1-2: Product System**
   - Update all product-related components
   - Most components already exist, just need to swap data source
   - Highest ROI as it affects entire site

2. **Day 2-3: Cart & Checkout**
   - Critical for revenue
   - Implement cart synchronization
   - Verify/complete checkout flow

3. **Day 3-4: Orders**
   - Connect order history
   - Test complete purchase flow end-to-end

4. **Day 5-6: User Profile & Wishlist**
   - Improve user experience
   - Requires backend wishlist implementation first

5. **Day 7-9: Reviews & Admin**
   - Nice-to-have features
   - Can be done incrementally

---

## Support & Resources

**Documentation:**
- API Integration Guide: `/API_INTEGRATION_GUIDE.md`
- Quick API Reference: `/QUICK_API_REFERENCE.md`
- Auth Sync Implementation: `/AUTH_SYNC_IMPLEMENTATION.md`

**Backend API Documentation:**
- API Specs: `/ibd-backend/spec/` folder
- Frontend API Guide: `/ibd-backend/FRONTEND_API_GUIDE.md`

**Server Actions Location:**
- All server actions: `/app/actions/` directory

---

**Document Version:** 1.0
**Maintained By:** Development Team
**Review Schedule:** Update after each feature completion
