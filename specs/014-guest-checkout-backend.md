# Guest Checkout Backend Implementation

**Spec Number:** 014  
**Created:** 2026-07-31  
**Status:** Implemented  
**Priority:** High  
**Related Frontend Spec:** [027-guest-checkout-system.md](../ibd-frontend/specs/027-guest-checkout-system.md)

---

## Overview

Backend implementation for guest checkout system allowing users to place orders without authentication. Includes optional account creation during checkout, guest order tracking, rate limiting, and honeypot protection.

---

## Database Schema Changes

### Order Model Updates

**File:** `prisma/schema.prisma`

```prisma
model Order {
  id               String        @id @default(cuid())
  orderNumber      String        @unique @default(cuid())
  userId           String?       // ← Made optional (was required)
  guestEmail       String?       // ← NEW: Guest order email
  guestPhone       String?       // ← NEW: Guest contact phone
  // ... rest unchanged
  
  user    User?   @relation(fields: [userId], references: [id])  // ← Made optional
  
  @@index([userId])
  @@index([guestEmail])  // ← NEW: Index for guest order lookup
  @@index([orderNumber])
  @@index([status])
  @@index([createdAt])
  @@map("orders")
}
```

**Changes:**
- `userId` made optional (nullable) for guest orders
- Added `guestEmail` for guest order tracking
- Added `guestPhone` for guest contact info
- Added index on `guestEmail` for efficient lookups
- Updated `user` relation to optional

**Migration:**
- Existing orders unaffected (userId remains populated)
- Prisma client regenerated with `npx prisma generate`
- Schema drift resolved for development

---

## API Endpoints

### 1. Create Order (Modified)

**Endpoint:** `POST /api/v1/orders`  
**Authentication:** Optional (supports both guest and authenticated users)  
**Rate Limit:** 10 orders per day per IP (guests only)

**Request Body:**
```typescript
{
  // Existing fields
  shippingAddress: {
    fullName: string,
    phoneNumber: string,
    addressLine1: string,
    addressLine2?: string,
    city: string,
    state: string,
    postalCode: string,
    country: string
  },
  billingAddress?: { ... },  // Same as shippingAddress
  paymentMethod: "COD" | "BANK_TRANSFER",
  notes?: string,
  sameAsShipping?: boolean,
  
  // NEW: Guest-specific fields
  guestEmail?: string,       // Required if not authenticated
  guestPhone?: string,       // Required if not authenticated
  guestFullName?: string,    // Required if not authenticated
  
  // NEW: Cart items for guests
  items?: [{                 // Required if not authenticated
    productId: string,
    variantId?: string,
    quantity: number
  }],
  
  // NEW: Optional account creation
  createAccount?: boolean,   // Default: false
  password?: string,         // Required if createAccount=true
  
  // NEW: Honeypot field
  _honeypot?: string         // Must be empty
}
```

**Validation:**
- If authenticated: uses cart from database, guest fields ignored
- If guest: `items[]`, `guestEmail`, `guestPhone`, `guestFullName` required
- If `createAccount=true`: `password` required (min 8 chars)
- Honeypot must be empty (blocks if filled)

**Response:** Standard order object

**Changes from Previous:**
- Changed from `authenticate` to `optionalAuthenticate` middleware
- Added `guestOrderCreationLimiter` rate limiting
- Honeypot validation at controller level

---

### 2. Track Guest Order (NEW)

**Endpoint:** `POST /api/v1/orders/track`  
**Authentication:** None (public endpoint)  
**Rate Limit:** 5 requests per IP per 15 minutes

**Request Body:**
```typescript
{
  email: string,        // Guest email or user email
  orderNumber: string   // Order number from confirmation
}
```

**Response:**
```typescript
{
  success: true,
  data: {
    id: string,
    orderNumber: string,
    status: OrderStatus,
    paymentMethod: PaymentMethod,
    items: [{
      id: string,
      productName: string,
      sku: string,
      quantity: number,
      unitPrice: number,
      totalPrice: number,
      product: {
        id: string,
        name: string,
        slug: string,
        images: [...]
      }
    }],
    shippingAddress: {...},
    subtotal: number,
    total: number,
    trackingNumber?: string,
    estimatedDelivery?: string,
    deliveredAt?: string,
    createdAt: string
  }
}
```

