# Spec 015: Checkout Flow Security Fixes

**Status:** ✅ IMPLEMENTED & TESTED  
**Priority:** CRITICAL  
**Implementation Date:** 2026-08-03 to 2026-08-04  
**Related Frontend Spec:** 030-checkout-security-integration.md

## Overview
Critical security vulnerabilities in the checkout flow that allow price manipulation, race conditions, and CSRF attacks. This spec addresses the most severe security issues identified in code review.

## Implementation Summary

✅ **Promo Code System** - Backend-validated with usage limits, date ranges, per-user limits  
✅ **Order Total Validation** - Backend recalculates and verifies all totals  
✅ **Stock Race Conditions** - Fixed with atomic operations  
✅ **CSRF Protection** - Implemented for guest checkout  
✅ **Admin UI** - Full CRUD management for promo codes (frontend)  
✅ **Shipping Methods** - Dynamic loading from database

## Problems Identified

### 1. Promo Code Client-Side Validation (CRITICAL)
**Current State:**
- Promo codes validated and applied entirely in frontend
- Discount calculated client-side only
- No backend verification of promo codes
- Users can manipulate discount values via DevTools or API calls

**Risk:** Direct revenue loss from unauthorized discounts

### 2. Total Price Not Validated (CRITICAL)
**Current State:**
- Frontend calculates: `subtotal + shipping - discount = total`
- Backend only calculates: `subtotal` from items
- No validation of shipping cost or discount
- Backend trusts frontend-calculated values

**Risk:** Users can manipulate final price via API calls

### 3. Stock Race Condition (CRITICAL)
**Current State:**
```typescript
// Step 1: Check stock
if (variant.stockQuantity < item.quantity) {
  throw new BadRequestError('Insufficient stock');
}
// Step 2: Create order
const order = await tx.order.create({...});
// Step 3: Decrement stock
await tx.productVariant.update({
  data: { stockQuantity: { decrement: item.quantity } }
});
```

**Risk:** Concurrent orders can oversell inventory between check and decrement

### 4. Missing CSRF Protection (HIGH)
**Current State:**
- No CSRF tokens on order creation
- Guest checkout vulnerable to CSRF attacks

**Risk:** Attackers can trick users into placing unwanted orders

## Proposed Solutions

### Solution 1: Backend Promo Code Validation

#### Database Schema
```prisma
model PromoCode {
  id              String    @id @default(cuid())
  code            String    @unique
  discountType    DiscountType // PERCENTAGE, FIXED_AMOUNT
  discountValue   Decimal   @db.Decimal(10, 2)
  minOrderValue   Decimal?  @db.Decimal(10, 2)
  maxDiscount     Decimal?  @db.Decimal(10, 2)
  usageLimit      Int?      // Total uses allowed
  usageCount      Int       @default(0)
  perUserLimit    Int?      // Uses per user
  startDate       DateTime
  endDate         DateTime
  isActive        Boolean   @default(true)
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt
  
  orders          Order[]
  
  @@index([code, isActive])
  @@map("promo_codes")
}

model Order {
  // ... existing fields
  promoCodeId     String?
  promoCode       PromoCode? @relation(fields: [promoCodeId], references: [id])
  discountAmount  Decimal    @default(0) @db.Decimal(10, 2)
}
```

#### API Endpoints
```typescript
// Validate promo code (before checkout)
POST /api/v1/promo-codes/validate
Body: {
  code: string
  subtotal: number
}
Response: {
  valid: boolean
  discountType: "PERCENTAGE" | "FIXED_AMOUNT"
  discountValue: number
  discountAmount: number
  message?: string
}

// Applied during order creation
POST /api/v1/orders
Body: {
  // ... existing fields
  promoCode?: string
}
```

#### Implementation
```typescript
// services/promoCode.service.ts
export const validatePromoCode = async (
  code: string,
  subtotal: number,
  userId?: string
): Promise<PromoCodeValidation> => {
  const promo = await prisma.promoCode.findUnique({
    where: { code: code.toUpperCase(), isActive: true },
  });

  if (!promo) {
    return { valid: false, message: 'Invalid promo code' };
  }

  // Check date validity
  const now = new Date();
  if (now < promo.startDate || now > promo.endDate) {
    return { valid: false, message: 'Promo code expired' };
  }

  // Check usage limits
  if (promo.usageLimit && promo.usageCount >= promo.usageLimit) {
    return { valid: false, message: 'Promo code limit reached' };
  }

  // Check per-user limit
  if (userId && promo.perUserLimit) {
    const userUsage = await prisma.order.count({
      where: { userId, promoCodeId: promo.id },
    });
    if (userUsage >= promo.perUserLimit) {
      return { valid: false, message: 'You have already used this code' };
    }
  }

  // Check minimum order value
  if (promo.minOrderValue && subtotal < Number(promo.minOrderValue)) {
    return {
      valid: false,
      message: `Minimum order value Rs. ${promo.minOrderValue} required`,
    };
  }

  // Calculate discount
  let discountAmount = 0;
  if (promo.discountType === 'PERCENTAGE') {
    discountAmount = (subtotal * Number(promo.discountValue)) / 100;
    if (promo.maxDiscount) {
      discountAmount = Math.min(discountAmount, Number(promo.maxDiscount));
    }
  } else {
    discountAmount = Math.min(Number(promo.discountValue), subtotal);
  }

  return {
    valid: true,
    promoCodeId: promo.id,
    discountType: promo.discountType,
    discountValue: Number(promo.discountValue),
    discountAmount: Math.round(discountAmount),
  };
};
```

