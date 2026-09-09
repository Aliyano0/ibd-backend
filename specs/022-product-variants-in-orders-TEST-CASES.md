# Test Cases: Product Variants in Cart, Orders, and Email Templates

**Feature:** 022 - Product Variants Awareness  
**Date:** 2026-09-09  
**Test Environment:** Development, Staging, Production

## Test Overview

This document covers test cases for product variant awareness throughout the cart, order, checkout flow, and email templates. Tests ensure variant information is correctly captured, stored, displayed, and maintained across the entire order lifecycle.

---

## 1. Database Schema Tests

### TC-001: Order Item Variant Fields
**Objective:** Verify new schema fields exist and accept correct data types

**Prerequisites:**
- Database migration applied
- Prisma client regenerated

**Test Steps:**
1. Create an order with variant items
2. Query the order_items table
3. Verify `variantName` column exists and accepts string or null
4. Verify `variantAttributes` column exists and accepts JSON or null

**Expected Results:**
- ✅ `variantName` field stores string values correctly
- ✅ `variantAttributes` field stores JSON objects correctly
- ✅ Both fields accept null values
- ✅ No database errors on insert/update

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## 2. Cart Service Tests

### TC-002: Get Cart with Variant Details
**Objective:** Verify cart returns variant information for items with variants

**Prerequisites:**
- User authenticated
- Product with variants exists
- Variant added to cart

**Test Steps:**
1. Add a product variant to cart via `addToCart()`
2. Call `getCart()` API endpoint
3. Inspect response for cart item with variant

**Expected Results:**
```json
{
  "items": [{
    "id": "cart_item_123",
    "productId": "prod_456",
    "variantId": "var_789",
    "product": { "name": "Notebook", "price": 150 },
    "variant": {
      "id": "var_789",
      "name": "A4 - Blue Cover",
      "price": 150,
      "attributes": { "Size": "A4", "Color": "Blue" },
      "stockQuantity": 45,
      "isActive": true,
      "images": [...]
    },
    "effectivePrice": 150,
    "itemTotal": 300
  }]
}
```

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-003: Get Cart without Variants
**Objective:** Verify cart works correctly for products without variants

**Prerequisites:**
- User authenticated
- Product without variants exists

**Test Steps:**
1. Add a product (no variant) to cart
2. Call `getCart()` API endpoint
3. Inspect response

**Expected Results:**
- ✅ Cart item has `variantId` as null
- ✅ `variant` field is null
- ✅ `effectivePrice` equals product price
- ✅ No errors in response

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-004: Cart with Mixed Items
**Objective:** Verify cart handles both variant and non-variant items

**Prerequisites:**
- User authenticated
- Products with and without variants exist

**Test Steps:**
1. Add product without variant to cart
2. Add product with variant to cart
3. Call `getCart()` API endpoint

**Expected Results:**
- ✅ Both items appear in cart
- ✅ Variant item has complete variant data
- ✅ Non-variant item has null variant data
- ✅ Total calculations are correct

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-005: Effective Price Calculation
**Objective:** Verify cart uses variant price when available

**Prerequisites:**
- Product with variant exists
- Variant price differs from base product price

**Test Steps:**
1. Add variant to cart (variant price: 200, product price: 150)
2. Call `getCart()` API endpoint
3. Check `effectivePrice` and `itemTotal`

**Expected Results:**
- ✅ `effectivePrice` equals variant price (200)
- ✅ `itemTotal` = effectivePrice × quantity
- ✅ Cart subtotal reflects variant pricing

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## 3. Order Service Tests

### TC-006: Create Order with Variants (Authenticated)
**Objective:** Verify order captures variant details for authenticated users

**Prerequisites:**
- User authenticated
- Cart has items with variants

**Test Steps:**
1. Add variant products to cart
2. Proceed to checkout
3. Create order
4. Query created order from database

**Expected Results:**
```json
{
  "items": [{
    "productName": "Notebook",
    "sku": "NB-A4-BLUE",
    "variantName": "A4 - Blue Cover",
    "variantAttributes": { "Size": "A4", "Color": "Blue" },
    "quantity": 2,
    "unitPrice": 150,
    "totalPrice": 300
  }]
}
```

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-007: Create Order with Variants (Guest)
**Objective:** Verify order captures variant details for guest checkout

**Prerequisites:**
- User not authenticated
- Guest checkout data prepared

**Test Steps:**
1. Prepare guest order data with variant items
2. Submit order via `createOrder()` as guest
3. Query created order from database

**Expected Results:**
- ✅ Order created successfully
- ✅ `variantName` stored correctly
- ✅ `variantAttributes` stored as JSON
- ✅ Guest email and phone stored

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-008: Create Order without Variants
**Objective:** Verify order works correctly for non-variant products

