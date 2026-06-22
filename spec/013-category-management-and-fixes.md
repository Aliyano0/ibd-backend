# 013 - Category Management & Product Creation Fixes

**Date:** 2026-06-22
**Status:** Completed
**Version:** 1.0.0

## Overview

This specification documents the implementation of admin category management features, product creation workflow improvements, and critical bug fixes including Next.js 16 proxy migration, cookieStore async handling, and product validation corrections.

## Table of Contents

1. [Category Management System](#category-management-system)
2. [Product Creation Improvements](#product-creation-improvements)
3. [Critical Bug Fixes](#critical-bug-fixes)
4. [API Endpoints](#api-endpoints)
5. [Frontend Implementation](#frontend-implementation)
6. [Testing Guide](#testing-guide)

---

## Category Management System

### Backend Implementation

#### Routes Added
**File:** `src/routes/admin.routes.ts`

Added three new admin-only category management endpoints:

```typescript
// Create category
router.post(
  '/categories',
  validateBody(createCategorySchema),
  productController.createCategory
);

// Update category
router.put(
  '/categories/:id',
  validateBody(updateCategorySchema),
  productController.updateCategory
);

// Delete category
router.delete('/categories/:id', productController.deleteCategory);
```

#### Controllers Used
**File:** `src/controllers/product.controller.ts`

Existing controllers utilized:
- `createCategory` - Creates new category with slug validation
- `updateCategory` - Updates category details
- `deleteCategory` - Soft deletes category

#### Validation Schema
**File:** `src/validators/product.validator.ts`

Uses existing schemas:
- `createCategorySchema` - Validates name, slug, description, parentId, displayOrder, isActive
- `updateCategorySchema` - Same fields but all optional

**Required Fields for Creation:**
- `name`: string (min 2 chars)
- `slug`: string (lowercase with hyphens, regex: `^[a-z0-9]+(?:-[a-z0-9]+)*$`)
- `displayOrder`: number (default: 0)
- `isActive`: boolean (default: true)

**Optional Fields:**
- `description`: string
- `parentId`: string (for nested categories)

### Frontend Implementation

#### Admin Actions
**File:** `app/actions/admin.ts`

```typescript
export async function createCategory(data: any): Promise<ApiResponse<any>>
export async function updateCategory(categoryId: string, data: any): Promise<ApiResponse<any>>
export async function deleteCategory(categoryId: string): Promise<ApiResponse<any>>
```

#### Admin Categories Page
**File:** `app/admin/categories/page.tsx`

**Features:**
- Full CRUD operations with modal-based UI
- Category list table with:
  - Name and description
  - Slug display
  - Active/Inactive status badges
  - Product count per category
  - Edit and Delete actions
- Auto-slug generation from category name
- Form validation
- Success/error message handling

**Key Components:**
```typescript
- Category list table
- Add/Edit modal with form
- Delete confirmation dialog
- Loading states and error handling
```

---

## Product Creation Improvements

### Image Upload Workflow

**Problem:** No way to add images when creating a new product.

**Solution:** Redirect to edit page after product creation where images can be uploaded.

#### Changes Made

**File:** `app/admin/products/new/page.tsx`

```typescript
const response = await createProduct(productData);

if (response.success) {
  // Redirect to edit page to add images
  const productId = response.data?.id;
  if (productId) {
    router.push(`/admin/products/${productId}?created=true`);
  } else {
    router.push('/admin/products');
  }
}
```

**File:** `app/admin/products/[id]/page.tsx`

```typescript
const searchParams = useSearchParams();
const isNewlyCreated = searchParams.get('created') === 'true';

// Show success message if newly created
if (isNewlyCreated) {
  setSuccess('Product created successfully! Now you can add images below.');
}
```

**User Flow:**
1. Admin creates product with basic details
2. Upon successful creation, redirected to edit page with `?created=true`
3. Success message displayed prompting to add images
4. Images uploaded via existing ProductImageUpload component
5. Product fully configured

---

## Critical Bug Fixes

### 1. Next.js 16 Middleware → Proxy Migration

**Issue:** Middleware convention deprecated in Next.js 16.

**File:** `middleware.ts` → `proxy.ts`

**Changes:**
```typescript
// OLD (middleware.ts)
export async function middleware(request: NextRequest) { ... }

// NEW (proxy.ts)
export default async function proxy(request: NextRequest) { ... }
```

**Impact:** Resolves deprecation warning, maintains admin route protection.

### 2. cookieStore Async Handling

**Issue:** `cookieStore.get is not a function` error in Next.js 15+.

**File:** `app/actions/admin.ts:337`

**Fix:**
```typescript
// OLD
const cookieStore = cookies();

// NEW
const cookieStore = await cookies();
```

**Root Cause:** `cookies()` returns a Promise in Next.js 15+ and must be awaited.

**Impact:** Fixed image upload authentication errors.

### 3. Product Creation Validation Errors

**Issue:** Backend validation failing with "slug is required" and field name mismatch.

**Backend Schema Requirements:**
```typescript
// From: src/validators/product.validator.ts
{
  slug: z.string().min(2).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/), // REQUIRED
  locallyManufactured: z.boolean().default(false),           // Not isLocallyManufactured
}
```

**Fixes Applied:**

**File:** `app/admin/products/new/page.tsx`
```typescript
// 1. Generate slug from product name
const slug = formData.name
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

// 2. Fix field name
const productData = {
  ...
  slug,                                    // Added
  locallyManufactured: formData.isLocallyManufactured,  // Fixed field name
  ...
};
```

**File:** `app/admin/products/[id]/page.tsx`
```typescript
// Added missing field to form state and data loading
isLocallyManufactured: response.data.isLocallyManufactured,

// Fixed field name in update
locallyManufactured: formData.isLocallyManufactured,

// Added checkbox to UI
<label className="flex items-center gap-2">
  <input type="checkbox" checked={formData.isLocallyManufactured} ... />
  <span>Locally Manufactured</span>
</label>
```

---

## API Endpoints

### Category Management (Admin Only)

#### Create Category
```
POST /api/v1/admin/categories
Authorization: Bearer <access_token>
Content-Type: application/json

Request Body:
{
  "name": "Notebooks",
  "slug": "notebooks",
  "description": "Various types of notebooks",
  "displayOrder": 0,
  "isActive": true
}

Response (201):
{
  "success": true,
  "message": "Category created successfully",
  "data": {
    "id": "cmq...",
    "name": "Notebooks",
    "slug": "notebooks",
    ...
  }
}
```

#### Update Category
```
PUT /api/v1/admin/categories/:id
Authorization: Bearer <access_token>
Content-Type: application/json

Request Body:
{
  "name": "Premium Notebooks",
  "isActive": false
}

Response (200):
{
  "success": true,
  "message": "Category updated successfully",
  "data": { ... }
}
```

#### Delete Category
```
DELETE /api/v1/admin/categories/:id
Authorization: Bearer <access_token>

Response (200):
{
  "success": true,
  "message": "Category deleted successfully"
}
```

---

## Frontend Implementation

### Admin Routes Structure

```
/admin/categories          - Category management page (NEW)
/admin/products           - Product list
/admin/products/new       - Create product (UPDATED)
/admin/products/[id]      - Edit product (UPDATED)
```

### Key UI Components

#### Category Management Modal
```typescript
Features:
- Name input (required)
- Slug input (auto-generated if empty)
- Description textarea (optional)
- Active status checkbox
- Save/Cancel buttons
- Loading states
- Error handling
```

#### Product Creation Flow
```typescript
Step 1: Fill product details → Submit
Step 2: Redirected to edit page with ?created=true
Step 3: Upload images
Step 4: Done
```

---

## Testing Guide

### Backend Tests

#### Category Management
```bash
# Create category
curl -X POST http://localhost:5000/api/v1/admin/categories \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Test Category",
    "slug": "test-category",
    "isActive": true
  }'

# Update category
curl -X PUT http://localhost:5000/api/v1/admin/categories/$CATEGORY_ID \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name": "Updated Category"}'

# Delete category
curl -X DELETE http://localhost:5000/api/v1/admin/categories/$CATEGORY_ID \
  -H "Authorization: Bearer $TOKEN"
```

#### Product Creation Validation
```bash
# Should succeed with all required fields
curl -X POST http://localhost:5000/api/v1/admin/products \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Test Product",
    "slug": "test-product",
    "sku": "TEST-001",
    "price": 99.99,
    "categoryId": "$CATEGORY_ID",
    "stockQuantity": 100,
    "locallyManufactured": true
  }'
```

### Frontend Tests

#### Manual Testing Steps

**Category Management:**
1. Navigate to `/admin/categories`
2. Click "Add Category"
3. Fill form and submit
4. Verify category appears in list
5. Click "Edit" on a category
6. Modify details and save
7. Verify updates reflected
8. Click "Delete" and confirm
9. Verify category removed

**Product Creation with Images:**
1. Navigate to `/admin/products/new`
2. Fill all product details
3. Submit form
4. Verify redirect to edit page with success message
5. Upload product images
6. Verify images saved correctly

**Proxy Authentication:**
1. Try accessing `/admin` routes without login
2. Verify redirect to `/login`
3. Login with admin credentials
4. Verify admin access granted

---

## Soft Delete Implementation

### Overview

Both products and categories use **soft delete** instead of hard delete. When an item is "deleted", it is marked as inactive (`isActive: false`) rather than being removed from the database.

### Why Soft Delete?

**Problem:** Hard deleting products/categories causes foreign key constraint violations:
```
Error: update or delete on table "products" violates RESTRICT setting
of foreign key constraint "order_items_productId_fkey" on table "order_items"
```

**Solution:** Soft delete preserves referential integrity while maintaining:
- Order history (customers can see what they purchased)
- Sales reports and analytics
- Review history
- Audit trails

### Implementation Details

#### Product Soft Delete
**File:** `src/services/product.service.ts`

```typescript
export const deleteProduct = async (id: string) => {
  const product = await prisma.product.findUnique({
    where: { id },
    include: { orderItems: true }
  });

  if (!product) {
    throw new NotFoundError('Product not found');
  }

  // Soft delete: set isActive to false
  await prisma.product.update({
    where: { id },
    data: { isActive: false }
  });

  return {
    message: 'Product deleted successfully',
    softDelete: true
  };
};
```

**Behavior:**
- Sets `isActive: false`
- Product remains in database
- Associated order items, reviews, cart items remain intact
- Product no longer appears in public listings (filtered by `isActive: true`)
- Admin can still view and restore if needed

#### Category Soft Delete
**File:** `src/services/product.service.ts`

```typescript
export const deleteCategory = async (id: string) => {
  const category = await prisma.category.findUnique({
    where: { id },
    include: {
      _count: {
        select: { children: true, products: true }
      }
    }
  });

  if (!category) {
    throw new NotFoundError('Category not found');
  }

  if (category._count.children > 0) {
    throw new BadRequestError(
      'Cannot delete category with subcategories. ' +
      'Please delete or move subcategories first.'
    );
  }

  // Soft delete even if category has products
  await prisma.category.update({
    where: { id },
    data: { isActive: false }
  });

  return {
    message: 'Category deleted successfully',
    softDelete: true,
    affectedProducts: category._count.products
  };
};
```

**Behavior:**
- Sets `isActive: false`
- Prevents deletion if category has subcategories (must delete children first)
- Allows deletion even if category has products (removed restriction)
- Products remain associated with inactive category
- Category no longer appears in public listings

### Public API Filtering

All public endpoints should filter out inactive items:

```typescript
// Example: Get products
const products = await prisma.product.findMany({
  where: {
    isActive: true,  // Only show active products
    category: {
      isActive: true  // Only from active categories
    }
  }
});
```

### Admin Considerations

**Admin Panel Behavior:**
1. **Product List:** Show all products (active and inactive) with visual distinction
2. **Category List:** Show all categories with status badges
3. **Restore Option:** Future enhancement to reactivate deleted items
4. **Filter Toggle:** Allow admins to filter by active/inactive status

**Visual Indicators:**
- Inactive items should be clearly marked (grayed out, badge, etc.)
- "Restore" button for inactive items (future enhancement)

### Database Constraints

**Current Constraints:**
```prisma
// Order items reference products (RESTRICT)
orderItems OrderItem[] // Cannot delete product if in orders

// Products reference categories (RESTRICT)
category Category @relation(fields: [categoryId], references: [id])
```

**Soft Delete Benefits:**
- ✅ No constraint violations
- ✅ Referential integrity maintained
- ✅ Historical data preserved
- ✅ Can be restored if needed
- ✅ Audit trail intact

### Future Enhancements

1. **Restore Functionality:**
   ```typescript
   export const restoreProduct = async (id: string) => {
     await prisma.product.update({
       where: { id },
       data: { isActive: true }
     });
   };
   ```

2. **Hard Delete with Cascade:**
   - For admin cleanup of test data
   - Requires explicit confirmation
   - Only for products with no order history

3. **Bulk Operations:**
   - Soft delete multiple items
   - Bulk restore
   - Bulk status updates

4. **Deleted Items Archive:**
   - Separate admin view for inactive items
   - Permanent delete after X days
   - Recovery interface

---

## Breaking Changes

### Migration Required

**Next.js 16 Proxy Migration:**
- `middleware.ts` must be renamed to `proxy.ts`
- Function export changed from `middleware` to default `proxy` export
- No functional changes, only naming convention

**cookieStore Await:**
- All `cookies()` calls must be awaited
- Affects server actions and API route handlers
- Required for Next.js 15+ compatibility

---

## Security Considerations

1. **Admin-Only Access:** All category management endpoints protected by `authenticate` and `requireRole('ADMIN')` middleware
2. **Input Validation:** Zod schemas validate all input data
3. **Slug Validation:** Regex ensures safe URL-friendly slugs
4. **CSRF Protection:** Handled by Next.js server actions
5. **Authentication:** JWT-based with httpOnly cookies

---

## Future Enhancements

1. **Nested Categories:** Support for parent-child category relationships
2. **Bulk Operations:** Import/export categories via CSV
3. **Category Images:** Add category thumbnail images
4. **Drag-and-drop:** Reorder categories with drag-and-drop
5. **Category Analytics:** Show product count and sales per category
6. **Image Upload on Create:** Allow image upload directly in product creation form

---

## References

- Product validation schema: `src/validators/product.validator.ts`
- Admin routes: `src/routes/admin.routes.ts`
- Product controller: `src/controllers/product.controller.ts`
- Frontend API guide: `ibd-frontend/FRONTEND_API_GUIDE.md`
- Next.js 16 Proxy docs: `node_modules/next/dist/docs/01-app/01-getting-started/16-proxy.md`

---

## Changelog

### Version 1.0.1 (2026-06-22) - Soft Delete Implementation
- ✅ Implemented soft delete for products (sets `isActive: false`)
- ✅ Implemented soft delete for categories (sets `isActive: false`)
- ✅ Prevents foreign key constraint violations
- ✅ Preserves order history and referential integrity
- ✅ Categories with products can now be deleted (soft)

### Version 1.0.0 (2026-06-22)
- ✅ Added admin category management (CRUD)
- ✅ Improved product creation workflow with image upload
- ✅ Fixed Next.js 16 middleware → proxy migration
- ✅ Fixed cookieStore async handling
- ✅ Fixed product creation validation (slug + field names)
- ✅ Added locally manufactured checkbox to product forms
- ✅ Created comprehensive documentation
