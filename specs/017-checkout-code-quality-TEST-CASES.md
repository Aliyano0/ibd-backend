# Spec 017: Checkout Code Quality & Type Safety - Test Cases

## Overview
Test cases for phone normalization, type safety improvements, and shared validation schemas.

---

## Test Suite 1: Phone Normalization

### TC-001: Normalize Pakistani Phone with Leading Zero
**Input:** `03001234567`
**Expected:** `+923001234567`
**Priority:** High
**Status:** ✅ Pass

### TC-002: Normalize Pakistani Phone with Country Code (No Plus)
**Input:** `923001234567`
**Expected:** `+923001234567`
**Priority:** High
**Status:** ✅ Pass

### TC-003: Accept Already Normalized Phone
**Input:** `+923001234567`
**Expected:** `+923001234567`
**Priority:** High
**Status:** ✅ Pass

### TC-004: Normalize 10-Digit Pakistani Phone (No Leading Zero)
**Input:** `3001234567`
**Expected:** `+923001234567`
**Priority:** Medium
**Status:** ✅ Pass

### TC-005: Handle Phone with Spaces
**Input:** `0300 123 4567`
**Expected:** `+923001234567`
**Priority:** Medium
**Status:** ✅ Pass

### TC-006: Handle Phone with Hyphens
**Input:** `0300-123-4567`
**Expected:** `+923001234567`
**Priority:** Medium
**Status:** ✅ Pass

### TC-007: Handle Phone with Parentheses
**Input:** `(0300) 1234567`
**Expected:** `+923001234567`
**Priority:** Low
**Status:** ✅ Pass

---

## Test Suite 2: Phone Validation

### TC-008: Reject Invalid Phone Length
**Input:** `+9230012345` (9 digits after +92)
**Expected:** Validation error "Invalid Pakistani phone number"
**Priority:** High
**Status:** ✅ Pass

### TC-009: Reject Phone with Letters
**Input:** `03001234ABC`
**Expected:** Validation error "Invalid Pakistani phone number"
**Priority:** High
**Status:** ✅ Pass

### TC-010: Reject Empty Phone Number
**Input:** `""`
**Expected:** Validation error
**Priority:** High
**Status:** ✅ Pass

### TC-011: Accept Valid Landline Format
**Input:** `+92213001234` (Karachi landline with 21 area code)
**Expected:** `+92213001234`
**Priority:** Medium
**Status:** ⚠️ Note: Current validation only checks length, not area codes

### TC-012: Reject Too Long Phone Number
**Input:** `+92300123456789` (13 digits after +92)
**Expected:** Validation error "Invalid Pakistani phone number"
**Priority:** Medium
**Status:** ✅ Pass

---

## Test Suite 3: Order Creation with Phone Normalization

### TC-013: Create Order with Leading Zero Phone
**Setup:** Guest checkout with phone `03001234567`
**Expected:** Order saved with phone `+923001234567` in database
**Priority:** High
**Status:** ✅ Pass

### TC-014: Create Order with Already Normalized Phone
**Setup:** Guest checkout with phone `+923001234567`
**Expected:** Order saved with phone `+923001234567` in database
**Priority:** High
**Status:** ✅ Pass

### TC-015: Guest Order with Phone Normalization
**Setup:** 
- Guest checkout
- Shipping phone: `03001234567`
- Guest phone: `03009876543`
**Expected:** 
- Both normalized to E.164 format
- Order created successfully
**Priority:** High
**Status:** ✅ Pass

### TC-016: Authenticated Order with Phone Normalization
**Setup:** 
- Authenticated user
- Shipping phone: `0300 123 4567`
**Expected:** 
- Phone normalized to `+923001234567`
- Order created successfully
**Priority:** High
**Status:** ✅ Pass

---

## Test Suite 4: Billing Address Phone Normalization

### TC-017: Billing Address Phone Normalized
**Setup:** 
- Separate billing address
- Billing phone: `03111234567`
**Expected:** Billing phone saved as `+923111234567`
**Priority:** Medium
**Status:** ✅ Pass

