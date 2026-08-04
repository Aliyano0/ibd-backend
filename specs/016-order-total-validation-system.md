# Spec 016: Order Total Validation & Shipping Management System

## Overview
This spec addresses the missing validation of order totals and hardcoded shipping options. Backend needs to validate all price components and manage shipping methods dynamically.

## Problems Identified

### 1. Shipping Options Hardcoded in Frontend
**Location:** `CheckoutClient.tsx:35-39`

**Current State:**
```typescript
const SHIPPING_OPTIONS = [
  { id: "standard",  label: "Standard Delivery", duration: "5–7 business days", price: 0 },
  { id: "express",   label: "Express Delivery",   duration: "2–3 business days", price: 150 },
  { id: "overnight", label: "Overnight Delivery", duration: "Next business day",  price: 350 },
];
```

**Issues:**
- Changes require frontend code deployment
- No admin control over shipping costs
- Cannot adjust pricing dynamically
- No regional pricing support
- Cannot temporarily disable shipping methods

### 2. Backend Doesn't Store Shipping Method Selection
**Location:** `order.service.ts:248`

**Current State:**
```typescript
notes: `Shipping: ${SHIPPING_OPTIONS.find(o => o.id === shippingId)?.label}`,
```

**Issues:**
- Shipping choice stored as plain text in notes
- Cannot query orders by shipping method
- Cannot generate shipping reports
- Lost structured data

### 3. No Order Total Verification
**Location:** `order.service.ts:214`, `CheckoutClient.tsx:129`

**Current State:**
- Frontend: `total = subtotal + shippingCost - discount`
- Backend: `total: subtotal` (no shipping or discount)
- No verification that they match

**Issues:**
- Users can manipulate total via API
- Price drift between frontend and backend
- No audit trail for price changes

### 4. Inconsistent Order Identifier Usage
**Location:** `CheckoutClient.tsx:273`, `order.service.ts:289`

**Current State:**
- Mixed use of `order.id` vs `order.orderNumber`
- Some APIs expect `id`, others expect `orderNumber`
- Success screen uses `orderNumber` but fetched via `id`

**Issues:**
- Confusion about which identifier to use
- Potential security issue (exposing sequential database IDs)
- Inconsistent customer experience

## Proposed Solutions

### Solution 1: Dynamic Shipping Methods Management

#### Database Schema (Already in Spec 015)
```prisma
model ShippingMethod {
  id              String    @id @default(cuid())
  name            String
  code            String    @unique
  description     String?
  duration        String
  baseCost        Decimal   @db.Decimal(10, 2)
  isActive        Boolean   @default(true)
  displayOrder    Int       @default(0)
  
  // Regional pricing support (future)
  regionalPricing ShippingRegionalPrice[]
  
  createdAt       DateTime  @default(now())
  updatedAt       DateTime  @updatedAt
  orders          Order[]
  
  @@index([isActive, displayOrder])
  @@map("shipping_methods")
}

// Future enhancement for regional pricing
model ShippingRegionalPrice {
  id                String          @id @default(cuid())
  shippingMethodId  String
  shippingMethod    ShippingMethod  @relation(fields: [shippingMethodId], references: [id], onDelete: Cascade)
  region            String          // "Karachi", "Lahore", "Rest of Pakistan"
  cost              Decimal         @db.Decimal(10, 2)
  
  @@unique([shippingMethodId, region])
  @@map("shipping_regional_prices")
}
```

#### API Endpoints

##### Get Active Shipping Methods
```typescript
GET /api/v1/shipping-methods
Response: {
  success: true,
  data: [
    {
      id: "clx...",
      code: "standard",
      name: "Standard Delivery",
      description: "Delivery within 5-7 business days",
      duration: "5-7 business days",
      baseCost: 0,
      displayOrder: 1
    },
    {
      id: "cly...",
      code: "express",
      name: "Express Delivery",
      description: "Delivery within 2-3 business days",
      duration: "2-3 business days",
      baseCost: 150,
      displayOrder: 2
    }
  ]
}
```

