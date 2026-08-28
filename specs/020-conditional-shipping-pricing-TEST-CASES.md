# Test Cases: Conditional Shipping Pricing Feature

**Spec:** 020-conditional-shipping-pricing.md  
**Date:** 2026-08-28  
**Status:** Ready for Testing  

---

## Test Environment Setup

### Prerequisites
- Backend server running on `http://localhost:4000`
- Frontend server running on `http://localhost:3000`
- Admin user account with credentials
- Test database with clean state
- Sample products in database (various price points)

### Test Data Setup
```sql
-- Create test shipping methods
INSERT INTO shipping_methods (id, name, code, duration, base_cost, free_shipping_threshold, conditional_cost, is_active, display_order)
VALUES 
  ('test-standard', 'Test Standard', 'test-standard', '3-5 days', 150, 1000, 200, true, 1),
  ('test-express', 'Test Express', 'test-express', '1-2 days', 300, 2000, 350, true, 2),
  ('test-legacy', 'Test Legacy', 'test-legacy', '5-7 days', 100, NULL, NULL, true, 3);
```

---

## 1. Backend API Tests

### 1.1 Create Shipping Method with Conditional Pricing

**Test Case ID:** BE-CREATE-001  
**Priority:** High  
**Category:** Backend API

**Steps:**
1. Authenticate as admin
2. POST to `/api/v1/shipping-methods/admin`
3. Send payload:
```json
{
  "name": "Standard Delivery",
  "code": "standard-delivery",
  "duration": "3-5 business days",
  "baseCost": 150,
  "freeShippingThreshold": 1000,
  "conditionalCost": 200,
  "isActive": true,
  "displayOrder": 1
}
```

**Expected Result:**
- Status: 201 Created
- Response includes all fields
- `freeShippingThreshold` = 1000
- `conditionalCost` = 200
- Method created in database

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  
**Notes:** ___________

---

### 1.2 Create Shipping Method without Conditional Pricing

**Test Case ID:** BE-CREATE-002  
**Priority:** High  
**Category:** Backend API

**Steps:**
1. Authenticate as admin
2. POST to `/api/v1/shipping-methods/admin`
3. Send payload with `freeShippingThreshold: null` and `conditionalCost: null`

**Expected Result:**
- Status: 201 Created
- Fields stored as NULL in database
- Behaves like legacy method

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.3 Update Method to Add Conditional Pricing

**Test Case ID:** BE-UPDATE-001  
**Priority:** High  
**Category:** Backend API

**Steps:**
1. Create method without threshold
2. PUT to `/api/v1/shipping-methods/admin/:id`
3. Update with threshold and conditional cost

**Expected Result:**
- Status: 200 OK
- Method updated successfully
- New values stored in database

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.4 Update Method to Remove Conditional Pricing

**Test Case ID:** BE-UPDATE-002  
**Priority:** High  
**Category:** Backend API

**Steps:**
1. Create method with threshold
2. PUT to `/api/v1/shipping-methods/admin/:id`
3. Set `freeShippingThreshold: null`, `conditionalCost: null`

**Expected Result:**
- Status: 200 OK
- Fields set to NULL in database
- Reverts to legacy behavior

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.5 Validate Negative Threshold

**Test Case ID:** BE-VALIDATE-001  
**Priority:** Medium  
**Category:** Backend Validation

**Steps:**
1. POST to `/api/v1/shipping-methods/admin`
2. Send `freeShippingThreshold: -100`

**Expected Result:**
- Status: 400 Bad Request
- Error: "Free shipping threshold must be non-negative"

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.6 Validate Negative Conditional Cost

**Test Case ID:** BE-VALIDATE-002  
**Priority:** Medium  
**Category:** Backend Validation

**Steps:**
1. POST to `/api/v1/shipping-methods/admin`
2. Send `conditionalCost: -50`

**Expected Result:**
- Status: 400 Bad Request
- Error: "Conditional cost must be non-negative"

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.7 Calculate Shipping Cost - Below Threshold