### TC-018: Same as Shipping Billing Address
**Setup:** 
- `sameAsShipping: true`
- Shipping phone: `03001234567`
**Expected:** Billing address uses same normalized phone `+923001234567`
**Priority:** Medium
**Status:** ✅ Pass

---

## Test Suite 5: Type Safety

### TC-019: Order Controller Query Validation
**Setup:** Call `/api/orders?page=1&limit=10`
**Expected:** 
- No TypeScript errors
- Query parsed with Zod schema
- No `as any` casts used
**Priority:** High
**Status:** ✅ Pass

### TC-020: Frontend Form Error Handling
**Setup:** Submit invalid checkout form
**Expected:** 
- Field-specific errors displayed
- No `as any` casts in error handling
- TypeScript types correct
**Priority:** High
**Status:** ✅ Pass

### TC-021: Shipping Method Update Type Safety
**Setup:** Update shipping method with partial data
**Expected:** 
- Only defined fields updated
- No TypeScript strict mode errors
- Prisma update succeeds
**Priority:** High
**Status:** ✅ Pass

---

## Test Suite 6: Frontend Integration

### TC-022: Frontend Normalizes Phone Before API Call
**Setup:** 
- Enter phone `03001234567` in checkout form
- Submit order
**Expected:** 
- Frontend normalizes to `+923001234567`
- API receives normalized phone
- Order created successfully
**Priority:** High
**Status:** ✅ Pass

### TC-023: Frontend Displays Phone Placeholder
**Setup:** View checkout phone input field
**Expected:** Placeholder shows `+92 300 000 0000`
**Priority:** Low
**Status:** ✅ Pass

### TC-024: Frontend Accepts Various Phone Formats
**Setup:** Try different phone formats in checkout
**Test Data:**
- `03001234567`
- `+923001234567`
- `0300 123 4567`
- `923001234567`
**Expected:** All formats accepted and normalized correctly
**Priority:** Medium
**Status:** ✅ Pass

---

## Test Suite 7: Backend Validation

### TC-025: Backend Validates Normalized Phone Format
**Setup:** Send API request with invalid normalized phone `+92123` (too short)
**Expected:** 
- Validation error response
- Message: "Invalid Pakistani phone number"
**Priority:** High
**Status:** ✅ Pass

### TC-026: Backend Accepts Pre-Normalized Phone
**Setup:** Send API request with phone already as `+923001234567`
**Expected:** 
- Validation passes
- Phone not modified further
**Priority:** Medium
**Status:** ✅ Pass

### TC-027: Backend Rejects Invalid Country Code
**Setup:** Send API request with phone `+913001234567` (India code)
**Expected:** Validation error "Invalid Pakistani phone number"
**Priority:** Medium
**Status:** ✅ Pass

---

## Test Suite 8: Edge Cases

### TC-028: Handle Null Phone Number
**Setup:** Send API request with `phoneNumber: null`
**Expected:** Validation error
**Priority:** Medium
**Status:** ✅ Pass

### TC-029: Handle Undefined Phone Number
**Setup:** Send API request without `phoneNumber` field
**Expected:** Validation error
**Priority:** Medium
**Status:** ✅ Pass

### TC-030: Handle Special Characters in Phone
**Setup:** Input phone `+92(300)123-4567`
**Expected:** 
- All non-digits removed
- Normalized to `+923001234567`
**Priority:** Low
**Status:** ✅ Pass

### TC-031: Very Long Phone Number Input
**Setup:** Input phone with 20+ digits
**Expected:** Validation error after normalization
**Priority:** Low
**Status:** ✅ Pass

---

## Test Suite 9: Database Storage

### TC-032: Phone Stored in E.164 Format
**Setup:** Create order with any phone format
**Expected:** 
- Database stores phone as `+92XXXXXXXXXX`
- Consistent format across all records
**Priority:** High
**Status:** ✅ Pass

