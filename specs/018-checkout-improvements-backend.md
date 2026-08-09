# Spec 018: Checkout Improvements - Backend Support

**Status:** Pending  
**Priority:** High  
**Dependencies:** Spec 017 (Checkout Code Quality)

## Overview

Backend API endpoints and logic to support frontend checkout flow improvements including email availability checks, real-time stock validation, and enhanced error handling.

## Problem Statement

Current backend lacks endpoints needed for proactive validation during checkout:
1. No email availability check for guest account creation
2. No real-time stock check endpoint for add-to-cart validation
3. Limited error codes for frontend error recovery

## Goals

1. Prevent duplicate email errors at final order submission
2. Enable real-time stock validation at add-to-cart
3. Provide detailed error codes for frontend error recovery
4. Maintain performance with caching and rate limiting

## Scope

### In Scope
- Email availability check endpoint
- Product stock check endpoint
- Enhanced error codes and messages
- Rate limiting for new endpoints
- Response caching for stock checks

### Out of Scope
- Inventory management system integration
- Real-time stock webhooks
- Email verification flow
- Address validation service

## Technical Design

### 1. Email Availability Check Endpoint

**Endpoint:** `POST /api/v1/auth/check-email`

**Purpose:** Check if email is already registered before guest account creation

**Request:**
```typescript
{
  email: string; // Required, must be valid email format
}
```

**Response:**
```typescript
{
  success: boolean;
  data: {
    available: boolean;
    message?: string;
  };
}
```

**Implementation:**

```typescript
// src/controllers/auth.controller.ts
export const checkEmailAvailability = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { email } = req.body;

    // Normalize email (lowercase, trim)
    const normalizedEmail = email.toLowerCase().trim();

    // Check if user exists
    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true }, // Only select ID for performance
    });

    const available = !existingUser;

    sendSuccess(res, {
      available,
      message: available 
        ? 'Email is available' 
        : 'This email is already registered',
    });
  } catch (error) {
    next(error);
  }
};
```

**Validation:**
```typescript
// src/validators/auth.validator.ts
export const checkEmailSchema = z.object({
  email: z.string().email('Invalid email format').max(255),
});
```

**Route:**
```typescript
// src/routes/auth.routes.ts
router.post(
  '/auth/check-email',
  emailCheckRateLimiter,  // 10 requests per minute per IP
  validateBody(checkEmailSchema),
  authController.checkEmailAvailability
);
```

**Rate Limiting:**
```typescript
// src/middleware/rateLimiter.ts
export const emailCheckRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 10, // 10 requests per minute per IP
  message: 'Too many email checks. Please try again later.',
  standardHeaders: true,
  legacyHeaders: false,
});
```

**Security Considerations:**
- Rate limiting prevents email enumeration attacks
- No timing attacks (always return same response time)
- Only returns boolean, no user details
- Logs suspicious patterns (>100 different emails from same IP)

### 2. Stock Check Endpoint

**Endpoint:** `GET /api/v1/products/:productId/stock`

**Purpose:** Real-time stock availability for add-to-cart validation

**Request:**
```typescript
// URL params
productId: string;

// Optional query params
variantId?: string;
```

**Response:**
```typescript
{
  success: boolean;
  data: {
    productId: string;
    variantId?: string;
    available: number;
    inStock: boolean;
    lowStock: boolean; // true if available <= 5
    reserved: number; // Items in pending orders
  };
}
```

**Implementation:**

```typescript
// src/controllers/product.controller.ts
export const getStockAvailability = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const { productId } = req.params;
    const { variantId } = req.query;

    let stockData;

    if (variantId) {
      // Check variant stock
      const variant = await prisma.productVariant.findUnique({
        where: { id: variantId as string },
        select: {
          stockQuantity: true,
          isActive: true,
        },
      });

      if (!variant) {
        throw new NotFoundError('Product variant not found');
      }

      stockData = {
        available: variant.isActive ? variant.stockQuantity : 0,
        inStock: variant.isActive && variant.stockQuantity > 0,
      };
    } else {
      // Check product stock
      const product = await prisma.product.findUnique({
        where: { id: productId },
        select: {
          stockQuantity: true,
          isActive: true,
        },
      });

      if (!product) {
        throw new NotFoundError('Product not found');
      }

      stockData = {
        available: product.isActive ? product.stockQuantity : 0,
        inStock: product.isActive && product.stockQuantity > 0,
      };
    }

    // Calculate reserved stock (items in pending/confirmed orders)
    const reserved = await prisma.orderItem.aggregate({
      where: {
        productId,
        ...(variantId && { variantId: variantId as string }),
        order: {
          status: {
            in: ['PENDING', 'CONFIRMED', 'PROCESSING'],
          },
        },
      },
      _sum: {
        quantity: true,
      },
    });

    const reservedCount = reserved._sum.quantity || 0;
    const actualAvailable = Math.max(0, stockData.available - reservedCount);

    sendSuccess(res, {
      productId,
      variantId: variantId as string | undefined,
      available: actualAvailable,
      inStock: actualAvailable > 0,
      lowStock: actualAvailable > 0 && actualAvailable <= 5,
      reserved: reservedCount,
    });
  } catch (error) {
    next(error);
  }
};
```