### Solution 2: Backend Total Validation

#### Database Schema
```prisma
model ShippingMethod {
  id              String    @id @default(cuid())
  name            String
  code            String    @unique // standard, express, overnight
  description     String?
  duration        String    // "5-7 business days"
  baseCost        Decimal   @db.Decimal(10, 2)
  isActive        Boolean   @default(true)
  displayOrder    Int       @default(0)
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt
  
  orders          Order[]
  
  @@index([isActive, displayOrder])
  @@map("shipping_methods")
}

model Order {
  // ... existing fields
  shippingMethodId String?
  shippingMethod   ShippingMethod? @relation(fields: [shippingMethodId], references: [id])
  shippingCost     Decimal         @default(0) @db.Decimal(10, 2)
  discountAmount   Decimal         @default(0) @db.Decimal(10, 2)
  tax              Decimal         @default(0) @db.Decimal(10, 2)
}
```

#### Order Creation Flow
```typescript
// order.service.ts - createOrder
export const createOrder = async (data: CreateOrderData, userId?: string) => {
  // 1. Validate and calculate subtotal from items
  let subtotal = 0;
  const orderItems = await validateAndPrepareItems(data, userId);
  subtotal = orderItems.reduce((sum, item) => sum + item.totalPrice, 0);

  // 2. Validate and get shipping cost
  let shippingCost = 0;
  let shippingMethodId = null;
  if (data.shippingMethodId) {
    const shippingMethod = await prisma.shippingMethod.findUnique({
      where: { id: data.shippingMethodId, isActive: true },
    });
    if (!shippingMethod) {
      throw new BadRequestError('Invalid shipping method');
    }
    shippingCost = Number(shippingMethod.baseCost);
    shippingMethodId = shippingMethod.id;
  }

  // 3. Validate and calculate discount
  let discountAmount = 0;
  let promoCodeId = null;
  if (data.promoCode) {
    const promoValidation = await validatePromoCode(
      data.promoCode,
      subtotal,
      userId
    );
    if (!promoValidation.valid) {
      throw new BadRequestError(promoValidation.message || 'Invalid promo code');
    }
    discountAmount = promoValidation.discountAmount;
    promoCodeId = promoValidation.promoCodeId;
  }

  // 4. Calculate final total
  const calculatedTotal = subtotal + shippingCost - discountAmount;

  // 5. Verify against expected total (if provided)
  if (data.expectedTotal !== undefined) {
    if (Math.abs(calculatedTotal - data.expectedTotal) > 0.01) {
      throw new BadRequestError(
        'Price mismatch detected. Please refresh your cart and try again.'
      );
    }
  }

  // 6. Create order with validated totals
  const order = await prisma.$transaction(async (tx) => {
    const newOrder = await tx.order.create({
      data: {
        userId,
        subtotal,
        shippingCost,
        discountAmount,
        tax: 0,
        total: calculatedTotal,
        shippingMethodId,
        promoCodeId,
        // ... other fields
        items: {
          create: orderItems,
        },
      },
    });

    // Increment promo code usage
    if (promoCodeId) {
      await tx.promoCode.update({
        where: { id: promoCodeId },
        data: { usageCount: { increment: 1 } },
      });
    }

    // ... stock decrement

    return newOrder;
  });

  return order;
};
```

### Solution 3: Atomic Stock Management

