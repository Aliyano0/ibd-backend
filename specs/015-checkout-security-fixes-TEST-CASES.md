# Test Cases: Promo Code & Security Fixes (Spec 015)

**Spec:** 015-checkout-security-fixes.md  
**Implementation Date:** 2026-08-03  
**Test Environment:** Development/Staging  

---

## Test Case Categories

### 1. Promo Code Validation Tests

#### TC-1.1: Valid Percentage Promo Code
**Endpoint:** `POST /api/v1/promo-codes/validate`
**Input:**
```json
{
  "code": "IBD10",
  "subtotal": 1000
}
```
**Expected Output:**
```json
{
  "success": true,
  "data": {
    "valid": true,
    "code": "IBD10",
    "discountType": "PERCENTAGE",
    "discountValue": 10,
    "discountAmount": 100
  }
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-1.2: Invalid/Non-existent Promo Code
**Endpoint:** `POST /api/v1/promo-codes/validate`
**Input:**
```json
{
  "code": "INVALID123",
  "subtotal": 1000
}
```
**Expected Output:**
```json
{
  "success": true,
  "data": {
    "valid": false,
    "message": "Invalid promo code"
  }
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-1.3: Minimum Order Value Not Met
**Endpoint:** `POST /api/v1/promo-codes/validate`
**Input:**
```json
{
  "code": "SAVE20",
  "subtotal": 500
}
```
**Expected Output:**
```json
{
  "success": true,
  "data": {
    "valid": false,
    "message": "Minimum order value of Rs. 1,000 required"
  }
}
```
**Notes:** SAVE20 has minOrderValue of 1000
**Status:** ☐ Pass ☐ Fail

---

#### TC-1.4: Max Discount Cap Applied
**Endpoint:** `POST /api/v1/promo-codes/validate`
**Input:**
```json
{
  "code": "WELCOME15",
  "subtotal": 5000
}
```
**Expected Output:**
```json
{
  "success": true,
  "data": {
    "valid": true,
    "code": "WELCOME15",
    "discountType": "PERCENTAGE",
    "discountValue": 15,
    "discountAmount": 200
  }
}
```
**Notes:** WELCOME15 has 15% discount with maxDiscount of 200. 15% of 5000 = 750, but capped at 200
**Status:** ☐ Pass ☐ Fail

---

#### TC-1.5: Rate Limiting
**Endpoint:** `POST /api/v1/promo-codes/validate`
**Action:** Make 11 validation requests within 15 minutes
**Expected:** First 10 succeed, 11th returns 429 Too Many Requests
**Status:** ☐ Pass ☐ Fail

---

### 2. Order Creation with Promo Code Tests

#### TC-2.1: Create Order with Valid Promo Code
**Endpoint:** `POST /api/v1/orders`
**Prerequisites:** Get CSRF token first
**Input:**
```json
{
  "items": [
    {
      "productId": "valid-product-id",
      "quantity": 2
    }
  ],
  "shippingAddress": {
    "fullName": "Test User",
    "phoneNumber": "03001234567",
    "addressLine1": "123 Test Street",
    "city": "Karachi",
    "state": "Sindh",
    "postalCode": "75600",
    "country": "Pakistan"
  },
  "paymentMethod": "COD",
  "sameAsShipping": true,
  "promoCode": "IBD10",
  "expectedTotal": 1800,
  "guestEmail": "test@example.com",
  "guestPhone": "03001234567",
  "guestFullName": "Test User"
}
```
**Expected:**
- Order created successfully
- `discountAmount` = 10% of subtotal
- `promoCodeId` stored in order
- Promo code `usageCount` incremented by 1
**Status:** ☐ Pass ☐ Fail

---

#### TC-2.2: Order with Price Mismatch Detection
**Endpoint:** `POST /api/v1/orders`
**Input:** Same as TC-2.1 but with `expectedTotal: 1500` (incorrect)
**Expected:**
```json
{
  "success": false,
  "message": "Price mismatch detected. Please refresh your cart and try again."
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-2.3: Per-User Promo Limit
**Prerequisites:** 
1. User already used SAVE20 once (perUserLimit = 1)
2. User is authenticated
**Endpoint:** `POST /api/v1/orders`
**Input:** Order with `promoCode: "SAVE20"`
**Expected:**
```json
{
  "success": false,
  "message": "You have already used this promo code the maximum number of times"
}
```
**Status:** ☐ Pass ☐ Fail

---

### 3. Stock Race Condition Tests

#### TC-3.1: Concurrent Order Prevention
**Setup:** Product has stockQuantity = 5
**Action:** 
1. Simulate 3 concurrent order requests
2. Each requesting quantity = 3
**Expected:**
- First order succeeds, stock reduced to 2
- Second and third orders fail with "Insufficient stock" error
**Status:** ☐ Pass ☐ Fail

---

#### TC-3.2: Atomic Stock Decrement
**Setup:** Product has stockQuantity = 10
**Action:**
1. Start order transaction
2. Attempt to reduce stock by 5
3. Verify stock is only decremented if >= 5
**Expected:**
- Stock decremented atomically
- No partial updates
**Status:** ☐ Pass ☐ Fail

---

### 4. CSRF Protection Tests

#### TC-4.1: Get CSRF Token
**Endpoint:** `GET /api/v1/csrf-token`
**Expected Output:**
```json
{
  "success": true,
  "csrfToken": "64-character-hex-string"
}
```
**Expected Cookies:**
- `XSRF-TOKEN` (readable by frontend)
- `XSRF-SIGNATURE` (httpOnly)
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.2: Order Creation Without CSRF Token (Guest)
**Endpoint:** `POST /api/v1/orders`
**Headers:** No `X-XSRF-TOKEN` header
**Expected:**
```json
{
  "success": false,
  "message": "CSRF token missing"
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.3: Order Creation With Valid CSRF Token (Guest)
**Endpoint:** `POST /api/v1/orders`
**Headers:** `X-XSRF-TOKEN: {token from TC-4.1}`
**Cookies:** `XSRF-TOKEN` and `XSRF-SIGNATURE` from TC-4.1
**Expected:** Order created successfully
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.4: CSRF Token Mismatch
**Endpoint:** `POST /api/v1/orders`
**Headers:** `X-XSRF-TOKEN: different-token`
**Cookies:** Original tokens from TC-4.1
**Expected:**
```json
{
  "success": false,
  "message": "CSRF token mismatch"
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-4.5: Authenticated User Skips CSRF
**Endpoint:** `POST /api/v1/orders`
**Headers:** `Authorization: Bearer {valid-jwt}`
**Expected:** Order created successfully without CSRF token (JWT is sufficient)
**Status:** ☐ Pass ☐ Fail

---

### 5. Admin Promo Code Management Tests

#### TC-5.1: Create Promo Code (Admin)
**Endpoint:** `POST /api/v1/admin/promo-codes`
**Headers:** `Authorization: Bearer {admin-jwt}`
**Input:**
```json
{
  "code": "NEWPROMO",
  "discountType": "PERCENTAGE",
  "discountValue": 25,
  "minOrderValue": 2000,
  "usageLimit": 100,
  "perUserLimit": 1,
  "startDate": "2026-08-03T00:00:00Z",
  "endDate": "2026-12-31T23:59:59Z"
}
```
**Expected:** Promo code created with status 201
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.2: Get All Promo Codes (Admin)
**Endpoint:** `GET /api/v1/admin/promo-codes?isActive=true`
**Headers:** `Authorization: Bearer {admin-jwt}`
**Expected:** Array of active promo codes
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.3: Get Promo Code Statistics (Admin)
**Endpoint:** `GET /api/v1/admin/promo-codes/{id}/stats`
**Headers:** `Authorization: Bearer {admin-jwt}`
**Expected:**
```json
{
  "promoCode": { ... },
  "stats": {
    "totalOrders": 5,
    "totalDiscountGiven": 500,
    "remainingUses": 95
  },
  "recentOrders": [...]
}
```
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.4: Update Promo Code (Admin)
**Endpoint:** `PUT /api/v1/admin/promo-codes/{id}`
**Headers:** `Authorization: Bearer {admin-jwt}`
**Input:**
```json
{
  "isActive": false
}
```
**Expected:** Promo code deactivated
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.5: Delete Unused Promo Code (Admin)
**Endpoint:** `DELETE /api/v1/admin/promo-codes/{id}`
**Prerequisites:** Promo code has 0 orders
**Expected:** Promo code deleted (200)
**Status:** ☐ Pass ☐ Fail

---

#### TC-5.6: Cannot Delete Used Promo Code (Admin)
**Endpoint:** `DELETE /api/v1/admin/promo-codes/{id}`
**Prerequisites:** Promo code has > 0 orders
**Expected:**
```json
{
  "success": false,
  "message": "Cannot delete promo code. 5 orders have used this code. Set to inactive instead."
}
```
**Status:** ☐ Pass ☐ Fail

---

### 6. Integration Tests

#### TC-6.1: Complete Guest Checkout Flow
**Steps:**
1. Get CSRF token
2. Validate promo code
3. Create order with promo code and CSRF token
4. Verify order created with correct discount
5. Verify promo usage incremented
6. Verify stock decremented
**Expected:** All steps succeed
**Status:** ☐ Pass ☐ Fail

---

#### TC-6.2: Complete Authenticated Checkout Flow
**Steps:**
1. Login and get JWT
2. Validate promo code
3. Create order with promo code (no CSRF needed)
4. Verify order created with correct discount
**Expected:** All steps succeed
**Status:** ☐ Pass ☐ Fail

---

## Load Testing

### LT-1: Concurrent Order Stress Test
**Scenario:** 100 concurrent users placing orders
**Duration:** 5 minutes
**Expected:**
- No oversold inventory
- All orders have correct totals
- Response time p95 < 500ms
- Error rate < 1%
**Status:** ☐ Pass ☐ Fail

---

### LT-2: Promo Validation Rate Limit Test
**Scenario:** Multiple clients hitting validation endpoint
**Expected:**
- Rate limiter enforces 10 requests per 15 min per IP
- Returns 429 after limit exceeded
**Status:** ☐ Pass ☐ Fail

---

## Security Tests

### ST-1: SQL Injection in Promo Code
**Input:** `code: "'; DROP TABLE orders; --"`
**Expected:** Sanitized, no SQL execution
**Status:** ☐ Pass ☐ Fail

---

### ST-2: XSS in Promo Code
**Input:** `code: "<script>alert('xss')</script>"`
**Expected:** Escaped, no script execution
**Status:** ☐ Pass ☐ Fail

---

### ST-3: CSRF Token Tampering
**Action:** Modify XSRF-SIGNATURE cookie
**Expected:** Request rejected with "Invalid CSRF token"
**Status:** ☐ Pass ☐ Fail

---

## Rollback Tests

### RT-1: Database Rollback
**Action:** `npx prisma migrate rollback`
**Expected:**
- Migration rolled back successfully
- Tables dropped
- Data restored
**Status:** ☐ Pass ☐ Fail

---

## Test Execution Summary

**Date:** _________  
**Tester:** _________  
**Environment:** _________  

**Results:**
- Total Tests: 35
- Passed: ___
- Failed: ___
- Skipped: ___

**Critical Issues Found:** _________

**Sign-off:** _________