**Route:**
```typescript
// src/routes/product.routes.ts
router.get(
  '/products/:productId/stock',
  stockCheckRateLimiter, // 30 requests per minute per IP
  productController.getStockAvailability
);
```

**Caching:**
```typescript
// Cache stock checks for 30 seconds using in-memory cache
const stockCache = new Map<string, { data: any; expiry: number }>();

const getCachedStock = (key: string) => {
  const cached = stockCache.get(key);
  if (cached && cached.expiry > Date.now()) {
    return cached.data;
  }
  stockCache.delete(key);
  return null;
};

const setCachedStock = (key: string, data: any, ttl: number = 30000) => {
  stockCache.set(key, {
    data,
    expiry: Date.now() + ttl,
  });
};

// In controller:
const cacheKey = `stock:${productId}:${variantId || 'default'}`;
const cached = getCachedStock(cacheKey);
if (cached) {
  return sendSuccess(res, cached);
}

// ... fetch stock data ...

setCachedStock(cacheKey, stockData);
```

**Rate Limiting:**
```typescript
export const stockCheckRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 30, // 30 requests per minute per IP
  message: 'Too many stock checks. Please slow down.',
});
```

### 3. Enhanced Error Codes

**Error Code Mapping:**

```typescript
// src/utils/errors.ts
export const ErrorCodes = {
  // Validation Errors
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  INVALID_INPUT: 'INVALID_INPUT',
  
  // Stock Errors
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  PRODUCT_UNAVAILABLE: 'PRODUCT_UNAVAILABLE',
  VARIANT_UNAVAILABLE: 'VARIANT_UNAVAILABLE',
  
  // Cart Errors
  CART_EMPTY: 'CART_EMPTY',
  CART_ITEM_NOT_FOUND: 'CART_ITEM_NOT_FOUND',
  
  // Order Errors
  PRICE_MISMATCH: 'PRICE_MISMATCH',
  ORDER_NOT_FOUND: 'ORDER_NOT_FOUND',
  ORDER_ALREADY_CANCELLED: 'ORDER_ALREADY_CANCELLED',
  
  // Promo Code Errors
  PROMO_CODE_INVALID: 'PROMO_CODE_INVALID',
  PROMO_CODE_EXPIRED: 'PROMO_CODE_EXPIRED',
  PROMO_CODE_USAGE_LIMIT: 'PROMO_CODE_USAGE_LIMIT',
  PROMO_CODE_MIN_ORDER: 'PROMO_CODE_MIN_ORDER',
  
  // Auth Errors
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  EMAIL_ALREADY_EXISTS: 'EMAIL_ALREADY_EXISTS',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  
  // CSRF Errors
  CSRF_TOKEN_MISSING: 'CSRF_TOKEN_MISSING',
  CSRF_TOKEN_INVALID: 'CSRF_TOKEN_INVALID',
  CSRF_TOKEN_MISMATCH: 'CSRF_TOKEN_MISMATCH',
  
  // Generic Errors
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  BAD_REQUEST: 'BAD_REQUEST',
} as const;

export type ErrorCode = typeof ErrorCodes[keyof typeof ErrorCodes];
```

**Error Response Format:**
```typescript
interface ErrorResponse {
  success: false;
  message: string;
  error: {
    code: ErrorCode;
    details?: Record<string, any>;
    field?: string; // Field that caused error (for validation)
  };
}
```

**Usage in Controllers:**
```typescript
// Example: Stock error with code
if (stockAvailable < requestedQuantity) {
  throw new BadRequestError('Insufficient stock', {
    code: ErrorCodes.INSUFFICIENT_STOCK,
    details: {
      available: stockAvailable,
      requested: requestedQuantity,
      productId,
    },
  });
}

// Example: Promo code error with code
if (promoCode.expiresAt < new Date()) {
  throw new BadRequestError('Promo code has expired', {
    code: ErrorCodes.PROMO_CODE_EXPIRED,
    details: {
      code: promoCode.code,
      expiredAt: promoCode.expiresAt.toISOString(),
    },
  });
}
```