**Test Case ID:** BE-CALC-001  
**Priority:** Critical  
**Category:** Business Logic

**Steps:**
1. Create method: threshold = 1000, conditionalCost = 200
2. Call `calculateShippingCost(methodId, 500)`

**Expected Result:**
- Returns: 200
- Uses conditional cost

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.8 Calculate Shipping Cost - At Threshold

**Test Case ID:** BE-CALC-002  
**Priority:** Critical  
**Category:** Business Logic

**Steps:**
1. Create method: threshold = 1000, conditionalCost = 200
2. Call `calculateShippingCost(methodId, 1000)`

**Expected Result:**
- Returns: 0
- Free shipping unlocked

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.9 Calculate Shipping Cost - Above Threshold

**Test Case ID:** BE-CALC-003  
**Priority:** Critical  
**Category:** Business Logic

**Steps:**
1. Create method: threshold = 1000, conditionalCost = 200
2. Call `calculateShippingCost(methodId, 1500)`

**Expected Result:**
- Returns: 0
- Free shipping

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.10 Calculate Shipping Cost - No Threshold Set

**Test Case ID:** BE-CALC-004  
**Priority:** High  
**Category:** Business Logic

**Steps:**
1. Create method: threshold = NULL, baseCost = 100
2. Call `calculateShippingCost(methodId, 500)`
3. Call `calculateShippingCost(methodId, 2000)`

**Expected Result:**
- Both return: 100
- Uses base cost regardless of subtotal

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.11 Calculate Shipping Cost - Threshold Set, ConditionalCost NULL

**Test Case ID:** BE-CALC-005  
**Priority:** High  
**Category:** Business Logic

**Steps:**
1. Create method: threshold = 1000, conditionalCost = NULL, baseCost = 150
2. Call `calculateShippingCost(methodId, 500)`

**Expected Result:**
- Returns: 150
- Falls back to base cost

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.12 Get Active Shipping Methods - Returns New Fields

**Test Case ID:** BE-READ-001  
**Priority:** High  
**Category:** Backend API

**Steps:**
1. Create methods with various threshold configurations
2. GET `/api/v1/shipping-methods` (public endpoint)

**Expected Result:**
- Status: 200 OK
- Response includes `freeShippingThreshold` and `conditionalCost`
- Only active methods returned

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 1.13 Get All Shipping Methods - Admin

**Test Case ID:** BE-READ-002  
**Priority:** Medium  
**Category:** Backend API

**Steps:**
1. Authenticate as admin
2. GET `/api/v1/shipping-methods/admin/all`

**Expected Result:**
- Status: 200 OK
- Returns all methods (active and inactive)
- Includes new fields

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

## 2. Frontend Admin UI Tests

### 2.1 Admin Form Displays Conditional Pricing Fields

**Test Case ID:** FE-ADMIN-001  
**Priority:** High  
**Category:** Frontend UI

**Steps:**
1. Login as admin
2. Navigate to `/admin/shipping-methods`
3. Click "Add Method"

**Expected Result:**
- Modal opens
- "Conditional Pricing" section visible
- Shows "Free Shipping Threshold" input
- Shows "Conditional Cost" input
- Both fields optional
- Helper text explains behavior

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 2.2 Admin Form - Create with Conditional Pricing

**Test Case ID:** FE-ADMIN-002  
**Priority:** High  
**Category:** Frontend UI

**Steps:**
1. Open create form
2. Fill basic fields
3. Enter Free Shipping Threshold: 1000
4. Enter Conditional Cost: 200
5. Click "Create Method"

**Expected Result:**
- Success message shown
- Modal closes
- New method appears in list
- Card shows conditional pricing badge

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 2.3 Admin Form - Live Example Updates

**Test Case ID:** FE-ADMIN-003  
**Priority:** Medium  
**Category:** Frontend UI

**Steps:**
1. Open create form
2. Enter Free Shipping Threshold: 1000
3. Enter Conditional Cost: 200

**Expected Result:**
- Example section appears
- Shows "Order Rs. 900 → Shipping: Rs. 200"
- Shows "Order Rs. 1000+ → Shipping: Free"
- Updates when values change

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 2.4 Admin Card Displays Conditional Pricing

