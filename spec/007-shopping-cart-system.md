# Shopping Cart System Documentation

## Overview
Complete shopping cart management system for Iqbal Book Depot, implementing user-specific carts with product management, quantity updates, stock validation, and cart operations.

**Status**: ✅ Completed and Tested
**Date**: June 9, 2026
**Version**: 1.0.0

---

## Features Implemented

### Cart Management
- ✅ Automatic cart creation for users
- ✅ Get cart with calculated totals (subtotal, total items)
- ✅ Add items to cart with stock validation
- ✅ Update cart item quantities
- ✅ Remove individual items from cart
- ✅ Clear entire cart
- ✅ Get cart item count
- ✅ Product and variant support
- ✅ Duplicate item handling (updates existing quantity)
- ✅ Stock availability checking
- ✅ Product details with images

### Business Logic
- ✅ One cart per user
- ✅ Automatic cart creation on first access
- ✅ Stock validation for products and variants
- ✅ Prevents adding more than available stock
- ✅ Calculates item totals and cart subtotal
- ✅ Includes product images in cart response
- ✅ Only shows active products

---

## API Endpoints

### Base URL
```
http://localhost:5000/api/v1
```

## Cart Endpoints

### 1. Get User's Cart
**Endpoint**: `GET /cart`
**Access**: Authenticated users only

**Response** (200):
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "cart": {
      "id": "cmq6y645q0000t1zpgri7sdmy",
      "userId": "cmq6x95vp0008cczpjpmmnu2f",
      "createdAt": "2026-06-09T18:02:20.174Z",
      "updatedAt": "2026-06-09T18:02:20.174Z"
    },
    "items": [],
    "summary": {
      "subtotal": 0,
      "totalItems": 0
    }
  }
}
```

### 2. Add Item to Cart
**Endpoint**: `POST /cart/items`
**Access**: Authenticated users only

**Request**:
```json
{
  "productId": "cmq6wqnlm0003cczpx6u5rtda",
  "variantId": "optional-variant-id",
  "quantity": 2
}
```

**Response** (200):
```json
{
  "success": true,
  "message": "Item added to cart successfully",
  "data": {
    "cart": {
      "id": "cmq6y645q0000t1zpgri7sdmy",
      "userId": "cmq6x95vp0008cczpjpmmnu2f",
      "createdAt": "2026-06-09T18:02:20.174Z",
      "updatedAt": "2026-06-09T18:02:20.174Z"
    },
    "items": [
      {
        "id": "cmq6y75bv0001t1zpc63bww5w",
        "cartId": "cmq6y645q0000t1zpgri7sdmy",
        "productId": "cmq6wqnlm0003cczpx6u5rtda",
        "variantId": null,
        "quantity": 2,
        "createdAt": "2026-06-09T18:03:08.347Z",
        "updatedAt": "2026-06-09T18:03:08.347Z",
        "product": {
          "id": "cmq6wqnlm0003cczpx6u5rtda",
          "name": "Introduction to Programming",
          "slug": "intro-to-programming",
          "price": 29.99,
          "stockQuantity": 70,
          "isActive": true,
          "images": [
            {
              "id": "cmq6wv3io0005cczps6sh02fh",
              "productId": "cmq6wqnlm0003cczpx6u5rtda",
              "url": "https://example.com/images/intro-programming-cover.jpg",
              "altText": "Introduction to Programming Book Cover",
              "displayOrder": 0,
              "createdAt": "2026-06-09T17:25:46.512Z"
            }
          ]
        },
        "itemTotal": 59.98
      }
    ],
    "summary": {
      "subtotal": 59.98,
      "totalItems": 2
    }
  }
}
```

**Error Response** (400) - Insufficient Stock:
```json
{
  "success": false,
  "message": "Insufficient stock. Only 70 items available",
  "error": {
    "code": "INVALID_INPUT"
  }
}
```

**Error Response** (404) - Product Not Found:
```json
{
  "success": false,
  "message": "Product not found",
  "error": {
    "code": "NOT_FOUND"
  }
}
```

**Error Response** (400) - Product Not Available:
```json
{
  "success": false,
  "message": "Product is not available",
  "error": {
    "code": "INVALID_INPUT"
  }
}
```

### 3. Update Cart Item Quantity
**Endpoint**: `PUT /cart/items/:cartItemId`
**Access**: Authenticated users only

**Request**:
```json
{
  "quantity": 5
}
```

**Response** (200):
```json
{
  "success": true,
  "message": "Cart item updated successfully",
  "data": {
    "cart": { ... },
    "items": [
      {
        "id": "cmq6y75bv0001t1zpc63bww5w",
        "quantity": 5,
        "itemTotal": 149.95,
        ...
      }
    ],
    "summary": {
      "subtotal": 149.95,
      "totalItems": 5
    }
  }
}
```

**Error Response** (404) - Cart Item Not Found:
```json
{
  "success": false,
  "message": "Cart item not found",
  "error": {
    "code": "NOT_FOUND"
  }
}
```

### 4. Remove Item from Cart
**Endpoint**: `DELETE /cart/items/:cartItemId`
**Access**: Authenticated users only

**Response** (200):
```json
{
  "success": true,
  "message": "Item removed from cart successfully",
  "data": {
    "cart": { ... },
    "items": [],
    "summary": {
      "subtotal": 0,
      "totalItems": 0
    }
  }
}
```

### 5. Clear Cart
**Endpoint**: `DELETE /cart`
**Access**: Authenticated users only

**Response** (200):
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "message": "Cart cleared successfully"
  }
}
```

### 6. Get Cart Item Count
**Endpoint**: `GET /cart/count`
**Access**: Authenticated users only