### 4. Database Optimizations

**Index for Email Lookups:**
```prisma
// schema.prisma
model User {
  id            String   @id @default(cuid())
  email         String   @unique // Already indexed
  // ...
  
  @@index([email]) // Explicit index for faster lookups
}
```

**Index for Stock Calculations:**
```prisma
model OrderItem {
  id          String  @id @default(cuid())
  orderId     String
  productId   String
  variantId   String?
  quantity    Int
  
  order       Order   @relation(fields: [orderId], references: [id])
  product     Product @relation(fields: [productId], references: [id])
  
  @@index([productId, variantId]) // For stock reservation queries
  @@index([orderId]) // For order lookups
}

model Order {
  id        String      @id @default(cuid())
  status    OrderStatus
  createdAt DateTime    @default(now())
  
  @@index([status, createdAt]) // For pending order queries
}
```

## Performance Considerations

### Email Check
- **Query Time:** ~5ms (indexed lookup)
- **Cache:** Not cached (prevent stale data)
- **Rate Limit:** 10 req/min per IP
- **Response Size:** ~100 bytes

### Stock Check
- **Query Time:** ~10-15ms (with aggregation)
- **Cache:** 30 seconds in-memory
- **Rate Limit:** 30 req/min per IP
- **Response Size:** ~200 bytes

### Cache Eviction
- Stock cache cleared on:
  - Order creation (relevant product/variant)
  - Stock quantity update
  - Product deactivation

```typescript
// src/services/order.service.ts
// After order creation
stockCache.delete(`stock:${item.productId}:${item.variantId || 'default'}`);
```

## Security Considerations

### Email Enumeration Prevention
1. **Rate Limiting:** Max 10 checks/minute per IP
2. **Consistent Timing:** Always wait same time before response
3. **Logging:** Log IPs checking >100 different emails
4. **No User Data:** Only return boolean, never user details

### Stock Check Abuse Prevention
1. **Rate Limiting:** Max 30 checks/minute per IP
2. **Caching:** Reduce database load
3. **Public Endpoint:** No auth required, but monitored
4. **Aggregation Limits:** Query optimization prevents slowdowns

## Testing Requirements

### Unit Tests

```typescript
// __tests__/auth.controller.test.ts
describe('checkEmailAvailability', () => {
  it('returns available for non-existent email', async () => {
    const response = await request(app)
      .post('/api/v1/auth/check-email')
      .send({ email: 'new@example.com' });
    
    expect(response.status).toBe(200);
    expect(response.body.data.available).toBe(true);
  });

  it('returns unavailable for existing email', async () => {
    await createUser({ email: 'exists@example.com' });
    
    const response = await request(app)
      .post('/api/v1/auth/check-email')
      .send({ email: 'exists@example.com' });
    
    expect(response.status).toBe(200);
    expect(response.body.data.available).toBe(false);
  });

  it('normalizes email case', async () => {
    await createUser({ email: 'test@example.com' });
    
    const response = await request(app)
      .post('/api/v1/auth/check-email')
      .send({ email: 'TEST@EXAMPLE.COM' });
    
    expect(response.body.data.available).toBe(false);
  });

  it('rate limits excessive requests', async () => {
    // Make 11 requests (limit is 10)
    const requests = Array(11).fill(null).map((_, i) =>
      request(app)
        .post('/api/v1/auth/check-email')
        .send({ email: `test${i}@example.com` })
    );
    
    const responses = await Promise.all(requests);
    const lastResponse = responses[responses.length - 1];
    
    expect(lastResponse.status).toBe(429);
  });
});

// __tests__/product.controller.test.ts
describe('getStockAvailability', () => {
  it('returns correct stock for product', async () => {
    const product = await createProduct({ stockQuantity: 10 });
    
    const response = await request(app)
      .get(`/api/v1/products/${product.id}/stock`);
    
    expect(response.status).toBe(200);
    expect(response.body.data.available).toBe(10);
    expect(response.body.data.inStock).toBe(true);
    expect(response.body.data.lowStock).toBe(false);
  });

  it('accounts for reserved stock in pending orders', async () => {
    const product = await createProduct({ stockQuantity: 10 });
    await createOrder({
      items: [{ productId: product.id, quantity: 3 }],
      status: 'PENDING',
    });
    
    const response = await request(app)
      .get(`/api/v1/products/${product.id}/stock`);
    
    expect(response.body.data.available).toBe(7); // 10 - 3
    expect(response.body.data.reserved).toBe(3);
  });

  it('marks as low stock when <= 5', async () => {
    const product = await createProduct({ stockQuantity: 5 });
    
    const response = await request(app)
      .get(`/api/v1/products/${product.id}/stock`);
    
    expect(response.body.data.lowStock).toBe(true);
  });

  it('caches stock checks', async () => {
    const product = await createProduct({ stockQuantity: 10 });
    
    // First request
    const response1 = await request(app)
      .get(`/api/v1/products/${product.id}/stock`);
    
    // Update stock in database
    await updateProduct(product.id, { stockQuantity: 20 });
    
    // Second request (within cache window)
    const response2 = await request(app)
      .get(`/api/v1/products/${product.id}/stock`);
    
    // Should return cached value (10), not updated value (20)
    expect(response2.body.data.available).toBe(10);
  });
});
```

