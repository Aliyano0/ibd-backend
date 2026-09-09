# 022 - Product Variants in Cart, Orders, and Email Templates

**Feature:** Product Variants Awareness in Cart, Order, Checkout Flow, and Email Templates  
**Status:** Implemented  
**Date:** 2026-09-09  
**Priority:** High

## Overview

This feature adds comprehensive product variant awareness throughout the entire order flow, from cart management to order creation and email notifications. When customers select product variants, the variant details (name, attributes like size/color) are now captured, stored, and displayed consistently across all touchpoints.

## Problem Statement

Previously, while the system had product variants in the database schema, variant information wasn't being fully captured and displayed throughout the order flow:

- Cart items showed only product information, not selected variant details
- Orders stored variant IDs but not the variant name or attributes at time of purchase
- Email templates (order confirmations, admin notifications) didn't display variant information
- Customers and admins couldn't easily identify which variant was ordered

This created confusion when:
- Customers received confirmation emails without knowing which variant they ordered
- Admins needed to fulfill orders without clear variant specifications
- Historical orders lost variant context if variants were later modified or deleted

## Solution

### Database Schema Changes

Added two new fields to the `OrderItem` model to capture variant details at order time:

```prisma
model OrderItem {
  id                String   @id @default(cuid())
  orderId           String
  productId         String
  variantId         String?
  productName       String
  sku               String
  variantName       String?           // NEW: Variant name at time of order
  variantAttributes Json?             // NEW: Variant attributes (e.g., {Size: "Large", Color: "Blue"})
  quantity          Int
  unitPrice         Decimal  @db.Decimal(10, 2)
  totalPrice        Decimal  @db.Decimal(10, 2)
  createdAt         DateTime @default(now())
  order             Order    @relation(fields: [orderId], references: [id], onDelete: Cascade)
  product           Product  @relation(fields: [productId], references: [id])

  @@index([orderId])
  @@index([productId])
  @@map("order_items")
}
```

**Why store variant details at order time?**
- Preserves historical accuracy if variants are edited or deleted
- Provides complete order snapshot independent of current product catalog
- Enables accurate reporting on what was actually ordered

### Backend Service Updates

#### 1. Cart Service (`src/services/cart.service.ts`)

**Updated `getCart()` function:**
- Now fetches variant details for cart items with `variantId`
- Returns variant information including name, price, attributes, stock, and images
- Calculates `effectivePrice` (variant price if available, otherwise product price)
- Maps parsed attributes from JSON string to object

```typescript
// Fetch variant details for items that have variants
const itemsWithVariants = await Promise.all(
  cart.items.map(async (item) => {
    let variant = null;
    let price = Number(item.product.price);

    if (item.variantId) {
      variant = await prisma.productVariant.findUnique({
        where: { id: item.variantId },
        select: {
          id: true,
          name: true,
          price: true,
          attributes: true,
          stockQuantity: true,
          isActive: true,
          images: { take: 1, orderBy: { displayOrder: 'asc' } },
        },
      });

      if (variant) {
        price = Number(variant.price);
      }
    }

    return {
      ...item,
      variant: variant ? {
        id: variant.id,
        name: variant.name,
        price: Number(variant.price),
        attributes: variant.attributes,
        stockQuantity: variant.stockQuantity,
        isActive: variant.isActive,
        images: variant.images,
      } : null,
      effectivePrice: price,
    };
  })
);
```

#### 2. Order Service (`src/services/order.service.ts`)

**Updated `createOrder()` function:**

Both guest and authenticated flows now capture variant details:

```typescript
let orderItems: Array<{
  productId: string;
  variantId: string | null;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  productName: string;
  sku: string;
  variantName: string | null;          // Captured
  variantAttributes: Record<string, string> | null;  // Captured
}> = [];
```

**Variant information capture:**
```typescript
let variantName = null;
let variantAttributes = null;

if (item.variantId) {
  variant = await prisma.productVariant.findUnique({
    where: { id: item.variantId },
  });

  if (variant) {
    variantName = variant.name;
    // Parse attributes string (stored as JSON string in DB)
    try {
      variantAttributes = typeof variant.attributes === 'string'
        ? JSON.parse(variant.attributes)
        : variant.attributes;
    } catch (e) {
      variantAttributes = null;
    }
  }
}

orderItems.push({
  productId: item.productId,
  variantId: item.variantId || null,
  quantity: item.quantity,
  unitPrice,
  totalPrice,
  productName: product.name,
  sku: variant ? variant.sku : product.sku,
  variantName,
  variantAttributes,
});
```

**Email data preparation:**
```typescript
items: order.items.map((item) => {
  // Parse variant attributes if present
  let variantAttributes = null;
  if (item.variantAttributes) {
    try {
      variantAttributes = typeof item.variantAttributes === 'string'
        ? JSON.parse(item.variantAttributes as string)
        : item.variantAttributes;
    } catch (e) {
      variantAttributes = item.variantAttributes;
    }
  }

  return {
    name: item.productName,
    sku: item.sku,
    quantity: item.quantity,
    unitPrice: Number(item.unitPrice),
    totalPrice: Number(item.totalPrice),
    variantName: item.variantName,
    variantAttributes,
  };
})
```

#### 3. Email Service (`src/services/email.service.ts`)

**Updated `OrderReceiptData` interface:**
```typescript
interface OrderReceiptData {
  orderId: string;
  orderNumber: string;
  orderDate: string;
  customerName: string;
  customerEmail: string;
  userId?: string;
  items: Array<{
    name: string;
    sku: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    variantName?: string | null;
    variantAttributes?: Record<string, string> | null;
  }>;
  subtotal: number;
  total: number;
  paymentMethod: string;
  shippingAddress: { /* ... */ };
}
```