##### Admin: Manage Shipping Methods
```typescript
// List all (admin only)
GET /api/v1/admin/shipping-methods

// Create (admin only)
POST /api/v1/admin/shipping-methods
Body: {
  name: string,
  code: string,
  description?: string,
  duration: string,
  baseCost: number,
  displayOrder?: number
}

// Update (admin only)
PUT /api/v1/admin/shipping-methods/:id
Body: {
  name?: string,
  description?: string,
  duration?: string,
  baseCost?: number,
  isActive?: boolean,
  displayOrder?: number
}

// Delete (admin only)
DELETE /api/v1/admin/shipping-methods/:id
```

#### Service Implementation
```typescript
// services/shipping.service.ts
export const getActiveShippingMethods = async () => {
  return await prisma.shippingMethod.findMany({
    where: { isActive: true },
    orderBy: { displayOrder: 'asc' },
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      duration: true,
      baseCost: true,
      displayOrder: true,
    },
  });
};

export const getShippingMethodById = async (id: string) => {
  const method = await prisma.shippingMethod.findUnique({
    where: { id, isActive: true },
  });
  
  if (!method) {
    throw new NotFoundError('Shipping method not found');
  }
  
  return method;
};

export const calculateShippingCost = async (
  shippingMethodId: string,
  region?: string // Future: regional pricing
): Promise<number> => {
  const method = await getShippingMethodById(shippingMethodId);
  
  // Future: Check regional pricing
  // if (region) {
  //   const regionalPrice = await prisma.shippingRegionalPrice.findUnique({
  //     where: { shippingMethodId_region: { shippingMethodId, region } }
  //   });
  //   if (regionalPrice) return Number(regionalPrice.cost);
  // }
  
  return Number(method.baseCost);
};

// Admin services
export const createShippingMethod = async (data: CreateShippingMethodData) => {
  // Check code uniqueness
  const existing = await prisma.shippingMethod.findUnique({
    where: { code: data.code },
  });
  
  if (existing) {
    throw new BadRequestError('Shipping method code already exists');
  }
  
  return await prisma.shippingMethod.create({ data });
};

export const updateShippingMethod = async (
  id: string,
  data: UpdateShippingMethodData
) => {
  const method = await prisma.shippingMethod.findUnique({ where: { id } });
  
  if (!method) {
    throw new NotFoundError('Shipping method not found');
  }
  
  // Check code uniqueness if updating
  if (data.code && data.code !== method.code) {
    const existing = await prisma.shippingMethod.findUnique({
      where: { code: data.code },
    });
    
    if (existing) {
      throw new BadRequestError('Shipping method code already exists');
    }
  }
  
  return await prisma.shippingMethod.update({
    where: { id },
    data,
  });
};

export const deleteShippingMethod = async (id: string) => {
  // Check if any orders use this method
  const orderCount = await prisma.order.count({
    where: { shippingMethodId: id },
  });
  
  if (orderCount > 0) {
    throw new BadRequestError(
      `Cannot delete shipping method. ${orderCount} orders use this method. Set to inactive instead.`
    );
  }
  
  return await prisma.shippingMethod.delete({ where: { id } });
};
```

### Solution 2: Order Total Validation