**Security:**
- Matches email with `order.guestEmail` OR `order.user.email`
- Returns sanitized order (no payment details, no admin notes)
- Rate limited to prevent enumeration attacks
- Returns 404 if email doesn't match

**Implementation:**
- Service: `trackGuestOrder(email, orderNumber)`
- Controller: `trackGuestOrder`
- Validator: `trackOrderSchema`
- Route: `POST /orders/track` with `guestOrderTrackingLimiter`

---

## Service Changes

### Order Service (`src/services/order.service.ts`)

#### `createOrder(data, userId?)`

**Signature Change:**
```typescript
// BEFORE
export const createOrder = async (userId: string, data: CreateOrderData)

// AFTER
export const createOrder = async (data: CreateOrderData, userId?: string)
```

**Logic Flow:**
1. Determine if guest (`!userId`)
2. **Guest Flow:**
   - Validate guest fields required
   - Validate cart items from `data.items[]`
   - Check stock for each product/variant
   - Calculate totals
3. **Authenticated Flow:**
   - Fetch cart from database
   - Validate stock
   - Calculate totals
4. **Optional Account Creation:**
   - If guest + `createAccount=true` + `password`:
     - Check email uniqueness
     - Hash password with bcrypt
     - Create new user
     - Link order to new user
     - Clear guestEmail/guestPhone
5. **Create Order:**
   - Set userId or guestEmail/guestPhone
   - Reduce product stock
   - Clear cart (auth users only)
   - Send confirmation emails

**Key Changes:**
- Supports both guest and authenticated flows
- Validates items from request body for guests
- Creates user account during checkout if requested
- Uses bcrypt for password hashing

---

#### `trackGuestOrder(email, orderNumber)` (NEW)

Returns sanitized order matching email + order number.

**Query Logic:**
```typescript
where: {
  orderNumber,
  OR: [
    { guestEmail: email },
    { user: { email } }  // Also matches converted orders
  ]
}
```

**Sanitization:**
- Excludes: `adminNotes`, `cancelReason`, payment details
- Includes: status, items, shipping address, tracking info

---

## Security Implementation

### 1. Honeypot Protection

**File:** `src/controllers/order.controller.ts`

```typescript
// First check in createOrder controller
if (req.body._honeypot) {
  logger.warn('[Security] Honeypot triggered', {
    ip: req.ip,
    userAgent: req.get('user-agent'),
    honeypotValue: req.body._honeypot,
  });
  return res.status(400).json({
    success: false,
    message: 'Invalid submission',
  });
}

delete req.body._honeypot;  // Clean before processing
```

**How it works:**
- Hidden field in frontend form
- Bots auto-fill all fields (including honeypot)
- Legitimate users never see or fill it
- Backend blocks if honeypot is filled
- Logs trigger for security monitoring

---

### 2. Rate Limiting

**File:** `src/middleware/rateLimiter.ts`

#### Guest Order Creation
```typescript
export const guestOrderCreationLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,  // 24 hours
  max: 10,                         // 10 orders per day per IP
  message: 'Order limit reached. Please try again tomorrow.',
  skip: (req) => !!req.user,      // Skip for authenticated users
});
```

#### Guest Order Tracking
```typescript
export const guestOrderTrackingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: 5,                     // 5 requests per window
  message: 'Too many order tracking attempts. Try again in 15 minutes.',
});
```

**Protection Against:**
- Spam order creation (10/day limit)
- Order enumeration attacks (5/15min tracking)
- Brute force attempts

---

### 3. Validation

**File:** `src/validators/order.validator.ts`

**New Fields:**
```typescript
export const createOrderSchema = z.object({
  // ... existing fields
  
  // Guest fields
  guestEmail: z.string().email().optional(),
  guestPhone: z.string().min(10).optional(),
  guestFullName: z.string().min(1).optional(),
  
  // Cart items
  items: z.array(z.object({
    productId: z.string().min(1),
    variantId: z.string().optional(),
    quantity: z.number().int().positive(),
  })).optional(),
  
  // Account creation
  createAccount: z.boolean().optional().default(false),
  password: z.string().min(8).optional(),
  
  // Honeypot
  _honeypot: z.string().optional(),
});
```