**Test Case ID:** FE-ADMIN-004  
**Priority:** High  
**Category:** Frontend UI

**Steps:**
1. Navigate to `/admin/shipping-methods`
2. View method with conditional pricing

**Expected Result:**
- Card shows blue conditional pricing badge
- Badge displays: "Below Rs. X: Rs. Y"
- Badge displays: "Above Rs. X: Free"

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 2.5 Admin Card - No Badge for Legacy Methods

**Test Case ID:** FE-ADMIN-005  
**Priority:** Medium  
**Category:** Frontend UI

**Steps:**
1. View method without threshold (threshold = null)

**Expected Result:**
- No conditional pricing badge shown
- Only base cost displayed
- Card renders normally

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 2.6 Admin Form - Edit Pre-fills Values

**Test Case ID:** FE-ADMIN-006  
**Priority:** High  
**Category:** Frontend UI

**Steps:**
1. Click "Edit" on method with conditional pricing

**Expected Result:**
- Modal opens
- Free Shipping Threshold field pre-filled
- Conditional Cost field pre-filled
- All other fields pre-filled correctly

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 2.7 Admin Form - Clear Threshold to Disable

**Test Case ID:** FE-ADMIN-007  
**Priority:** Medium  
**Category:** Frontend UI

**Steps:**
1. Edit method with threshold
2. Clear both threshold and conditional cost
3. Save

**Expected Result:**
- Method saved successfully
- Badge removed from card
- Method reverts to legacy behavior

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

## 3. Frontend Checkout Tests

### 3.1 Free Shipping Progress Bar Appears

**Test Case ID:** FE-CHECKOUT-001  
**Priority:** Critical  
**Category:** Frontend UI

**Steps:**
1. Add items to cart (subtotal < threshold)
2. Navigate to checkout
3. Select method with threshold

**Expected Result:**
- Progress bar component visible
- Shows "Add Rs. X for Free Shipping"
- Progress bar partially filled
- Shows percentage (e.g., 70%)

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.2 Progress Bar - Correct Remaining Amount

**Test Case ID:** FE-CHECKOUT-002  
**Priority:** Critical  
**Category:** Frontend UI

**Steps:**
1. Cart subtotal: Rs. 700
2. Threshold: Rs. 1000
3. View checkout

**Expected Result:**
- Shows "Add Rs. 300 for Free Shipping"
- Remaining amount correct: 1000 - 700 = 300

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.3 Progress Bar - Updates When Cart Changes

**Test Case ID:** FE-CHECKOUT-003  
**Priority:** Critical  
**Category:** Frontend UI

**Steps:**
1. Start with cart: Rs. 500
2. Add item worth Rs. 300 (total: Rs. 800)
3. Observe progress bar

**Expected Result:**
- Progress bar updates smoothly
- Remaining amount decreases
- Percentage increases
- No page reload required

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.4 Progress Bar - Celebrates at 100%

**Test Case ID:** FE-CHECKOUT-004  
**Priority:** Medium  
**Category:** Frontend UI

**Steps:**
1. Cart subtotal: Rs. 900
2. Add item to reach Rs. 1050
3. View checkout

**Expected Result:**
- Progress bar: 100% (green)
- Message: "Free Shipping Unlocked! 🎉"
- Checkmark icon shown
- Green color scheme

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.5 Shipping Cost - Below Threshold

**Test Case ID:** FE-CHECKOUT-005  
**Priority:** Critical  
**Category:** Business Logic

**Steps:**
1. Cart subtotal: Rs. 500
2. Method: threshold = 1000, conditionalCost = 200
3. View checkout

**Expected Result:**
- Shipping cost displays: Rs. 200
- Order total includes Rs. 200
- Method card shows: Rs. 200

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.6 Shipping Cost - At Threshold

**Test Case ID:** FE-CHECKOUT-006  
**Priority:** Critical  
**Category:** Business Logic