**Response** (200):
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "count": 1
  }
}
```

**Note**: Returns the number of distinct items in cart, not total quantity.

---

## Database Schema

### Cart Model
```prisma
model Cart {
  id        String     @id @default(cuid())
  userId    String     @unique
  createdAt DateTime   @default(now())
  updatedAt DateTime   @updatedAt

  user  User       @relation(fields: [userId], references: [id], onDelete: Cascade)
  items CartItem[]
}
```

### CartItem Model
```prisma
model CartItem {
  id        String   @id @default(cuid())
  cartId    String
  productId String
  variantId String?
  quantity  Int      @default(1)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  cart    Cart            @relation(fields: [cartId], references: [id], onDelete: Cascade)
  product Product         @relation(fields: [productId], references: [id], onDelete: Cascade)
  variant ProductVariant? @relation(fields: [variantId], references: [id], onDelete: SetNull)

  @@unique([cartId, productId, variantId])
}
```

---

## Testing Results

### Test Cases Executed

#### ✅ Cart Retrieval
1. **Get empty cart**: Successfully creates cart on first access
2. **Get cart with items**: Returns cart with product details and calculated totals

#### ✅ Add to Cart
1. **Add new item**: Successfully adds product with quantity
2. **Add duplicate item**: Updates existing item quantity (5 + 3 = 8)
3. **Add with variant**: Supports product variant selection
4. **Stock validation**: Prevents adding more than available stock (tested with 100 > 70)
5. **Product validation**: Returns 404 for non-existent products
6. **Active product check**: Only allows adding active products

#### ✅ Update Cart Item
1. **Update quantity**: Successfully updates item quantity (2 → 5)
2. **Stock validation**: Prevents updating beyond available stock
3. **Cart ownership**: Only allows updating own cart items

#### ✅ Remove from Cart
1. **Remove item**: Successfully removes specific cart item
2. **Cart recalculation**: Correctly updates totals after removal

#### ✅ Clear Cart
1. **Clear all items**: Removes all items from cart
2. **Cart preservation**: Keeps cart record, only removes items

#### ✅ Cart Item Count
1. **Empty cart**: Returns count of 0
2. **With items**: Returns correct number of distinct items

#### ✅ Business Logic
1. **One cart per user**: Enforced by unique constraint
2. **Automatic cart creation**: Creates cart on first access
3. **Total calculation**: Correctly calculates item totals and subtotal
4. **Duplicate handling**: Updates existing items instead of creating duplicates
5. **Stock tracking**: Considers both product and variant stock

---

## File Structure

```
src/
├── validators/
│   └── cart.validator.ts          # Zod validation schemas
├── services/
│   └── cart.service.ts            # Business logic
├── controllers/
│   └── cart.controller.ts         # HTTP handlers
└── routes/
    └── cart.routes.ts             # Route definitions
```

---

## Security Features

### Access Control
- **User Authentication**: All endpoints require valid JWT token
- **Cart Ownership**: Users can only access their own carts
- **Automatic Association**: Cart automatically linked to authenticated user

### Data Validation
- **Required Fields**: productId, quantity validated
- **Positive Quantities**: Minimum quantity of 1 enforced
- **Product Existence**: Validates product exists before adding
- **Variant Validation**: Ensures variant belongs to product
- **Active Status**: Only active products/variants can be added

### Business Rules
- **Stock Limits**: Cannot add more than available stock
- **Unique Items**: One entry per product/variant combination
- **Cascade Deletes**: Cart items deleted when cart is deleted
- **Null Variants**: Supports products without variants

---

## Implementation Details

### Key Features

#### Stock Validation
```typescript
// Validates stock for both products and variants
if (product.stockQuantity < data.quantity) {
  throw new BadRequestError(
    `Insufficient stock. Only ${product.stockQuantity} items available`
  );
}
```

#### Duplicate Item Handling
```typescript
// If item exists, update quantity instead of creating new
const existingItem = await prisma.cartItem.findFirst({
  where: {
    cartId: cart.id,
    productId: data.productId,
    variantId: data.variantId || null,
  },
});

if (existingItem) {
  const newQuantity = existingItem.quantity + data.quantity;
  // Validate new total against stock
  await prisma.cartItem.update({
    where: { id: existingItem.id },
    data: { quantity: newQuantity },
  });
}
```

#### Total Calculation
```typescript
// Calculate totals dynamically
const items = cart.items.map((item) => {
  const itemTotal = Number(item.product.price) * item.quantity;
  subtotal += itemTotal;
  totalItems += item.quantity;
  return { ...item, itemTotal };
});
```

---

## Performance Considerations

### Database Optimization
- **Unique Constraint**: Prevents duplicate cart items (cartId, productId, variantId)
- **Cascade Deletes**: Automatic cleanup when cart or products deleted
- **Selective Loading**: Only load necessary product fields and first image
- **Efficient Queries**: Use findFirst for duplicate checking

### API Design
- **Calculated Fields**: Totals calculated on-the-fly, not stored
- **Minimal Data**: Only essential product info in cart response
- **Single Image**: Takes first product image to reduce payload

---

## Next Steps

1. ✅ **Completed**: Shopping Cart System
2. ⏭️ **Next**: Order Management System
3. **Future Enhancements**:
   - Cart expiration (cleanup abandoned carts)
   - Save for later functionality
   - Cart merging for logged-in users
   - Price change detection
   - Out-of-stock notifications
   - Cart sharing functionality
   - Promotional code support
   - Bulk cart operations
   - Cart history/analytics
   - Guest cart support
   - Cart persistence across devices

---

**Documentation Version**: 1.0.0
**Last Updated**: June 9, 2026
**Author**: Claude Sonnet 4.5
