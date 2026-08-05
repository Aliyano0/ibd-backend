# Test Cases: Order Total Validation & Shipping Management (Spec 016)

**Spec:** 016-order-total-validation-system.md  
**Implementation Date:** 2026-08-04  
**Test Environment:** Development/Staging  

---

## Test Case Categories

### 1. Shipping Methods - Public API Tests

#### TC-1.1: Get Active Shipping Methods (Public)
**Endpoint:** `GET /api/v1/shipping-methods`  
**Auth:** None required  
**Expected Output:**
```json
{
  "success": true,
  "data": {
    "shippingMethods": [
      {
        "id": "clx...",
        "code": "standard",
        "name": "Standard Delivery",
        "description": "Delivery within 5-7 business days",
        "duration": "5-7 business days",
        "baseCost": 0,
        "displayOrder": 1
      },
      {
        "id": "cly...",
        "code": "express",
        "name": "Express Delivery",
        "description": "Delivery within 2-3 business days",
        "duration": "2-3 business days",
        "baseCost": 150,
        "displayOrder": 2
      }
    ]
  }
}
```
**Validation:**
- Only active shipping methods returned
- Sorted by displayOrder ascending
- baseCost is a number
**Status:** ☐ Pass ☐ Fail

---

#### TC-1.2: Get Shipping Method by ID
**Endpoint:** `GET /api/v1/shipping-methods/:id`  
**Auth:** None required  
**Input:** Valid shipping method ID  
**Expected Output:**
```json
{
  "success": true,
  "data": {
    "id": "clx...",
    "code": "standard",
    "name": "Standard Delivery",
    "duration": "5-7 business days",
    "baseCost": 0,
    "isActive": true,
    "displayOrder": 1
  }
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-1.3: Get Inactive Shipping Method (Should Fail)
**Endpoint:** `GET /api/v1/shipping-methods/:id`  
**Auth:** None required  
**Input:** ID of inactive shipping method  
**Expected Output:**
```json
{
  "success": false,
  "message": "Shipping method not found"
}
```
**Status:** ☐ Pass ☐ Fail

---

### 2. Shipping Methods - Admin CRUD Tests

#### TC-2.1: Get All Shipping Methods (Admin)
**Endpoint:** `GET /api/v1/shipping-methods/admin/all`  
**Auth:** Admin token required  
**Expected Output:**
```json
{
  "success": true,
  "data": {
    "shippingMethods": [
      {
        "id": "clx...",
        "code": "standard",
        "name": "Standard Delivery",
        "duration": "5-7 business days",
        "baseCost": 0,
        "isActive": true,
        "displayOrder": 1
      },
      {
        "id": "clz...",
        "code": "overnight-disabled",
        "name": "Overnight Delivery",
        "duration": "Next business day",
        "baseCost": 350,
        "isActive": false,
        "displayOrder": 3
      }
    ]
  }
}
```
**Validation:**
- Includes both active and inactive methods
- Requires admin authentication
**Status:** ☐ Pass ☐ Fail

---

#### TC-2.2: Create Shipping Method (Admin)
**Endpoint:** `POST /api/v1/shipping-methods/admin`  
**Auth:** Admin token required  
**Input:**
```json
{
  "name": "Same Day Delivery",
  "code": "same-day",
  "description": "Delivery within 24 hours",
  "duration": "Same day",
  "baseCost": 500,
  "isActive": true,
  "displayOrder": 4
}
```
**Expected Output:**
```json
{
  "success": true,
  "message": "Shipping method created successfully",
  "data": {
    "id": "clx...",
    "code": "same-day",
    "name": "Same Day Delivery",
    "duration": "Same day",
    "baseCost": 500,
    "isActive": true,
    "displayOrder": 4
  }
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-2.3: Create Shipping Method - Duplicate Code (Should Fail)
**Endpoint:** `POST /api/v1/shipping-methods/admin`  
**Auth:** Admin token required  
**Input:**
```json
{
  "name": "Another Standard",
  "code": "standard",
  "duration": "5-7 days",
  "baseCost": 0
}
```
**Expected Output:**
```json
{
  "success": false,
  "message": "Shipping method code already exists"
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-2.4: Update Shipping Method (Admin)
**Endpoint:** `PUT /api/v1/shipping-methods/admin/:id`  
**Auth:** Admin token required  
**Input:**
```json
{
  "name": "Express Delivery (Updated)",
  "baseCost": 200,
  "isActive": true
}
```
**Expected Output:**
```json
{
  "success": true,
  "message": "Shipping method updated successfully",
  "data": {
    "id": "cly...",
    "code": "express",
    "name": "Express Delivery (Updated)",
    "baseCost": 200,
    "isActive": true
  }
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-2.5: Update Shipping Method - Invalid ID (Should Fail)
**Endpoint:** `PUT /api/v1/shipping-methods/admin/:id`  
**Auth:** Admin token required  
**Input:** Non-existent ID  
**Expected Output:**
```json
{
  "success": false,
  "message": "Shipping method not found"
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-2.6: Delete Unused Shipping Method (Admin)
**Endpoint:** `DELETE /api/v1/shipping-methods/admin/:id`  
**Auth:** Admin token required  
**Input:** ID of shipping method with no orders  
**Expected Output:**
```json
{
  "success": true,
  "message": "Shipping method deleted successfully"
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-2.7: Delete Shipping Method in Use (Should Fail)
**Endpoint:** `DELETE /api/v1/shipping-methods/admin/:id`  
**Auth:** Admin token required  
**Input:** ID of shipping method with existing orders  
**Expected Output:**
```json
{
  "success": false,
  "message": "Cannot delete shipping method. X orders use this method. Set to inactive instead."
}
```
**Status:** ☐ Pass ☐ Fail

---

### 3. Order Total Validation Tests

#### TC-3.1: Create Order with Valid Total
**Endpoint:** `POST /api/v1/orders`  
**Auth:** User token or guest with CSRF  
**Input:**
```json
{
  "shippingAddress": {
    "fullName": "Test User",
    "phoneNumber": "+923001234567",
    "addressLine1": "123 Test Street",
    "city": "Karachi",
    "state": "Sindh",
    "postalCode": "75600",
    "country": "Pakistan"
  },
  "billingAddress": { /* same as shipping */ },
  "paymentMethod": "COD",
  "shippingMethodId": "clx...",
  "expectedTotal": 1150,
  "sameAsShipping": true
}
```
**Cart State:**
- Subtotal: 1000
- Shipping: 150 (express)
- Discount: 0
- Total: 1150

**Expected Output:**
```json
{
  "success": true,
  "data": {
    "id": "clx...",
    "orderNumber": "ORD-20260804-XXXX",
    "subtotal": 1000,
    "shippingCost": 150,
    "discountAmount": 0,
    "tax": 0,
    "total": 1150,
    "shippingMethod": {
      "id": "clx...",
      "name": "Express Delivery",
      "duration": "2-3 business days"
    }
  }
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-3.2: Create Order with Price Mismatch (Should Fail)
**Endpoint:** `POST /api/v1/orders`  
**Auth:** User token or guest with CSRF  
**Input:**
```json
{
  "shippingAddress": { /* valid */ },
  "billingAddress": { /* valid */ },
  "paymentMethod": "COD",
  "shippingMethodId": "clx...",
  "expectedTotal": 900,  // Manipulated total
  "sameAsShipping": true
}
```
**Cart State:**
- Subtotal: 1000
- Shipping: 150 (express)
- Expected: 900 (manipulated)
- Calculated: 1150

**Expected Output:**
```json
{
  "success": false,
  "message": "Price mismatch detected. Please refresh your cart and try again."
}
```
**Validation:**
- Order should NOT be created
- Stock should NOT be decremented
- Promo code usage should NOT increment
**Status:** ☐ Pass ☐ Fail

---

#### TC-3.3: Create Order with Promo Code and Valid Total
**Endpoint:** `POST /api/v1/orders`  
**Auth:** User token  
**Input:**
```json
{
  "shippingAddress": { /* valid */ },
  "billingAddress": { /* valid */ },
  "paymentMethod": "COD",
  "shippingMethodId": "clx...",
  "promoCode": "IBD10",
  "expectedTotal": 1050,
  "sameAsShipping": true
}
```
**Cart State:**
- Subtotal: 1000
- Shipping: 150
- Discount: 100 (10% of 1000)
- Total: 1050

**Expected Output:**
```json
{
  "success": true,
  "data": {
    "orderNumber": "ORD-20260804-XXXX",
    "subtotal": 1000,
    "shippingCost": 150,
    "discountAmount": 100,
    "total": 1050,
    "shippingMethod": {
      "name": "Express Delivery"
    },
    "promoCode": {
      "code": "IBD10",
      "discountAmount": 100
    }
  }
}
```
**Validation:**
- Promo code usage count incremented
- Order total matches calculation
**Status:** ☐ Pass ☐ Fail

---

#### TC-3.4: Create Order with Invalid Shipping Method (Should Fail)
**Endpoint:** `POST /api/v1/orders`  
**Auth:** User token  
**Input:**
```json
{
  "shippingAddress": { /* valid */ },
  "billingAddress": { /* valid */ },
  "paymentMethod": "COD",
  "shippingMethodId": "invalid-id-123",
  "expectedTotal": 1000,
  "sameAsShipping": true
}
```
**Expected Output:**
```json
{
  "success": false,
  "message": "Shipping method not found"
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-3.5: Create Order without Shipping Method (Should Fail)
**Endpoint:** `POST /api/v1/orders`  
**Auth:** User token  
**Input:**
```json
{
  "shippingAddress": { /* valid */ },
  "billingAddress": { /* valid */ },
  "paymentMethod": "COD",
  "expectedTotal": 1000,
  "sameAsShipping": true
}
```
**Expected Output:**
```json
{
  "success": false,
  "message": "Shipping method is required"
}
```
**Status:** ☐ Pass ☐ Fail

---

### 4. Frontend Integration Tests

#### TC-4.1: Checkout Page - Load Shipping Methods
**Page:** `/checkout`  
**Steps:**
1. Add items to cart
2. Navigate to checkout page
3. Observe shipping method section

**Expected Behavior:**
- Shipping methods load from API
- Display loading state while fetching
- Show all active shipping methods
- Methods sorted by displayOrder
- Each method shows: name, duration, cost
- First method auto-selected by default
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.2: Checkout Page - Select Different Shipping Method
**Page:** `/checkout`  
**Steps:**
1. Load checkout page with items in cart
2. Wait for shipping methods to load
3. Select "Express Delivery" (Rs. 150)
4. Observe order summary

**Expected Behavior:**
- Shipping cost updates to Rs. 150
- Total recalculates correctly
- Selected method highlighted visually
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.3: Checkout Page - Free Shipping Method
**Page:** `/checkout`  
**Steps:**
1. Load checkout page
2. Select "Standard Delivery" (Free)
3. Observe order summary

**Expected Behavior:**
- Shipping cost shows "Free" or Rs. 0
- Total equals subtotal (minus any discount)
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.4: Checkout Page - No Shipping Methods Available
**Page:** `/checkout`  
**Steps:**
1. Disable all shipping methods in admin
2. Load checkout page

**Expected Behavior:**
- Shows "No shipping methods available" message
- Cannot proceed to place order
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.5: Admin Page - Create Shipping Method
**Page:** `/admin/shipping-methods`  
**Steps:**
1. Login as admin
2. Navigate to shipping methods page
3. Click "Add Method"
4. Fill form:
   - Name: "Test Delivery"
   - Code: "test-delivery"
   - Duration: "3-5 days"
   - Base Cost: 75
   - Active: Yes
5. Submit

**Expected Behavior:**
- Modal opens with empty form
- Form validates required fields
- Success message shown
- New method appears in list
- Method immediately available on checkout page
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.6: Admin Page - Edit Shipping Method
**Page:** `/admin/shipping-methods`  
**Steps:**
1. Login as admin
2. Navigate to shipping methods page
3. Click "Edit" on existing method
4. Change base cost from 150 to 200
5. Submit

**Expected Behavior:**
- Modal opens with pre-filled data
- Updates save successfully
- Changes reflect immediately
- New orders use updated cost
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.7: Admin Page - Delete Unused Shipping Method
**Page:** `/admin/shipping-methods`  
**Steps:**
1. Login as admin
2. Navigate to shipping methods page
3. Click "Delete" on method with no orders
4. Confirm deletion

**Expected Behavior:**
- Confirmation modal appears
- After confirm, method deleted
- Success message shown
- Method removed from list
- Method no longer appears on checkout
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.8: Admin Page - Delete Shipping Method in Use
**Page:** `/admin/shipping-methods`  
**Steps:**
1. Login as admin
2. Navigate to shipping methods page
3. Click "Delete" on method used by orders
4. Confirm deletion

**Expected Behavior:**
- Deletion fails with error message
- Error explains method is in use
- Suggests setting to inactive instead
- Method remains in list
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.9: Admin Page - Deactivate Shipping Method
**Page:** `/admin/shipping-methods`  
**Steps:**
1. Login as admin
2. Navigate to shipping methods page
3. Click "Edit" on active method
4. Uncheck "Active" checkbox
5. Submit

**Expected Behavior:**
- Method marked as inactive
- Badge changes to "Inactive"
- Method no longer appears on checkout page
- Existing orders with this method unaffected
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.10: Checkout Page - Place Order with Shipping Method
**Page:** `/checkout`  
**Steps:**
1. Complete checkout form
2. Select shipping method
3. Apply promo code (optional)
4. Review and place order

**Expected Behavior:**
- Order created successfully
- Order includes shippingMethodId
- Total validated correctly
- Shipping method details in order confirmation
- Order summary shows shipping cost breakdown
**Status:** ☐ Pass ☐ Fail

---

### 5. Edge Cases & Security Tests

#### TC-5.1: Guest Checkout with Shipping Method
**Endpoint:** `POST /api/v1/orders`  
**Auth:** None (guest with CSRF)  
**Input:**
```json
{
  "guestEmail": "guest@example.com",
  "guestPhone": "+923001234567",
  "shippingAddress": { /* valid */ },
  "billingAddress": { /* valid */ },
  "paymentMethod": "COD",
  "shippingMethodId": "clx...",
  "expectedTotal": 1150,
  "_honeypot": "",
  "sameAsShipping": true
}
```
**Expected Output:**
- Order created successfully
- Shipping method stored correctly
- Total validated
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.2: Order Total Calculation Precision
**Scenario:** Test floating-point precision  
**Cart State:**
- Item 1: Rs. 33.33
- Item 2: Rs. 33.33
- Item 3: Rs. 33.34
- Subtotal: 100.00
- Shipping: 149.99
- Discount: 10% = 10.00
- Total: 239.99

**Expected Behavior:**
- No rounding errors
- Difference tolerance: ± 0.01
- Order accepts total of 239.99
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.3: Concurrent Order Creation - Same Shipping Method
**Scenario:** Two users place orders simultaneously with same method  
**Expected Behavior:**
- Both orders created successfully
- No race conditions
- Both orders reference same shipping method
- Shipping cost consistent
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.4: Update Shipping Cost During Checkout
**Scenario:**
1. User loads checkout page (shipping: Rs. 150)
2. Admin changes shipping cost to Rs. 200
3. User completes checkout with old cost

**Expected Behavior:**
- Price mismatch detected
- Order rejected with error
- User prompted to refresh and retry
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.5: Inactive Shipping Method in Cart
**Scenario:**
1. User adds items to cart
2. Selects shipping method
3. Admin deactivates that method
4. User tries to place order

**Expected Behavior:**
- Order fails with "Shipping method not found"
- User redirected to select active method
**Status:** ☐ Pass ☐ Fail

---

### 6. Database & Data Integrity Tests

#### TC-6.1: Shipping Method Foreign Key Constraint
**Test:** Create order with valid shipping method, verify FK  
**Expected:** Order.shippingMethodId correctly references ShippingMethod.id  
**Status:** ☐ Pass ☐ Fail

---

#### TC-6.2: Cascade Behavior on Shipping Method Delete
**Test:** Attempt to delete shipping method with orders  
**Expected:** Delete fails with constraint error or business logic error  
**Status:** ☐ Pass ☐ Fail

---

#### TC-6.3: Order Displays Correct Shipping Details
**Test:** Query order with shipping method  
**Expected:**
- Order includes shippingMethod relation
- Shows name, duration from time of order
- Historical data preserved even if method later deleted
**Status:** ☐ Pass ☐ Fail

---

#### TC-6.4: Index Performance
**Test:** Query orders by shipping method  
**SQL:** `SELECT * FROM orders WHERE shipping_method_id = 'clx...'`  
**Expected:**
- Query uses index
- Performance < 100ms for 10k+ orders
**Status:** ☐ Pass ☐ Fail

---

## Summary

**Total Test Cases:** 45  
**Passed:** ___  
**Failed:** ___  
**Blocked:** ___  
**Not Run:** ___  

---

## Notes

### Known Issues
- None identified

### Test Data Requirements
- At least 3 shipping methods (standard, express, overnight)
- Orders using various shipping methods
- Active and inactive shipping methods
- Promo codes for discount testing

### Test Environment Setup
1. Run database migrations for shipping_methods table
2. Seed initial shipping methods
3. Create test orders with different shipping methods
4. Create admin and regular user accounts
5. Ensure frontend can reach backend API

---

## Sign-off

**Tested By:** _________________  
**Date:** _________________  
**Environment:** Development / Staging / Production  
**Overall Status:** ☐ All Pass ☐ Issues Found  
**Notes:** _______________________________________________