#### Implementation with Pessimistic Locking
```typescript
// order.service.ts
const validateAndPrepareItems = async (
  data: CreateOrderData,
  userId?: string
) => {
  const orderItems: OrderItem[] = [];
  const items = userId ? await getCartItems(userId) : data.items!;

  for (const item of items) {
    // Use FOR UPDATE lock in transaction
    const product = await prisma.$queryRaw<Product[]>`
      SELECT * FROM products 
      WHERE id = ${item.productId}
      FOR UPDATE
    `;

    if (!product[0] || !product[0].isActive) {
      throw new BadRequestError('Product not available');
    }

    let stockAvailable = product[0].stockQuantity;
    let price = product[0].price;
    let variantId = null;

    // Handle variants with locking
    if (item.variantId) {
      const variant = await prisma.$queryRaw<ProductVariant[]>`
        SELECT * FROM product_variants 
        WHERE id = ${item.variantId}
        FOR UPDATE
      `;

      if (!variant[0] || !variant[0].isActive) {
        throw new BadRequestError('Product variant not available');
      }

      stockAvailable = variant[0].stockQuantity;
      price = variant[0].price;
      variantId = variant[0].id;
    }

    // Check stock availability
    if (stockAvailable < item.quantity) {
      throw new BadRequestError(
        `Insufficient stock for "${product[0].name}". Only ${stockAvailable} available.`
      );
    }

    orderItems.push({
      productId: item.productId,
      variantId,
      quantity: item.quantity,
      unitPrice: Number(price),
      totalPrice: Number(price) * item.quantity,
      productName: product[0].name,
      sku: variantId ? variant[0].sku : product[0].sku,
    });
  }

  return orderItems;
};

// Atomic decrement in transaction
const decrementStock = async (tx: PrismaTransaction, orderItems: OrderItem[]) => {
  for (const item of orderItems) {
    if (item.variantId) {
      const result = await tx.productVariant.updateMany({
        where: {
          id: item.variantId,
          stockQuantity: { gte: item.quantity }, // Only update if stock available
        },
        data: {
          stockQuantity: { decrement: item.quantity },
        },
      });

      if (result.count === 0) {
        throw new BadRequestError(
          'Stock insufficient. Another order was placed simultaneously.'
        );
      }
    } else {
      const result = await tx.product.updateMany({
        where: {
          id: item.productId,
          stockQuantity: { gte: item.quantity },
        },
        data: {
          stockQuantity: { decrement: item.quantity },
        },
      });

      if (result.count === 0) {
        throw new BadRequestError(
          'Stock insufficient. Another order was placed simultaneously.'
        );
      }
    }
  }
};
```

### Solution 4: CSRF Protection

#### Implementation
```typescript
// Install csurf package
// npm install csurf cookie-parser

// middleware/csrf.middleware.ts
import csrf from 'csurf';
import cookieParser from 'cookie-parser';

export const csrfProtection = csrf({
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
  },
});

// Apply to app
app.use(cookieParser());
app.use(csrfProtection);

// Endpoint to get CSRF token
router.get('/csrf-token', (req, res) => {
  res.json({ csrfToken: req.csrfToken() });
});

// Apply to order routes
router.post('/orders', csrfProtection, optionalAuthenticate, ...);
```

## API Changes

### Request Schema Updates
```typescript
// validators/order.validator.ts
export const createOrderSchema = z.object({
  // ... existing fields
  shippingMethodId: z.string().min(1, 'Shipping method is required'),
  promoCode: z.string().optional(),
  expectedTotal: z.number().positive().optional(),
  _csrf: z.string().optional(), // CSRF token
});
```

### Response Format
```typescript
// Order creation response
{
  success: true,
  data: {
    id: string,
    orderNumber: string,
    subtotal: number,
    shippingCost: number,
    discountAmount: number,
    tax: number,
    total: number,
    // ... other fields
  }
}
```

## Migration Script