**Prerequisites:**
- Cart has products without variants

**Test Steps:**
1. Add non-variant product to cart
2. Create order
3. Query order items

**Expected Results:**
- ✅ Order created successfully
- ✅ `variantName` is null
- ✅ `variantAttributes` is null
- ✅ Product SKU used (not variant SKU)

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-009: Order with Mixed Items
**Objective:** Verify order handles both variant and non-variant items

**Prerequisites:**
- Cart has mix of variant and non-variant items

**Test Steps:**
1. Add variant product to cart
2. Add non-variant product to cart
3. Create order
4. Query all order items

**Expected Results:**
- ✅ All items included in order
- ✅ Variant items have variant data
- ✅ Non-variant items have null variant data
- ✅ Pricing correct for both types

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-010: Variant Stock Validation
**Objective:** Verify stock check uses variant stock, not product stock

**Prerequisites:**
- Product has variant with low stock
- Product base stock is high

**Test Steps:**
1. Attempt to order quantity exceeding variant stock
2. Submit order

**Expected Results:**
- ✅ Order rejected with stock error
- ✅ Error message mentions variant name
- ✅ Error shows available variant stock
- ✅ Product stock not used for validation

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-011: Variant Attributes Parsing
**Objective:** Verify variant attributes parse correctly from JSON string

**Prerequisites:**
- Variant has attributes stored as JSON string

**Test Steps:**
1. Create order with variant
2. Check email data preparation
3. Verify attributes are parsed to object

**Expected Results:**
- ✅ String attributes parsed to object
- ✅ Parse errors handled gracefully
- ✅ Object attributes passed through unchanged
- ✅ Null attributes handled correctly

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## 4. Email Template Tests

### TC-012: Customer Receipt with Variants
**Objective:** Verify customer email displays variant information correctly

**Prerequisites:**
- Order with variants created
- Email service configured

**Test Steps:**
1. Create order with variant items
2. Trigger order confirmation email
3. Inspect rendered email HTML

**Expected Results:**
- ✅ Product name displayed
- ✅ Variant name appears below product name
- ✅ Variant attributes render as chips/pills
- ✅ SKU shows variant SKU
- ✅ Layout is clean and readable

**Visual Check:**
```
Notebook
A4 - Blue Cover
SKU: NB-A4-BLUE
[Size: A4] [Color: Blue]
Qty: 2    Rs. 150    Rs. 300
```

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-013: Customer Receipt without Variants
**Objective:** Verify email works correctly without variant data

**Prerequisites:**
- Order without variants created

**Test Steps:**
1. Create order with non-variant items
2. Trigger order confirmation email
3. Inspect rendered email HTML

**Expected Results:**
- ✅ Email renders without errors
- ✅ No variant name or chips displayed
- ✅ Layout remains consistent
- ✅ Product information complete

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-014: Admin Notification with Variants
**Objective:** Verify admin email displays variant information

**Prerequisites:**
- Order with variants created
- Admin email configured

**Test Steps:**
1. Create order with variant items
2. Trigger admin notification email
3. Inspect rendered email HTML

**Expected Results:**
- ✅ Order number and customer info displayed
- ✅ Variant name appears below product name
- ✅ Variant attributes render as chips
- ✅ Emphasized variant info for fulfillment
- ✅ Stock check reminder visible

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-015: Email with Special Characters in Attributes
**Objective:** Verify special characters in attributes render safely

**Prerequisites:**
- Variant with special characters (quotes, <, >, &)

**Test Steps:**
1. Create variant with attributes: `{ "Note": "Size > 10\" x 8\"" }`
2. Create order with this variant
3. Send order confirmation email
4. Inspect HTML rendering

**Expected Results:**
- ✅ Special characters HTML-escaped
- ✅ No broken HTML tags
- ✅ Attributes display correctly
- ✅ No XSS vulnerabilities

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-016: Email with Long Attribute Values
**Objective:** Verify long attribute values don't break layout

**Prerequisites:**
- Variant with very long attribute value

**Test Steps:**
1. Create variant with long attribute: `{ "Description": "This is a very long description..." }`
2. Create order
3. Send email

**Expected Results:**
- ✅ Email layout not broken
- ✅ Text wraps or truncates appropriately
- ✅ Other elements still visible
- ✅ Email renders in common clients (Gmail, Outlook)

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## 5. Frontend Display Tests

### TC-017: Cart Page Variant Display (Mobile)
**Objective:** Verify variant label displays correctly on mobile

**Prerequisites:**
- Browser width < 768px
- Cart has variant items