**Steps:**
1. Cart subtotal: Rs. 1000 exactly
2. Method: threshold = 1000
3. View checkout

**Expected Result:**
- Shipping cost: FREE (Rs. 0)
- Order total excludes shipping
- Method card shows green "Free" with checkmark

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.7 Shipping Cost - Above Threshold

**Test Case ID:** FE-CHECKOUT-007  
**Priority:** Critical  
**Category:** Business Logic

**Steps:**
1. Cart subtotal: Rs. 1500
2. Method: threshold = 1000
3. View checkout

**Expected Result:**
- Shipping cost: FREE (Rs. 0)
- Progress bar: 100%
- Order total excludes shipping

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.8 Method Card - Shows Conditional Pricing Info

**Test Case ID:** FE-CHECKOUT-008  
**Priority:** High  
**Category:** Frontend UI

**Steps:**
1. View method with conditional pricing in checkout

**Expected Result:**
- Method card shows info box
- Info: "Rs. X below Rs. Y, then FREE"
- Blue information icon
- Clear, concise wording

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.9 Method Card - Highlights Free Shipping

**Test Case ID:** FE-CHECKOUT-009  
**Priority:** Medium  
**Category:** Frontend UI

**Steps:**
1. Cart qualifies for free shipping
2. View method with threshold

**Expected Result:**
- Cost shows: "✓ Free" in green
- Info box: "Free shipping unlocked! 🎉"
- Visual distinction from paid shipping

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.10 Switch Between Methods

**Test Case ID:** FE-CHECKOUT-010  
**Priority:** High  
**Category:** Frontend UI

**Steps:**
1. Select method A (threshold = 1000)
2. Switch to method B (threshold = 2000)
3. Cart: Rs. 1500

**Expected Result:**
- Method A: Shows free shipping
- Method B: Shows conditional cost
- Shipping cost recalculates on switch
- Progress bar updates to new method's threshold

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.11 Legacy Method - No Progress Bar

**Test Case ID:** FE-CHECKOUT-011  
**Priority:** Medium  
**Category:** Frontend UI

**Steps:**
1. Select method with no threshold (threshold = null)

**Expected Result:**
- No progress bar shown
- Shows fixed shipping cost
- No conditional pricing info

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 3.12 Remove Items - Cost Increases

**Test Case ID:** FE-CHECKOUT-012  
**Priority:** Critical  
**Category:** Business Logic

**Steps:**
1. Cart: Rs. 1200 (free shipping active)
2. Remove item (cart becomes Rs. 900)
3. View checkout

**Expected Result:**
- Shipping changes from FREE to Rs. 200
- Progress bar reappears
- Shows remaining amount: Rs. 100
- Order total increases by shipping cost

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

## 4. Integration Tests

### 4.1 End-to-End: Create and Use Conditional Pricing

**Test Case ID:** INT-E2E-001  
**Priority:** Critical  
**Category:** Integration

**Steps:**
1. Admin creates method with threshold = 1000, conditionalCost = 200
2. Customer adds items (subtotal = 500)
3. Customer navigates to checkout
4. Customer places order

**Expected Result:**
- Order created with shipping = Rs. 200
- Order total includes shipping
- Database stores correct values

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 4.2 End-to-End: Free Shipping Redemption

**Test Case ID:** INT-E2E-002  
**Priority:** Critical  
**Category:** Integration

**Steps:**
1. Method configured: threshold = 1000
2. Customer cart: Rs. 1100
3. Customer completes checkout

**Expected Result:**
- Order shipping cost: Rs. 0
- Order total excludes shipping
- Backend validates free shipping eligibility
- Order saved with shippingCost = 0

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 4.3 Backend Validates Shipping Cost

**Test Case ID:** INT-VALIDATE-001  
**Priority:** Critical  
**Category:** Integration

**Steps:**
1. Frontend calculates shipping: Rs. 200 (subtotal = 500)
2. User manipulates client to send shipping: Rs. 0
3. Backend receives order request