```typescript
// prisma/migrations/XXX_checkout_security_fixes.sql

-- Create promo_codes table
CREATE TABLE "promo_codes" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "discount_type" TEXT NOT NULL,
  "discount_value" DECIMAL(10,2) NOT NULL,
  "min_order_value" DECIMAL(10,2),
  "max_discount" DECIMAL(10,2),
  "usage_limit" INTEGER,
  "usage_count" INTEGER NOT NULL DEFAULT 0,
  "per_user_limit" INTEGER,
  "start_date" TIMESTAMP(3) NOT NULL,
  "end_date" TIMESTAMP(3) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "promo_codes_code_key" ON "promo_codes"("code");
CREATE INDEX "promo_codes_code_is_active_idx" ON "promo_codes"("code", "is_active");

-- Create shipping_methods table
CREATE TABLE "shipping_methods" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "description" TEXT,
  "duration" TEXT NOT NULL,
  "base_cost" DECIMAL(10,2) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "display_order" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "shipping_methods_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "shipping_methods_code_key" ON "shipping_methods"("code");
CREATE INDEX "shipping_methods_is_active_display_order_idx" ON "shipping_methods"("is_active", "display_order");

-- Add columns to orders table
ALTER TABLE "orders" ADD COLUMN "shipping_method_id" TEXT;
ALTER TABLE "orders" ADD COLUMN "shipping_cost" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN "discount_amount" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "orders" ADD COLUMN "promo_code_id" TEXT;
ALTER TABLE "orders" ADD COLUMN "tax" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- Add foreign keys
ALTER TABLE "orders" ADD CONSTRAINT "orders_shipping_method_id_fkey" 
  FOREIGN KEY ("shipping_method_id") REFERENCES "shipping_methods"("id") ON DELETE SET NULL;

ALTER TABLE "orders" ADD CONSTRAINT "orders_promo_code_id_fkey" 
  FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("id") ON DELETE SET NULL;

-- Seed shipping methods
INSERT INTO "shipping_methods" (id, name, code, duration, base_cost, display_order) VALUES
  (gen_random_uuid()::text, 'Standard Delivery', 'standard', '5-7 business days', 0, 1),
  (gen_random_uuid()::text, 'Express Delivery', 'express', '2-3 business days', 150, 2),
  (gen_random_uuid()::text, 'Overnight Delivery', 'overnight', 'Next business day', 350, 3);

-- Seed sample promo codes
INSERT INTO "promo_codes" (id, code, discount_type, discount_value, start_date, end_date, usage_limit) VALUES
  (gen_random_uuid()::text, 'IBD10', 'PERCENTAGE', 10, NOW(), NOW() + INTERVAL '1 year', 1000),
  (gen_random_uuid()::text, 'SAVE20', 'PERCENTAGE', 20, NOW(), NOW() + INTERVAL '1 year', 500),
  (gen_random_uuid()::text, 'WELCOME15', 'PERCENTAGE', 15, NOW(), NOW() + INTERVAL '1 year', NULL);
```

## Testing Requirements

### Unit Tests
1. Promo code validation logic
   - Valid code
   - Expired code
   - Usage limit reached
   - Per-user limit reached
   - Minimum order value not met
   - Discount calculation (percentage vs fixed)
   - Max discount cap

2. Order total calculation
   - Subtotal calculation
   - Shipping cost application
   - Discount application
   - Price mismatch detection

3. Stock management
   - Concurrent order simulation
   - Stock decrement atomicity
   - Insufficient stock handling

### Integration Tests
1. Order creation with promo code
2. Order creation with shipping method
3. Order creation with total verification
4. Concurrent orders for same product
5. CSRF token validation

### Load Tests
1. Concurrent order placement (100+ simultaneous)
2. Promo code validation under load
3. Stock decrement race condition testing

## Security Considerations

1. **Input Validation**
   - Sanitize promo codes (uppercase, alphanumeric only)
   - Validate shipping method IDs
   - Validate expected totals are positive numbers

2. **Rate Limiting**
   - Add rate limiting to promo validation endpoint (10 req/min per IP)
   - Existing order creation limits remain

3. **Logging**
   - Log all promo code applications with user ID
   - Log price mismatches for fraud detection
   - Log stock decrement failures

4. **CSRF**
   - Enable CSRF for all state-changing endpoints
   - Provide CSRF token endpoint for SPA

## Performance Considerations

1. **Database Indexes**
   - Index on `promo_codes.code` and `is_active`
   - Index on `shipping_methods.code` and `is_active`
   - Index on `orders.promo_code_id`

2. **Caching**
   - Cache active shipping methods (rarely change)
   - Cache active promo codes (invalidate on update)

3. **Transaction Optimization**
   - Use read-committed isolation level
   - Keep transactions short
   - Use FOR UPDATE only when necessary

## Rollout Plan

1. **Phase 1: Database Migration**
   - Run migration to add tables and columns
   - Seed shipping methods and promo codes
   - No code changes yet (backward compatible)

2. **Phase 2: Backend Implementation**
   - Deploy promo code validation service
   - Deploy updated order creation logic
   - Update validators
   - Enable for 10% of traffic

3. **Phase 3: Frontend Integration**
   - Update frontend to use new APIs
   - Add CSRF token handling
   - Full rollout

4. **Phase 4: Cleanup**
   - Remove old promo code constants from frontend
   - Monitor for issues

## Success Metrics

1. **Security**
   - Zero price manipulation incidents
   - Zero oversold inventory incidents
   - CSRF attack prevention

2. **Performance**
   - Order creation latency < 500ms (p95)
   - No increase in failed orders due to race conditions

3. **Business**
   - Promo code usage tracking accurate
   - Discount amounts match expectations
   - Shipping costs correctly applied

## Documentation Updates

- API documentation for new endpoints
- Admin guide for managing promo codes
- Developer guide for order creation flow
- Migration guide for existing orders