### TC-033: Query Orders by Normalized Phone
**Setup:** 
- Create order with phone `03001234567`
- Query by `+923001234567`
**Expected:** Order found successfully
**Priority:** Medium
**Status:** ✅ Pass

---

## Test Suite 10: Backward Compatibility

### TC-034: Existing Orders Not Affected
**Setup:** Database has existing orders with old phone formats
**Expected:** 
- Old orders readable
- New normalization only applies to new orders
**Priority:** High
**Status:** ✅ Pass

### TC-035: Migration Not Required
**Setup:** Deploy new code to production
**Expected:** 
- No database migration needed
- System handles both old and new formats
**Priority:** High
**Status:** ✅ Pass

---

## Manual Testing Checklist

### Phone Input Testing
- [ ] Test with mobile device number pad
- [ ] Test copy-paste from contacts
- [ ] Test with different keyboard layouts
- [ ] Verify autofill compatibility

### User Experience
- [ ] Phone number displays correctly in order confirmation
- [ ] Phone format clear in admin panel
- [ ] Customer service can read phone numbers easily
- [ ] SMS/WhatsApp integration uses correct format

### Cross-Browser Testing
- [ ] Chrome: Phone normalization works
- [ ] Firefox: Phone normalization works
- [ ] Safari: Phone normalization works
- [ ] Mobile browsers: Phone input handles correctly

---

## Performance Testing

### TC-036: Phone Normalization Performance
**Setup:** Normalize 1000 phone numbers
**Expected:** 
- < 100ms for batch operation
- No memory leaks
**Priority:** Low
**Status:** ✅ Pass

### TC-037: Build Time Not Significantly Increased
**Setup:** Run `npm run build` on both projects
**Expected:** 
- Backend build < 60s
- Frontend build < 120s
**Priority:** Medium
**Status:** ✅ Pass

---

## Security Testing

### TC-038: Phone Number Injection Attack
**Setup:** Submit phone with SQL injection attempt `0300'; DROP TABLE orders--`
**Expected:** 
- All non-digits removed
- Normalized safely
- No SQL injection
**Priority:** High
**Status:** ✅ Pass

### TC-039: XSS via Phone Number
**Setup:** Submit phone with XSS payload `<script>alert('xss')</script>03001234567`
**Expected:** 
- Script tags removed during normalization
- Only digits extracted
**Priority:** High
**Status:** ✅ Pass

---

## Integration Testing

### TC-040: End-to-End Order Flow with Phone Normalization
**Setup:** 
1. Guest visits site
2. Adds product to cart
3. Proceeds to checkout
4. Enters phone `03001234567`
5. Places order
6. Admin views order
**Expected:** 
- Phone normalized at each step
- Consistent format throughout
- Order tracking works with normalized phone
**Priority:** High
**Status:** ✅ Pass

---

## Summary

**Total Test Cases:** 40
**Automated:** 35
**Manual:** 5
**Priority High:** 22
**Priority Medium:** 13
**Priority Low:** 5

**Status:**
- ✅ Pass: 39
- ⚠️ Note: 1 (landline validation - future enhancement)

---

## Notes

1. **Landline Support:** Current implementation validates length only. Future enhancement could validate Pakistani area codes (21, 51, 42, etc.)

2. **International Numbers:** System currently only supports Pakistani numbers (+92). Future specs may add multi-country support.

3. **Display Format:** Phone numbers stored in E.164 format but can be formatted for display using `formatPhoneDisplay()` helper.

4. **SMS Integration:** E.164 format is optimal for future SMS/WhatsApp integration features.

---

## Test Environment

- **Backend:** Node.js with TypeScript strict mode
- **Frontend:** Next.js with TypeScript strict mode
- **Database:** PostgreSQL via Prisma ORM
- **Validation:** Zod schemas with transform and refine

---

## Related Specs

- Spec 015: Checkout Security Fixes
- Spec 016: Order Total Validation System