**Expected Result:**
- Backend recalculates shipping based on subtotal
- Detects price mismatch
- Rejects order with error
- Returns: "Price mismatch detected"

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 4.4 Admin Updates Threshold - Existing Orders Unaffected

**Test Case ID:** INT-UPDATE-001  
**Priority:** High  
**Category:** Integration

**Steps:**
1. Create order with method (threshold = 1000, cost = 200)
2. Admin changes threshold to 1500
3. View old order

**Expected Result:**
- Old order still shows correct cost at time of purchase
- Old order data unchanged
- New orders use new threshold

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

## 5. Edge Cases

### 5.1 Subtotal Exactly Equals Threshold

**Test Case ID:** EDGE-001  
**Priority:** High  
**Category:** Edge Case

**Steps:**
1. Threshold: Rs. 1000.00
2. Subtotal: Rs. 1000.00

**Expected Result:**
- Shipping: FREE (Rs. 0)
- Treated as eligible for free shipping

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 5.2 Subtotal One Cent Below Threshold

**Test Case ID:** EDGE-002  
**Priority:** Medium  
**Category:** Edge Case

**Steps:**
1. Threshold: Rs. 1000.00
2. Subtotal: Rs. 999.99

**Expected Result:**
- Shipping: Conditional cost
- Not eligible for free shipping
- Shows: "Add Rs. 0.01 for Free Shipping"

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 5.3 Zero Threshold

**Test Case ID:** EDGE-003  
**Priority:** Low  
**Category:** Edge Case

**Steps:**
1. Set threshold: Rs. 0

**Expected Result:**
- All orders get free shipping
- Progress bar always at 100%

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 5.4 Very High Threshold

**Test Case ID:** EDGE-004  
**Priority:** Low  
**Category:** Edge Case

**Steps:**
1. Set threshold: Rs. 100,000
2. Normal cart: Rs. 1,000

**Expected Result:**
- Shows: "Add Rs. 99,000 for Free Shipping"
- Progress bar: 1%
- Displays correctly without overflow

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 5.5 Empty Cart

**Test Case ID:** EDGE-005  
**Priority:** Medium  
**Category:** Edge Case

**Steps:**
1. Cart is empty (subtotal = 0)
2. Navigate to checkout (if possible)

**Expected Result:**
- Redirects to cart page OR
- Shows appropriate message
- No JavaScript errors

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 5.6 Multiple Rapid Cart Updates

**Test Case ID:** EDGE-006  
**Priority:** Medium  
**Category:** Edge Case

**Steps:**
1. Add 5 items rapidly (within 1 second)
2. Observe progress bar and shipping cost

**Expected Result:**
- All updates processed correctly
- Final shipping cost accurate
- No race conditions
- Progress bar ends at correct position

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 5.7 ConditionalCost Higher Than BaseCost

**Test Case ID:** EDGE-007  
**Priority:** Low  
**Category:** Edge Case

**Steps:**
1. Create method: baseCost = 100, conditionalCost = 300, threshold = 1000

**Expected Result:**
- Below threshold: Rs. 300
- Above threshold: FREE
- System allows this configuration

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

## 6. Responsive Design Tests

### 6.1 Admin Form - Mobile View

**Test Case ID:** RESP-ADMIN-001  
**Priority:** Medium  
**Category:** Responsive Design

**Device:** iPhone 13 (390x844)

**Steps:**
1. Open admin form on mobile
2. Scroll to conditional pricing section

**Expected Result:**
- All inputs accessible
- Labels readable
- Touch targets adequate (44x44px min)
- No horizontal scroll
- Example box responsive

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 6.2 Progress Bar - Mobile View

**Test Case ID:** RESP-CHECKOUT-001  
**Priority:** High  
**Category:** Responsive Design

**Device:** iPhone 13 (390x844)

**Steps:**
1. View checkout with progress bar on mobile

**Expected Result:**
- Progress bar full width
- Text readable
- Percentages visible
- No layout breaks

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 6.3 Method Cards - Tablet View

**Test Case ID:** RESP-CHECKOUT-002  
**Priority:** Medium  
**Category:** Responsive Design