#### Updated Order Creation Flow
```typescript
// order.service.ts
export const createOrder = async (
  data: CreateOrderData,
  userId?: string
): Promise<Order> => {
  // 1. Validate items and calculate subtotal
  const { orderItems, subtotal } = await validateAndPrepareItems(data, userId);
  
  // 2. Validate and calculate shipping
  let shippingCost = 0;
  let shippingMethodId = null;
  
  if (data.shippingMethodId) {
    shippingCost = await calculateShippingCost(
      data.shippingMethodId,
      data.shippingAddress.city // Future: regional pricing
    );
    shippingMethodId = data.shippingMethodId;
  } else {
    throw new BadRequestError('Shipping method is required');
  }
  
  // 3. Validate and calculate discount (from Spec 015)
  let discountAmount = 0;
  let promoCodeId = null;
  
  if (data.promoCode) {
    const promoValidation = await validatePromoCode(
      data.promoCode,
      subtotal,
      userId
    );
    
    if (!promoValidation.valid) {
      throw new BadRequestError(
        promoValidation.message || 'Invalid promo code'
      );
    }
    
    discountAmount = promoValidation.discountAmount;
    promoCodeId = promoValidation.promoCodeId;
  }
  
  // 4. Calculate tax (future enhancement)
  const tax = 0; // TODO: Implement tax calculation
  
  // 5. Calculate final total
  const calculatedTotal = subtotal + shippingCost + tax - discountAmount;
  
  // 6. Verify against expected total from frontend
  if (data.expectedTotal !== undefined) {
    const difference = Math.abs(calculatedTotal - data.expectedTotal);
    
    if (difference > 0.01) {
      logger.warn('Order total mismatch', {
        userId,
        expectedTotal: data.expectedTotal,
        calculatedTotal,
        difference,
        subtotal,
        shippingCost,
        discountAmount,
        tax,
      });
      
      throw new BadRequestError(
        'Price mismatch detected. Please refresh your cart and try again.'
      );
    }
  }
  
  // 7. Create order with all validated totals
  const order = await prisma.$transaction(async (tx) => {
    // Create order
    const newOrder = await tx.order.create({
      data: {
        userId: userId || null,
        guestEmail: !userId ? data.guestEmail : null,
        guestPhone: !userId ? data.guestPhone : null,
        status: data.paymentMethod === 'COD' ? 'CONFIRMED' : 'PENDING',
        paymentMethod: data.paymentMethod,
        paymentStatus: 'PENDING',
        
        // Price breakdown
        subtotal,
        shippingCost,
        discountAmount,
        tax,
        total: calculatedTotal,
        
        // Relations
        shippingMethodId,
        promoCodeId,
        
        // Addresses
        shippingAddress: JSON.stringify(data.shippingAddress),
        billingAddress: JSON.stringify(
          data.sameAsShipping ? data.shippingAddress : data.billingAddress
        ),
        
        notes: data.notes || null,
        
        // Items
        items: {
          create: orderItems,
        },
      },
      include: {
        user: userId ? {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        } : undefined,
        shippingMethod: true,
        promoCode: true,
        items: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                slug: true,
                images: {
                  take: 1,
                  orderBy: { displayOrder: 'asc' },
                },
              },
            },
          },
        },
      },
    });
    
    // Decrement stock atomically
    await decrementStock(tx, orderItems);
    
    // Increment promo code usage
    if (promoCodeId) {
      await tx.promoCode.update({
        where: { id: promoCodeId },
        data: { usageCount: { increment: 1 } },
      });
    }
    
    return newOrder;
  });
  
  // Send confirmation emails (async, non-blocking)
  sendOrderEmails(order, data).catch((err) => {
    logger.error('Failed to send order emails', { orderId: order.id, error: err });
  });
  
  return formatOrderResponse(order);
};
```

#### Price Breakdown in Response
```typescript
// Response format
{
  success: true,
  data: {
    id: "clx...",
    orderNumber: "ORD-20260803-1234",
    
    // Price breakdown
    subtotal: 1500,
    shippingCost: 150,
    discountAmount: 150,
    tax: 0,
    total: 1500,
    
    // Relations
    shippingMethod: {
      id: "cly...",
      name: "Express Delivery",
      duration: "2-3 business days"
    },
    promoCode: {
      code: "IBD10",
      discountAmount: 150
    },
    
    // ... other fields
  }
}
```

### Solution 3: Consistent Order Identifier Usage

#### Updated Order Model
```prisma
model Order {
  id              String    @id @default(cuid())
  orderNumber     String    @unique @default("") // Generated on create
  
  // ... other fields
  
  @@index([orderNumber])
  @@map("orders")
}
```

#### Order Number Generation
```typescript
// utils/orderNumber.ts
export const generateOrderNumber = (): string => {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  
  return `ORD-${year}${month}${day}-${random}`;
};

// Alternative: Use ULID for sortable, unique IDs
import { ulid } from 'ulid';

export const generateOrderNumber = (): string => {
  return `ORD-${ulid()}`;
};
```

