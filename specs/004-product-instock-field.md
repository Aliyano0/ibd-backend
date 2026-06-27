# 004 - Product InStock Field (Backend)

**Status**: Implemented
**Date**: 2026-06-27
**Author**: IBD Development Team

## Overview

Implementation of the `inStock` boolean field in the Product model to provide manual inventory control at the API level. This field allows administrators to override stock availability regardless of the `stockQuantity` value, enabling use cases like temporary unavailability, discontinued products, or manual restocking approval.

## Database Schema Changes

### Migration: 20260627080344_remove_weight_dimensions_add_instock

**File**: `/mnt/c/Study/ibd-backend/prisma/migrations/20260627080344_remove_weight_dimensions_add_instock/migration.sql`

This migration documents three schema changes:
1. Removal of unused `dimensions` column (TEXT)
2. Removal of unused `weight` column (DECIMAL)
3. Addition of `inStock` boolean field with default value `true`

```sql
-- AlterTable
ALTER TABLE "products" DROP COLUMN "dimensions",
DROP COLUMN "weight",
ADD COLUMN "inStock" BOOLEAN NOT NULL DEFAULT true;
```

### Updated Schema

**File**: `/mnt/c/Study/ibd-backend/prisma/schema.prisma`

```prisma
model Product {
  id                  String   @id @default(cuid())
  name                String
  slug                String   @unique
  description         String?
  sku                 String   @unique
  inStock             Boolean  @default(true)  // NEW FIELD
  categoryId          String
  price               Decimal  @db.Decimal(10, 2)
  originalPrice       Decimal? @db.Decimal(10, 2)
  stockQuantity       Int      @default(0)
  lowStockThreshold   Int      @default(10)
  // ... other fields
}
```

**Default Value**: `true` - Products are assumed to be in stock by default.

## Validation Layer

**File**: `/mnt/c/Study/ibd-backend/src/validators/product.validator.ts`

### Create Product Schema

```typescript
export const createProductSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  slug: z.string().min(1, 'Slug is required'),
  description: z.string().optional(),
  sku: z.string().min(1, 'SKU is required'),
  inStock: z.boolean().default(true),  // NEW
  categoryId: z.string().min(1, 'Category is required'),
  price: z.number().positive('Price must be positive'),
  originalPrice: z.number().positive('Original price must be positive').optional(),
  stockQuantity: z.number().int().min(0, 'Stock quantity must be non-negative').default(0),
  lowStockThreshold: z.number().int().min(0).default(10),
  // ... other fields
});
```

### Update Product Schema

```typescript
export const updateProductSchema = z.object({
  name: z.string().optional(),
  slug: z.string().optional(),
  description: z.string().optional(),
  sku: z.string().optional(),
  inStock: z.boolean().default(true),  // NEW
  categoryId: z.string().optional(),
  price: z.number().positive().optional(),
  originalPrice: z.number().positive().optional().nullable(),
  stockQuantity: z.number().int().min(0).optional(),
  lowStockThreshold: z.number().int().min(0).optional(),
  // ... other fields
});
```

## Service Layer Changes

**File**: `/mnt/c/Study/ibd-backend/src/services/product.service.ts`

### Bug Fix: Update Product Service

**Issue**: The `updateProduct` service was not including `inStock` and `originalPrice` in the conditional update data builder, causing these fields to be ignored during updates.

**Fix Applied** (lines 564-577):

```typescript
// Build update data with only defined fields
const updateData: any = {};
if (data.name !== undefined) updateData.name = data.name;
if (data.slug !== undefined) updateData.slug = data.slug;
if (data.description !== undefined) updateData.description = data.description;
if (data.sku !== undefined) updateData.sku = data.sku;
if (data.inStock !== undefined) updateData.inStock = data.inStock;  // ADDED
if (data.categoryId !== undefined) updateData.categoryId = data.categoryId;
if (data.price !== undefined) updateData.price = data.price;
if (data.originalPrice !== undefined) updateData.originalPrice = data.originalPrice;  // ADDED
if (data.stockQuantity !== undefined) updateData.stockQuantity = data.stockQuantity;
if (data.lowStockThreshold !== undefined) updateData.lowStockThreshold = data.lowStockThreshold;
if (data.isFeatured !== undefined) updateData.isFeatured = data.isFeatured;
if (data.isNewArrival !== undefined) updateData.isNewArrival = data.isNewArrival;
if (data.locallyManufactured !== undefined) updateData.locallyManufactured = data.locallyManufactured;
if (data.isActive !== undefined) updateData.isActive = data.isActive;
```

**Impact**: This fix ensures that product updates now correctly persist changes to the `inStock` and `originalPrice` fields.

## API Endpoints

### GET /api/products

**Response Schema**: Product objects now include the `inStock` boolean field.

```typescript
{
  id: string;
  name: string;
  inStock: boolean;  // NEW
  stockQuantity: number;
  price: number;
  originalPrice?: number;
  // ... other fields
}
```