**Email template HTML updates:**

Both customer receipt and admin notification emails now render variant information:

```typescript
const itemsHtml = orderData.items.map((item) => {
  // Variant name display
  const variantInfo = item.variantName
    ? `<div style="margin-top: 4px; font-size: 13px; color: #666; font-weight: 500;">
        ${item.variantName}
      </div>`
    : '';

  // Variant attribute chips
  const variantChips = item.variantAttributes && Object.keys(item.variantAttributes).length > 0
    ? `<div style="margin-top: 6px;">
        ${Object.entries(item.variantAttributes)
          .map(([key, value]) =>
            `<span style="display: inline-block; font-size: 11px; color: #555; background-color: #f3f4f6; padding: 2px 8px; border-radius: 4px; margin-right: 4px; margin-top: 2px;">${key}: ${value}</span>`
          )
          .join('')}
      </div>`
    : '';

  return `
    <tr>
      <td style="padding: 12px; border-bottom: 1px solid #eee;">
        <strong>${item.name}</strong>
        ${variantInfo}
        <span style="font-size: 12px; color: #666;">SKU: ${item.sku}</span>
        ${variantChips}
      </td>
      <!-- ... quantity, prices ... -->
    </tr>
  `;
}).join('');
```

**Visual representation in emails:**
- Variant name appears below product name in a medium-weight gray font
- Variant attributes render as small pill-shaped chips (e.g., "Size: Large", "Color: Blue")
- Maintains clean, scannable layout for both customers and admins

## API Impact

### Cart Response (`GET /api/cart`)

**Before:**
```json
{
  "items": [
    {
      "id": "cart_item_123",
      "productId": "prod_456",
      "variantId": "var_789",
      "quantity": 2,
      "product": { "name": "Notebook", "price": 150 }
    }
  ]
}
```

**After:**
```json
{
  "items": [
    {
      "id": "cart_item_123",
      "productId": "prod_456",
      "variantId": "var_789",
      "quantity": 2,
      "product": { "name": "Notebook", "price": 150 },
      "variant": {
        "id": "var_789",
        "name": "A4 - Blue Cover",
        "price": 150,
        "attributes": { "Size": "A4", "Color": "Blue" },
        "stockQuantity": 45,
        "isActive": true,
        "images": [{ "url": "...", "altText": "..." }]
      },
      "effectivePrice": 150,
      "itemTotal": 300
    }
  ]
}
```

### Order Response (`GET /api/orders/:id`)

Order items now include:
```json
{
  "items": [
    {
      "id": "order_item_123",
      "productName": "Notebook",
      "sku": "NB-A4-BLUE",
      "variantName": "A4 - Blue Cover",
      "variantAttributes": { "Size": "A4", "Color": "Blue" },
      "quantity": 2,
      "unitPrice": 150,
      "totalPrice": 300
    }
  ]
}
```

## Benefits

### For Customers
- **Clear confirmation:** Know exactly which variant was ordered
- **Visual clarity:** Attribute chips make it easy to scan order details
- **Historical accuracy:** Order records show what was purchased even if products change

### For Admins
- **Fulfillment accuracy:** No confusion about which variant to ship
- **Better inventory tracking:** Know which variants are selling
- **Reduced errors:** Clear variant specifications reduce wrong shipments

### For Developers
- **Data integrity:** Variant details preserved at order time
- **Consistent API:** Variant information flows through entire stack
- **Easy debugging:** Complete order context available in logs and emails

## Technical Considerations

### Performance
- Cart fetches now include additional variant queries (one per cart item with variant)
- Impact is minimal as cart sizes are typically small (< 20 items)
- Queries are parallelized using `Promise.all()`

### Data Consistency
- Variant details are captured and frozen at order creation time
- Changes to product/variant catalog don't affect historical orders
- JSON storage for attributes provides flexibility for different variant types

### Error Handling
- Graceful fallback if variant attributes can't be parsed
- Missing variant data doesn't break order creation
- Email templates handle missing variant information cleanly

## Migration Notes

**Database migration applied:**
```sql
ALTER TABLE "order_items" 
ADD COLUMN "variantName" TEXT,
ADD COLUMN "variantAttributes" JSONB;
```

**Existing orders:**
- Existing order items without variant details remain valid
- Email templates handle both cases (with and without variants)
- No data backfill required

## Testing Checklist

- [x] Cart displays variant information correctly
- [x] Cart calculations use variant prices when available
- [x] Orders capture variant name and attributes
- [x] Customer confirmation emails show variant details
- [x] Admin notification emails show variant details
- [x] Orders without variants still work correctly
- [x] Variant attributes render as chips in emails
- [x] Historical orders maintain variant context
- [x] API responses include variant data

## Related Files

### Backend
- `/prisma/schema.prisma` - Database schema
- `/src/services/cart.service.ts` - Cart variant handling
- `/src/services/order.service.ts` - Order variant capture
- `/src/services/email.service.ts` - Email variant display

### Frontend (see 038-product-variants-in-orders.md)
- `/types/api.ts` - TypeScript interfaces
- `/store/useCartStore.ts` - Cart state management
- `/app/(protected)/cart/page.tsx` - Cart UI
- `/app/(protected)/checkout/components/OrderSummary.tsx` - Checkout summary

## Future Enhancements

1. **Variant images in emails:** Show variant-specific images in order confirmation
2. **Variant filtering in admin:** Filter orders by variant attributes
3. **Variant analytics:** Track best-selling variants and attributes
4. **Variant recommendations:** Suggest variants based on order history

## Support

For issues related to product variants in orders:
- Check that `variantId` is being passed correctly in cart operations
- Verify variant exists and is active before adding to cart
- Ensure variant attributes are stored as valid JSON in database
- Review email templates if variant display is incorrect