**Test Steps:**
1. Add variant product to cart
2. Navigate to cart page
3. Inspect mobile layout

**Expected Results:**
- ✅ Variant label appears below product name
- ✅ Text uses smaller font and gray color
- ✅ Label doesn't wrap awkwardly
- ✅ Layout remains clean

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-018: Cart Page Variant Display (Desktop)
**Objective:** Verify variant label displays correctly on desktop

**Prerequisites:**
- Browser width ≥ 768px
- Cart has variant items

**Test Steps:**
1. Add variant product to cart
2. Navigate to cart page
3. Inspect desktop grid layout

**Expected Results:**
- ✅ Variant label in product column
- ✅ Text truncates if too long
- ✅ Alignment maintained across rows
- ✅ No layout shift

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-019: Checkout Summary Variant Display
**Objective:** Verify variant label displays in checkout order summary

**Prerequisites:**
- Cart has variant items
- User in checkout flow

**Test Steps:**
1. Add variant to cart
2. Proceed to checkout
3. Inspect order summary sidebar

**Expected Results:**
- ✅ Variant label visible below product name
- ✅ Uses appropriate gray shade
- ✅ Truncates to fit sidebar width
- ✅ Price calculations correct

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-020: Multiple Variants of Same Product
**Objective:** Verify different variants appear as separate cart lines

**Prerequisites:**
- Product with multiple variants exists

**Test Steps:**
1. Add "Size: Small" variant to cart
2. Add "Size: Large" variant of same product to cart
3. View cart

**Expected Results:**
- ✅ Two separate line items appear
- ✅ Each shows correct variant label
- ✅ Prices calculated per variant
- ✅ Quantities independent

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-021: Variant Label Truncation
**Objective:** Verify long variant labels truncate with ellipsis

**Prerequisites:**
- Variant with very long name

**Test Steps:**
1. Create variant with name > 50 characters
2. Add to cart
3. View on desktop

**Expected Results:**
- ✅ Label truncates with "..."
- ✅ Layout doesn't break
- ✅ Full text visible on hover (browser default)
- ✅ Other columns aligned correctly

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## 6. Integration Tests

### TC-022: End-to-End Variant Order Flow
**Objective:** Complete order flow with variant from start to finish

**Test Steps:**
1. Browse products and select variant on PDP
2. Add variant to cart
3. View cart and verify variant display
4. Proceed to checkout
5. Complete checkout (authenticated user)
6. Verify order confirmation page
7. Check email (customer and admin)
8. Query order in database

**Expected Results:**
- ✅ Variant visible at every step
- ✅ Correct variant name maintained throughout
- ✅ Pricing consistent with variant price
- ✅ Database stores complete variant data
- ✅ Emails display variant information
- ✅ Admin can fulfill correct variant

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-023: Guest Checkout with Variants
**Objective:** Complete guest order with variants

**Test Steps:**
1. Without logging in, add variant to cart
2. Proceed to checkout as guest
3. Fill guest information
4. Complete order
5. Check order confirmation
6. Verify email received

**Expected Results:**
- ✅ Guest checkout works with variants
- ✅ Variant data captured in order
- ✅ Confirmation email shows variant
- ✅ Order trackable with order number

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-024: Variant Product Deleted After Order
**Objective:** Verify orders retain variant data even if variant deleted

**Prerequisites:**
- Order with variant created

**Test Steps:**
1. Create order with variant "Size: Large"
2. Delete the variant from product catalog
3. Query the order
4. View order in admin panel

**Expected Results:**
- ✅ Order still displays variant name "Size: Large"
- ✅ Variant attributes still visible
- ✅ No errors or missing data
- ✅ Historical accuracy preserved

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-025: Variant Modified After Order
**Objective:** Verify orders show original variant data, not updated

**Prerequisites:**
- Order with variant created

**Test Steps:**
1. Create order with variant "Color: Blue" priced at Rs. 150
2. Modify variant to "Color: Blue Premium" priced at Rs. 200
3. Query the order
4. Check order details

**Expected Results:**
- ✅ Order shows original name "Color: Blue"
- ✅ Order shows original price Rs. 150
- ✅ Modified variant doesn't affect historical order
- ✅ New orders use updated variant data

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## 7. Error Handling Tests

### TC-026: Invalid Variant Attributes JSON
**Objective:** Verify graceful handling of corrupted JSON

**Prerequisites:**
- Ability to directly manipulate database (test environment)

**Test Steps:**
1. Create order
2. Manually corrupt `variantAttributes` JSON in database
3. Attempt to view order
4. Send order confirmation email

