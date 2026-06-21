# Order Management System

## Overview

The Order Management System provides complete functionality for managing customer orders in the Iqbal Book Depot e-commerce platform. It handles order creation from shopping carts, order tracking, status management, and cancellations with automatic stock management.

## Features Implemented

### Core Features
- ✅ Create orders from user's cart
- ✅ Automatic stock reduction on order creation
- ✅ Automatic cart clearing after order
- ✅ Order status tracking
- ✅ Order cancellation with stock restoration
- ✅ Admin order management
- ✅ Order status updates (admin only)
- ✅ Pagination and filtering for orders
- ✅ Order history for users

### Business Logic
- ✅ Stock validation before order creation
- ✅ Price capture at time of order (historical pricing)
- ✅ Shipping and billing address management
- ✅ Payment method selection (COD, Bank Transfer)
- ✅ Order status workflow validation
- ✅ Authorization checks (users can only view/cancel their own orders)

## API Endpoints

### User Endpoints

#### 1. Create Order from Cart
**Endpoint:** `POST /api/v1/orders`
**Authentication:** Required (User)

**Request Body:**
```json
{
  "shippingAddress": {
    "fullName": "Test User",
    "phoneNumber": "+1234567890",
    "addressLine1": "123 Main Street",
    "addressLine2": "Apt 4B",
    "city": "Karachi",
    "state": "Sindh",
    "postalCode": "75500",
    "country": "Pakistan"
  },
  "billingAddress": {
    "fullName": "Test User",
    "phoneNumber": "+1234567890",
    "addressLine1": "456 Billing St",
    "city": "Karachi",
    "state": "Sindh",
    "postalCode": "75500",
    "country": "Pakistan"
  },
  "paymentMethod": "COD",
  "notes": "Please deliver during business hours",
  "sameAsShipping": false
}
```

**Response (201 Created):**
```json
{
  "success": true,
  "message": "Order created successfully",
  "data": {
    "id": "cmq766gcx0006m0zptri29lp4",
    "orderNumber": "cmq766gcx0007m0zpm0f27wr7",
    "userId": "cmq75zra50000m0zp5u88l65o",
    "status": "PENDING",
    "paymentMethod": "COD",
    "paymentStatus": "PENDING",
    "subtotal": "59.98",
    "total": "59.98",
    "shippingAddress": {...},
    "billingAddress": {...},
    "items": [
      {
        "productId": "cmq6wqnlm0003cczpx6u5rtda",
        "productName": "Introduction to Programming",
        "sku": "BOOK-001",
        "quantity": 2,
        "unitPrice": "29.99",
        "totalPrice": "59.98"
      }
    ],
    "createdAt": "2026-06-09T21:46:32.913Z"
  }
}
```

**Business Logic:**
- Validates cart is not empty
- Checks stock availability for all items
- Validates product and variant availability
- Creates order with items
- Reduces stock quantities
- Clears user's cart
- All operations in a transaction for data consistency

#### 2. Get User's Orders
**Endpoint:** `GET /api/v1/orders`
**Authentication:** Required (User)

**Query Parameters:**
- `page` (optional, default: 1) - Page number
- `limit` (optional, default: 10, max: 100) - Items per page
- `status` (optional) - Filter by order status (PENDING, CONFIRMED, PROCESSING, SHIPPED, DELIVERED, CANCELLED, REFUNDED)
- `sortBy` (optional, default: createdAt) - Field to sort by
- `sortOrder` (optional, default: desc) - Sort direction (asc, desc)

**Response (200 OK):**
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "orders": [
      {
        "id": "cmq766gcx0006m0zptri29lp4",
        "orderNumber": "cmq766gcx0007m0zpm0f27wr7",
        "status": "PENDING",
        "total": "59.98",
        "createdAt": "2026-06-09T21:46:32.913Z",
        "items": [...],
        "shippingAddress": {...}
      }
    ],
    "pagination": {
      "total": 1,
      "page": 1,
      "limit": 10,
      "totalPages": 1
    }
  }
}
```

#### 3. Get Order by ID
**Endpoint:** `GET /api/v1/orders/:orderId`
**Authentication:** Required (User)

**Response (200 OK):**
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "id": "cmq766gcx0006m0zptri29lp4",
    "orderNumber": "cmq766gcx0007m0zpm0f27wr7",
    "userId": "cmq75zra50000m0zp5u88l65o",
    "status": "PENDING",
    "paymentMethod": "COD",
    "paymentStatus": "PENDING",
    "subtotal": "59.98",
    "total": "59.98",
    "notes": "Test order for admin status update",
    "user": {
      "id": "cmq75zra50000m0zp5u88l65o",
      "email": "testuser2@example.com",
      "fullName": "Test User 2",
      "phoneNumber": "9876543210"
    },
    "items": [...],
    "shippingAddress": {...},
    "billingAddress": {...},
    "createdAt": "2026-06-09T21:46:32.913Z"
  }
}
```

**Authorization:**
- Users can only view their own orders
- Admins can view any order