**Track Order Validator:**
```typescript
export const trackOrderSchema = z.object({
  email: z.string().email(),
  orderNumber: z.string().min(1),
});
```

---

## Backward Compatibility

### Authenticated Users
- **No changes** to existing auth checkout flow
- Cart still fetched from database
- Order creation works exactly as before
- All existing endpoints unchanged

### Existing Orders
- Schema migration is backward compatible
- `userId` still populated for all existing orders
- `guestEmail` and `guestPhone` are null for old orders
- No data migration needed

---

## Error Handling

### Guest Order Creation

| Error | HTTP | Message |
|-------|------|---------|
| Missing cart items | 400 | "Cart items are required for guest orders" |
| Missing guest info | 400 | "Guest contact information required" |
| Product unavailable | 400 | "Product not available" |
| Insufficient stock | 400 | "Insufficient stock for X. Only N available" |
| Email exists (createAccount) | 400 | "Email already registered. Please login instead." |
| Honeypot triggered | 400 | "Invalid submission" |
| Rate limit exceeded | 429 | "Order limit reached" |

### Guest Order Tracking

| Error | HTTP | Message |
|-------|------|---------|
| Email mismatch | 404 | "Order not found or email does not match" |
| Invalid order number | 404 | "Order not found or email does not match" |
| Rate limit exceeded | 429 | "Too many tracking attempts" |

---

## Testing Considerations

### Unit Tests Required
- [ ] Order service: `createOrder` with guest data
- [ ] Order service: `createOrder` with account creation
- [ ] Order service: `trackGuestOrder` valid email
- [ ] Order service: `trackGuestOrder` invalid email
- [ ] Validator: guest fields validation
- [ ] Validator: items array validation

### Integration Tests Required
- [ ] POST /orders as guest (valid)
- [ ] POST /orders as guest (missing fields)
- [ ] POST /orders with createAccount=true
- [ ] POST /orders with honeypot filled (should fail)
- [ ] POST /orders rate limit (11th request fails)
- [ ] POST /orders/track (valid)
- [ ] POST /orders/track (invalid email)
- [ ] POST /orders/track rate limit (6th request fails)
- [ ] POST /orders as authenticated (no regression)

### Manual Testing
- [ ] Guest can place order without login
- [ ] Guest order appears in admin panel
- [ ] Guest receives confirmation email
- [ ] Account creation during checkout works
- [ ] New account can login
- [ ] Order linked to new account
- [ ] Guest order tracking works
- [ ] Rate limits trigger correctly
- [ ] Honeypot blocks bot submissions
- [ ] Authenticated checkout still works

---

## Performance Considerations

### Database Queries
- New index on `guestEmail` for efficient lookups
- Existing userId index maintained
- No N+1 query issues

### Rate Limiting
- Uses in-memory store (express-rate-limit)
- Per-IP tracking
- Automatic cleanup after window expires

### Stock Validation
- Transaction-based stock updates
- Prevents race conditions
- Rolls back on failure

---

## Deployment Checklist

- [x] Schema updated
- [x] Prisma client generated
- [ ] Migration applied to production database
- [x] Rate limiter middleware created
- [x] Honeypot validation added
- [x] Guest order tracking endpoint added
- [x] All code changes committed
- [ ] API documentation updated
- [ ] Monitoring configured
- [ ] Error tracking setup

---

## Monitoring & Metrics

### Key Metrics to Track
- Guest vs authenticated order ratio
- Guest order conversion rate
- Account creation during checkout rate
- Honeypot trigger rate
- Rate limit hit rate
- Guest order tracking usage
- Average order value (guest vs auth)

### Logs to Monitor
- `[Security] Honeypot triggered` - bot attempts
- `New user account created during checkout` - conversions
- Rate limit 429 responses - potential abuse
- Failed order creations - error patterns

---

## Future Enhancements (Out of Scope)

- Post-purchase account creation via email link
- Guest order conversion to account
- Guest cart persistence to database
- SMS order tracking
- Multiple guest orders auto-link on registration

---

**Implementation Date:** 2026-07-31  
**Deployed:** Pending  
**Last Updated:** 2026-07-31

---

**End of Specification**