**Device:** iPad (768x1024)

**Steps:**
1. View shipping method cards on tablet

**Expected Result:**
- Cards display properly
- Conditional pricing info readable
- Touch-friendly interactions
- No overlapping text

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

## 7. Performance Tests

### 7.1 Progress Bar Animation Smooth

**Test Case ID:** PERF-001  
**Priority:** Medium  
**Category:** Performance

**Steps:**
1. Add items to cart progressively
2. Observe progress bar animation

**Expected Result:**
- Animation smooth (60 FPS)
- No jank or stuttering
- Transitions fluid

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 7.2 Shipping Cost Calculation Fast

**Test Case ID:** PERF-002  
**Priority:** Medium  
**Category:** Performance

**Steps:**
1. Update cart 10 times rapidly
2. Measure response time

**Expected Result:**
- Each calculation < 50ms
- No noticeable lag
- UI remains responsive

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

## 8. Accessibility Tests

### 8.1 Progress Bar - Screen Reader

**Test Case ID:** A11Y-001  
**Priority:** High  
**Category:** Accessibility

**Steps:**
1. Enable screen reader (NVDA/JAWS)
2. Navigate to progress bar

**Expected Result:**
- Announces remaining amount
- Announces percentage
- Announces eligibility status
- Provides context

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 8.2 Admin Form - Keyboard Navigation

**Test Case ID:** A11Y-002  
**Priority:** High  
**Category:** Accessibility

**Steps:**
1. Use only keyboard (Tab, Enter)
2. Navigate through form

**Expected Result:**
- All inputs reachable
- Focus indicators visible
- Can submit with Enter
- Can dismiss with Esc

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

### 8.3 Color Contrast - WCAG AA

**Test Case ID:** A11Y-003  
**Priority:** Medium  
**Category:** Accessibility

**Steps:**
1. Use color contrast checker
2. Test all text on progress bar
3. Test conditional pricing badges

**Expected Result:**
- All text meets WCAG AA (4.5:1)
- Green colors readable
- Blue info boxes readable

**Actual Result:** ___________  
**Status:** ☐ Pass ☐ Fail  

---

## 9. Browser Compatibility Tests

### 9.1 Chrome Desktop

**Test Case ID:** BROWSER-001  
**Browser:** Chrome 120+  
**Status:** ☐ Pass ☐ Fail  
**Notes:** ___________

### 9.2 Firefox Desktop

**Test Case ID:** BROWSER-002  
**Browser:** Firefox 120+  
**Status:** ☐ Pass ☐ Fail  
**Notes:** ___________

### 9.3 Safari Desktop

**Test Case ID:** BROWSER-003  
**Browser:** Safari 17+  
**Status:** ☐ Pass ☐ Fail  
**Notes:** ___________

### 9.4 Edge Desktop

**Test Case ID:** BROWSER-004  
**Browser:** Edge 120+  
**Status:** ☐ Pass ☐ Fail  
**Notes:** ___________

### 9.5 Mobile Safari (iOS)

**Test Case ID:** BROWSER-005  
**Browser:** Safari iOS 17+  
**Status:** ☐ Pass ☐ Fail  
**Notes:** ___________

### 9.6 Chrome Mobile (Android)

**Test Case ID:** BROWSER-006  
**Browser:** Chrome Mobile 120+  
**Status:** ☐ Pass ☐ Fail  
**Notes:** ___________

---

## Test Execution Summary

### Statistics
- **Total Test Cases:** 72
- **Passed:** ___
- **Failed:** ___
- **Blocked:** ___
- **Not Executed:** ___

### Critical Issues Found
1. ___________
2. ___________
3. ___________

### Medium Issues Found
1. ___________
2. ___________

### Recommendations
1. ___________
2. ___________
3. ___________

---

## Sign-off

**Tested By:** ___________  
**Date:** ___________  
**Environment:** ___________  
**Build Version:** ___________  

**Approval:** ☐ Approved for Production ☐ Needs Rework

**Notes:**
___________________________________________
___________________________________________
___________________________________________