#### 4. Cancel Order
**Endpoint:** `POST /api/v1/orders/:orderId/cancel`
**Authentication:** Required (User)

**Request Body:**
```json
{
  "reason": "Changed my mind"
}
```

**Response (200 OK):**
```json
{
  "success": true,
  "message": "Order cancelled successfully",
  "data": {
    "id": "cmq7552r9000083zpgcvzw93n",
    "status": "CANCELLED",
    "cancelReason": "Changed my mind",
    "cancelledAt": "2026-06-09T21:26:45.655Z",
    "items": [...]
  }
}
```

**Business Logic:**
- Users can only cancel their own orders
- Cannot cancel orders with status: DELIVERED, CANCELLED, REFUNDED
- Users cannot cancel SHIPPED or PROCESSING orders (must contact support)
- Admins can cancel any order in any status
- Stock quantities are restored for all items
- All operations in a transaction

### Admin Endpoints

#### 5. Get All Orders (Admin)
**Endpoint:** `GET /api/v1/admin/orders`
**Authentication:** Required (Admin)

**Query Parameters:**
- `page` (optional, default: 1) - Page number
- `limit` (optional, default: 10, max: 100) - Items per page
- `status` (optional) - Filter by order status
- `userId` (optional) - Filter by user ID
- `startDate` (optional) - Filter by start date
- `endDate` (optional) - Filter by end date
- `sortBy` (optional, default: createdAt) - Field to sort by
- `sortOrder` (optional, default: desc) - Sort direction

**Response (200 OK):**
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "orders": [
      {
        "id": "cmq766gcx0006m0zptri29lp4",
        "orderNumber": "cmq766gcx0007m0zpm0f27wr7",
        "status": "PROCESSING",
        "total": "59.98",
        "user": {
          "id": "cmq75zra50000m0zp5u88l65o",
          "email": "testuser2@example.com",
          "fullName": "Test User 2"
        },
        "items": [...],
        "createdAt": "2026-06-09T21:46:32.913Z"
      }
    ],
    "pagination": {
      "total": 2,
      "page": 1,
      "limit": 10,
      "totalPages": 1
    }
  }
}
```

#### 6. Update Order Status (Admin)
**Endpoint:** `PUT /api/v1/admin/orders/:orderId/status`
**Authentication:** Required (Admin)

**Request Body:**
```json
{
  "status": "CONFIRMED",
  "notes": "Order confirmed by admin"
}
```

**Response (200 OK):**
```json
{
  "success": true,
  "message": "Order status updated successfully",
  "data": {
    "id": "cmq766gcx0006m0zptri29lp4",
    "orderNumber": "cmq766gcx0007m0zpm0f27wr7",
    "status": "CONFIRMED",
    "adminNotes": "Order confirmed by admin",
    "user": {...},
    "items": [...],
    "updatedAt": "2026-06-09T21:46:46.075Z"
  }
}
```

**Status Transitions:**
Valid status values:
- PENDING → CONFIRMED → PROCESSING → SHIPPED → DELIVERED
- Any → CANCELLED (admin only)
- Any → REFUNDED (admin only)

**Restrictions:**
- Cannot update orders with status: DELIVERED, CANCELLED, REFUNDED

## Data Models

### Order Model
```prisma
model Order {
  id               String        @id @default(cuid())
  orderNumber      String        @unique @default(cuid())
  userId           String
  shippingAddress  Json
  billingAddress   Json
  status           OrderStatus   @default(PENDING)
  paymentMethod    PaymentMethod
  paymentStatus    PaymentStatus @default(PENDING)
  subtotal         Decimal       @db.Decimal(10, 2)
  shippingCost     Decimal       @db.Decimal(10, 2) @default(0)
  taxAmount        Decimal       @db.Decimal(10, 2) @default(0)
  total            Decimal       @db.Decimal(10, 2)
  notes            String?
  adminNotes       String?
  trackingNumber   String?
  estimatedDelivery DateTime?
  deliveredAt      DateTime?
  cancelledAt      DateTime?
  cancelReason     String?
  createdAt        DateTime      @default(now())
  updatedAt        DateTime      @updatedAt

  user    User        @relation(fields: [userId], references: [id])
  items   OrderItem[]
  payment Payment?
  invoice Invoice?
}

enum OrderStatus {
  PENDING
  CONFIRMED
  PROCESSING
  SHIPPED
  DELIVERED
  CANCELLED
  REFUNDED
}