### Integration Tests

```typescript
describe('Checkout Flow with New Endpoints', () => {
  it('prevents guest checkout with existing email', async () => {
    await createUser({ email: 'test@example.com' });
    
    // Check email before checkout
    const emailCheck = await request(app)
      .post('/api/v1/auth/check-email')
      .send({ email: 'test@example.com' });
    
    expect(emailCheck.body.data.available).toBe(false);
    
    // Attempt guest checkout with createAccount
    const order = await request(app)
      .post('/api/v1/orders')
      .send({
        guestEmail: 'test@example.com',
        createAccount: true,
        password: 'password123',
        // ... other order data
      });
    
    expect(order.status).toBe(400);
    expect(order.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('validates stock before adding to cart', async () => {
    const product = await createProduct({ stockQuantity: 2 });
    
    // Check stock
    const stockCheck = await request(app)
      .get(`/api/v1/products/${product.id}/stock`);
    
    expect(stockCheck.body.data.available).toBe(2);
    
    // Try to add 3 items (more than available)
    const addToCart = await request(app)
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ productId: product.id, quantity: 3 });
    
    // Frontend should prevent this, but backend also validates
    expect(addToCart.status).toBe(400);
    expect(addToCart.body.error.code).toBe('INSUFFICIENT_STOCK');
  });
});
```

## Migration Plan

### Phase 1: Database Indexes (Deploy first)
```bash
npm run migrate:deploy
```

### Phase 2: Add New Endpoints (Deploy with feature flag)
```typescript
// Add endpoints but keep behind feature flag initially
if (process.env.ENABLE_PROACTIVE_VALIDATION === 'true') {
  router.post('/auth/check-email', ...);
  router.get('/products/:id/stock', ...);
}
```

### Phase 3: Enable for Testing (Internal only)
```bash
ENABLE_PROACTIVE_VALIDATION=true
```

### Phase 4: Production Rollout (Full enable)
```bash
ENABLE_PROACTIVE_VALIDATION=true
```

## Monitoring

### Metrics to Track
- Email check endpoint: requests/min, response time, error rate
- Stock check endpoint: requests/min, cache hit rate, response time
- Error code distribution: which codes are most common
- Rate limit hits: how often users hit limits

### Alerts
- Email check response time > 100ms
- Stock check response time > 200ms
- Cache hit rate < 80%
- Rate limit hits > 100/hour
- Error rate > 5%

## Documentation

### API Documentation

**Email Check:**
```markdown
## Check Email Availability

Check if an email address is already registered.

**Endpoint:** `POST /api/v1/auth/check-email`

**Rate Limit:** 10 requests per minute per IP

**Request Body:**
```json
{
  "email": "user@example.com"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "available": true,
    "message": "Email is available"
  }
}
```

**Stock Check:**
```markdown
## Get Stock Availability

Get real-time stock availability for a product or variant.

**Endpoint:** `GET /api/v1/products/:productId/stock`

**Query Parameters:**
- `variantId` (optional): Check specific variant stock

**Rate Limit:** 30 requests per minute per IP

**Cache:** 30 seconds

**Response:**
```json
{
  "success": true,
  "data": {
    "productId": "prod_123",
    "available": 15,
    "inStock": true,
    "lowStock": false,
    "reserved": 3
  }
}
```

## Dependencies

- Prisma ORM (already installed)
- express-rate-limit (already installed)
- No new packages required

## Notes

- All endpoints are backward compatible
- No breaking changes to existing APIs
- Feature can be enabled/disabled via environment variable
- Performance impact minimal due to caching and indexing