**Expected Results:**
- ✅ No application crash
- ✅ Order displays without attributes
- ✅ Email renders (without attributes)
- ✅ Error logged (not shown to user)

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-027: Missing Variant Data
**Objective:** Verify handling when variant not found

**Prerequisites:**
- Cart has variantId but variant deleted from database

**Test Steps:**
1. Add variant to cart
2. Delete variant from database
3. Attempt to view cart
4. Attempt to checkout

**Expected Results:**
- ✅ Cart displays product (without variant info)
- ✅ Checkout blocks with appropriate error
- ✅ User prompted to refresh cart
- ✅ No system crash

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## 8. Performance Tests

### TC-028: Cart with Many Variants
**Objective:** Verify performance with large cart

**Prerequisites:**
- Cart with 20+ items, all with variants

**Test Steps:**
1. Add 20 variant products to cart
2. Call `getCart()` API
3. Measure response time
4. Check database query count

**Expected Results:**
- ✅ Response time < 1 second
- ✅ Queries parallelized (Promise.all)
- ✅ No N+1 query issues
- ✅ Cart displays quickly in UI

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## 9. Regression Tests

### TC-029: Non-Variant Products Still Work
**Objective:** Ensure non-variant products unaffected by changes

**Test Steps:**
1. Add product without variants to cart
2. Complete checkout
3. Verify order and email

**Expected Results:**
- ✅ Cart works as before
- ✅ Order creation successful
- ✅ Emails render correctly
- ✅ No variant-related errors

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

### TC-030: Existing Orders Unaffected
**Objective:** Verify old orders without variant data still work

**Prerequisites:**
- Orders created before this feature

**Test Steps:**
1. Query old order (created before migration)
2. View order details in admin
3. Attempt to resend confirmation email

**Expected Results:**
- ✅ Old orders load without errors
- ✅ Display shows product info (no variant)
- ✅ Email sends successfully
- ✅ No data corruption

**Status:** ⬜ Not Tested | ✅ Passed | ❌ Failed

---

## Test Execution Summary

| Category | Total Tests | Passed | Failed | Not Tested |
|----------|-------------|--------|--------|------------|
| Database Schema | 1 | 0 | 0 | 1 |
| Cart Service | 4 | 0 | 0 | 4 |
| Order Service | 6 | 0 | 0 | 6 |
| Email Templates | 5 | 0 | 0 | 5 |
| Frontend Display | 5 | 0 | 0 | 5 |
| Integration | 4 | 0 | 0 | 4 |
| Error Handling | 2 | 0 | 0 | 2 |
| Performance | 1 | 0 | 0 | 1 |
| Regression | 2 | 0 | 0 | 2 |
| **TOTAL** | **30** | **0** | **0** | **30** |

---

## Test Environment Setup

### Prerequisites
- Development database with test data
- Sample products with and without variants
- Email service configured (or stubbed for testing)
- Test user accounts (authenticated and guest)

### Test Data Required

**Product without Variant:**
- Name: "Basic Pen"
- Price: Rs. 50
- Stock: 100

**Product with Variants:**
- Name: "Notebook"
- Base Price: Rs. 100
- Variants:
  - "A4 - Blue" (Rs. 150, Stock: 50, Attributes: {Size: "A4", Color: "Blue"})
  - "A5 - Red" (Rs. 120, Stock: 30, Attributes: {Size: "A5", Color: "Red"})
  - "Letter - Green" (Rs. 140, Stock: 40, Attributes: {Size: "Letter", Color: "Green"})

### Test Accounts
- **Authenticated User:** test@example.com / password123
- **Admin User:** admin@example.com / admin123
- **Guest:** Use unique email per test run

---

## Notes for QA Team

1. **Email Testing:** Use Mailtrap or similar service to inspect emails without sending to real addresses
2. **Mobile Testing:** Use Chrome DevTools responsive mode or actual devices
3. **Database Inspection:** Use Prisma Studio or direct SQL queries to verify data
4. **API Testing:** Use Postman collection (create if needed)
5. **Performance:** Use browser DevTools Network tab to measure API response times

---

## Bug Reporting Template

**Bug ID:** BUG-VR-XXX  
**Test Case:** TC-XXX  
**Severity:** Critical / High / Medium / Low  
**Description:** Brief description of the issue  
**Steps to Reproduce:**
1. Step 1
2. Step 2
3. Step 3

**Expected Result:** What should happen  
**Actual Result:** What actually happened  
**Screenshots:** Attach if applicable  
**Environment:** Dev / Staging / Production  
**Browser:** Chrome 96 / Safari 15 / etc.  

---

**Test Plan Created By:** Development Team  
**Test Execution By:** QA Team  
**Review Date:** 2026-09-09