#### Middleware for Order Number Generation
```typescript
// prisma/middleware.ts
import { generateOrderNumber } from '@utils/orderNumber';

prisma.$use(async (params, next) => {
  if (params.model === 'Order' && params.action === 'create') {
    if (!params.args.data.orderNumber) {
      params.args.data.orderNumber = generateOrderNumber();
    }
  }
  
  return next(params);
});
```

#### API Endpoint Consistency
```typescript
// All customer-facing endpoints use orderNumber
GET /api/v1/orders/:orderNumber
POST /api/v1/orders/:orderNumber/cancel
GET /api/v1/orders/track (uses orderNumber in body)

// Admin endpoints can use either
GET /api/v1/admin/orders/:id (internal ID for admin operations)
GET /api/v1/admin/orders/by-number/:orderNumber (for customer lookup)
```

#### Controller Updates
```typescript
// controllers/order.controller.ts
export const getOrderByNumber = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const orderNumber = getStringParam(req.params.orderNumber, 'order number');
    const userId = req.user?.id;
    const isAdmin = req.user?.role === 'ADMIN';
    
    const order = await orderService.getOrderByNumber(
      orderNumber,
      userId,
      isAdmin
    );
    
    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
};

// services/order.service.ts
export const getOrderByNumber = async (
  orderNumber: string,
  userId?: string,
  isAdmin = false
) => {
  const order = await prisma.order.findUnique({
    where: { orderNumber },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
        },
      },
      shippingMethod: true,
      promoCode: {
        select: {
          code: true,
        },
      },
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              slug: true,
              images: {
                take: 1,
                orderBy: { displayOrder: 'asc' },
              },
            },
          },
        },
      },
    },
  });
  
  if (!order) {
    throw new NotFoundError('Order not found');
  }
  
  // Authorization check
  if (!isAdmin && order.userId !== userId) {
    throw new ForbiddenError('You do not have permission to view this order');
  }
  
  return formatOrderResponse(order);
};
```

## Migration Plan

### Step 1: Database Migration
```sql
-- Already covered in Spec 015, plus:

-- Add index on orderNumber
CREATE INDEX "orders_order_number_idx" ON "orders"("order_number");

-- Backfill existing orders with order numbers (one-time)
UPDATE orders 
SET order_number = 'ORD-' || TO_CHAR(created_at, 'YYYYMMDD') || '-' || LPAD((ROW_NUMBER() OVER (ORDER BY created_at))::text, 4, '0')
WHERE order_number = '' OR order_number IS NULL;
```

### Step 2: Backend Implementation
1. Deploy shipping method management endpoints
2. Update order creation service with total validation
3. Update order retrieval to use orderNumber
4. Deploy without frontend changes (backward compatible)

### Step 3: Frontend Integration
1. Fetch shipping methods from API
2. Send shippingMethodId with orders
3. Send expectedTotal for verification
4. Use orderNumber consistently
5. Handle price mismatch errors gracefully

### Step 4: Admin Tools
1. Create admin UI for shipping method management
2. Add shipping method reports
3. Add price breakdown in order details

## Testing Requirements

### Unit Tests
1. Shipping cost calculation
2. Order total calculation with all components
3. Price mismatch detection
4. Order number generation (uniqueness)
5. Order lookup by number vs ID

### Integration Tests
1. Create order with shipping method
2. Create order with price mismatch (should fail)
3. Fetch shipping methods
4. Admin: CRUD shipping methods
5. Order lookup by orderNumber

### Manual Tests
1. Place order with different shipping methods
2. Verify total matches in confirmation email
3. Admin: Change shipping cost, verify new orders use new cost
4. Track order by orderNumber

## Success Metrics

1. **Data Integrity**
   - 100% of orders have validated totals
   - 0% price mismatch incidents
   - All shipping methods stored correctly

2. **Flexibility**
   - Admin can change shipping costs without deployment
   - Shipping method changes reflect immediately

3. **Consistency**
   - All customer-facing APIs use orderNumber
   - All admin tools can use either ID or orderNumber

## Documentation Updates

- API docs for shipping endpoints
- Admin guide for shipping management
- Developer guide for order total calculation
- Migration guide for orderNumber usage