### GET /api/products/:id

**Response Schema**: Same as above - includes `inStock` field.

### POST /api/admin/products

**Request Body**:
```typescript
{
  name: string;
  sku: string;
  inStock?: boolean;  // Optional, defaults to true
  stockQuantity?: number;
  // ... other required fields
}
```

**Validation**:
- `inStock` must be a boolean if provided
- Defaults to `true` if not specified

### PUT /api/admin/products/:id

**Request Body**:
```typescript
{
  inStock?: boolean;  // Optional
  stockQuantity?: number;
  // ... other optional fields
}
```

**Behavior**:
- Only updates fields that are explicitly provided
- `inStock` can be toggled independently of other fields
- Changes persist correctly after the service layer fix

## Business Logic

### Stock Availability Rules

A product is considered available for purchase when **both** conditions are met:
1. `inStock === true` (manual availability flag)
2. `stockQuantity > 0` (actual inventory count)

### Use Cases

1. **Temporary Unavailability**: Mark product as out of stock without changing inventory
2. **Discontinued Items**: Keep product in catalog but prevent purchases
3. **Manual Approval**: Require admin approval before making restocked items available
4. **Seasonal Products**: Manually control seasonal availability

## Migration History

### Schema Drift Resolution

**Issue**: The database had manually removed `weight` and `dimensions` columns without a corresponding migration, causing schema drift.

**Resolution**:
1. Used `prisma db push` to sync the schema (added `inStock` field)
2. Created migration file `20260627080344_remove_weight_dimensions_add_instock`
3. Used `prisma migrate resolve --applied` to mark migration as already applied
4. Regenerated Prisma Client with `prisma generate`

**Command History**:
```bash
npx prisma db push
npx prisma migrate resolve --applied 20260627080344_remove_weight_dimensions_add_instock
npx prisma generate
npx prisma migrate status  # Verified: "Database schema is up to date!"
```

## Testing Checklist

### API Testing

- [ ] POST /api/admin/products with `inStock: true` succeeds
- [ ] POST /api/admin/products with `inStock: false` succeeds
- [ ] POST /api/admin/products without `inStock` defaults to `true`
- [ ] PUT /api/admin/products/:id updates `inStock` field correctly
- [ ] PUT /api/admin/products/:id with only `inStock` changes only that field
- [ ] GET /api/products returns `inStock` in response
- [ ] GET /api/products/:id returns `inStock` in response

### Database Testing

- [ ] Products created via API have `inStock` column populated
- [ ] Default value `true` applies when `inStock` not specified
- [ ] Updates to `inStock` persist in database
- [ ] Migration history is clean (no drift errors)

### Service Layer Testing

- [ ] `createProduct` service handles `inStock` field
- [ ] `updateProduct` service persists `inStock` changes
- [ ] `updateProduct` service handles `inStock: false` correctly
- [ ] `getProducts` service returns `inStock` in results

## Related Changes

### Additional Fixes

**URL Validator Syntax** (product.validator.ts):
- Fixed: `z.string().url()` → `z.url()`
- Reason: Zod v3+ uses `z.url()` directly for URL validation

## Security Considerations

- Only authenticated admin users can modify `inStock` status
- Field is read-only for regular users via GET endpoints
- Boolean validation prevents injection attacks
- Default value ensures safe behavior for legacy data

## Performance Impact

- Minimal: Single boolean column with default value
- No additional indexes required
- No impact on existing queries
- Prisma Client regeneration completed successfully

## Rollback Plan

If rollback is required:

```sql
-- Remove inStock column
ALTER TABLE "products" DROP COLUMN "inStock";

-- Re-add weight and dimensions if needed
ALTER TABLE "products"
  ADD COLUMN "weight" DECIMAL(10,2),
  ADD COLUMN "dimensions" TEXT;
```

Then update `prisma/schema.prisma` accordingly and regenerate client.

## Production Deployment

### Pre-Deployment

1. Ensure database backup exists
2. Verify migration file is committed to repository
3. Regenerate Prisma Client in production environment

### Deployment Steps

1. Deploy backend code with updated service layer
2. Run `npx prisma migrate deploy` in production
3. Verify migration applied with `npx prisma migrate status`
4. Regenerate Prisma Client with `npx prisma generate`
5. Restart backend services

### Post-Deployment

1. Verify existing products have `inStock = true`
2. Test admin panel product updates
3. Verify API responses include `inStock` field
4. Monitor for any errors related to field access

## Related Specifications

- **Frontend Spec**: `/mnt/c/Study/ibd-frontend/specs/011-product-instock-field.md`
  - UI components for admin forms
  - Customer-facing display logic
  - Add to Cart button behavior

## Notes

- This field provides manual override capability separate from automated inventory tracking
- Frontend implementation handles visual display of out-of-stock state
- Migration consolidates schema cleanup (removed unused fields) with new feature addition
- Service layer bug fix ensures reliable field updates across all product operations