enum PaymentMethod {
  COD
  BANK_TRANSFER
  ONLINE
}
```

### OrderItem Model
```prisma
model OrderItem {
  id          String   @id @default(cuid())
  orderId     String
  productId   String
  variantId   String?
  productName String
  sku         String
  quantity    Int
  unitPrice   Decimal  @db.Decimal(10, 2)
  totalPrice  Decimal  @db.Decimal(10, 2)
  createdAt   DateTime @default(now())

  order   Order   @relation(fields: [orderId], references: [id], onDelete: Cascade)
  product Product @relation(fields: [productId], references: [id])
}
```

## Testing Results

### Test Case 1: Create Order from Cart
**Status:** ✅ PASSED

**Steps:**
1. Added 2 items to cart (Introduction to Programming book)
2. Created order with shipping address
3. Verified order creation with PENDING status
4. Verified cart was cleared
5. Verified stock was reduced by 2 units (from 75 to 73)

**Result:** Order created successfully, cart cleared, stock reduced.

### Test Case 2: Get User's Orders
**Status:** ✅ PASSED

**Steps:**
1. Retrieved orders for authenticated user
2. Verified pagination working correctly
3. Verified only user's own orders returned

**Result:** Orders retrieved with correct pagination and authorization.

### Test Case 3: Get Order by ID
**Status:** ✅ PASSED

**Steps:**
1. Retrieved specific order by ID
2. Verified full order details including items and addresses
3. Verified user information included

**Result:** Order details retrieved successfully with all related data.

### Test Case 4: Cancel Order
**Status:** ✅ PASSED

**Steps:**
1. Cancelled an existing order
2. Verified order status changed to CANCELLED
3. Verified cancelReason and cancelledAt fields set
4. Verified stock was restored (5 items returned to inventory)

**Result:** Order cancelled successfully, stock restored to original quantity.

### Test Case 5: Get All Orders (Admin)
**Status:** ✅ PASSED

**Steps:**
1. Retrieved all orders as admin user
2. Verified both PENDING and CANCELLED orders returned
3. Verified user information included for each order
4. Verified pagination working correctly

**Result:** All orders retrieved successfully with user data and pagination.

### Test Case 6: Update Order Status (Admin)
**Status:** ✅ PASSED

**Steps:**
1. Updated order from PENDING to CONFIRMED
2. Verified status updated and adminNotes saved
3. Updated order from CONFIRMED to PROCESSING
4. Verified status progression working correctly

**Result:** Order status updated successfully with admin notes.

### Test Case 7: Prevent Invalid Status Updates
**Status:** ✅ PASSED

**Steps:**
1. Attempted to update CANCELLED order status
2. Verified request rejected with appropriate error message

**Result:** System correctly prevents updates to cancelled orders.

## Error Handling

### Validation Errors
- Empty cart: `"Cart is empty"`
- Inactive product: `"Product 'X' is no longer available"`
- Insufficient stock: `"Insufficient stock for 'X'. Only N available"`
- Invalid status transition: `"Cannot update order with status CANCELLED"`

### Authorization Errors
- User accessing another user's order: `403 Forbidden - "You do not have permission to view this order"`
- Non-admin accessing admin endpoints: `403 Forbidden - "Admin access required"`

### Not Found Errors
- Order not found: `404 Not Found - "Order not found"`
- Product variant not found: `404 Not Found - "Product variant not found"`

## Security Features

1. **Authentication:** All endpoints require valid JWT token
2. **Authorization:**
   - Users can only access their own orders
   - Admin-only endpoints protected by role check
3. **Input Validation:** All inputs validated using Zod schemas
4. **Transaction Safety:** Critical operations wrapped in database transactions
5. **Price Integrity:** Prices captured at order time, not referenced from products

## Technical Implementation

### Key Files
- **Validator:** `src/validators/order.validator.ts` - Input validation schemas
- **Service:** `src/services/order.service.ts` - Business logic
- **Controller:** `src/controllers/order.controller.ts` - HTTP request handlers
- **Routes:** `src/routes/order.routes.ts` - Route definitions

### Key Functions

#### createOrder
- Validates cart and stock availability
- Creates order with current prices
- Reduces stock in transaction
- Clears cart after successful order

#### cancelOrder
- Validates cancellation permissions
- Updates order status to CANCELLED
- Restores stock quantities in transaction

#### updateOrderStatus (Admin)
- Validates status transitions
- Updates order with admin notes
- Prevents updates to finalized orders

### Database Schema Updates
- Simplified Order model to use Json fields for addresses (MVP approach)
- Added orderNumber field with unique constraint
- OrderItem includes captured product data (name, sku) for historical record

## Future Enhancements

1. **Payment Integration:** Online payment gateway integration
2. **Order Tracking:** Real-time order tracking with shipping partners
3. **Email Notifications:** Order confirmation and status update emails
4. **Invoice Generation:** Automatic PDF invoice generation
5. **Refund Processing:** Refund workflow and payment processing
6. **Order Analytics:** Sales reports and analytics dashboard
7. **Shipping Cost Calculation:** Dynamic shipping cost based on weight/location
8. **Tax Calculation:** Tax calculation based on location

## Notes

- Addresses stored as JSON for MVP simplicity
- Future version may add Address model with relations
- Stock management is transactional to prevent overselling
- Order numbers use cuid() for uniqueness
- Price history maintained in OrderItem for accurate records
- Admin notes separate from customer notes for internal tracking

---

**Implementation Date:** June 9-10, 2026
**Status:** ✅ Complete and Tested
**Version:** 1.0.0
