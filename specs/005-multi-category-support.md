# 005 - Multi-Category Support for Products

## Overview

This feature allows administrators to assign multiple categories to a single product, improving product discoverability and flexibility. For example, a "Spiral Notebook" can belong to both "Stationery" and "Office Supplies" categories simultaneously.

**Implementation Date:** July 1, 2026
**Status:** ✅ Completed

---

## Business Requirements

- Admins should be able to select multiple categories when creating/editing products
- Products should display all associated categories in product cards and detail pages
- Category filtering should work with products that belong to multiple categories
- Existing product-category relationships must be preserved during migration

---

## Database Schema Changes

### Before (One-to-Many Relationship)

```prisma
model Product {
  categoryId  String
  category    Category @relation(fields: [categoryId], references: [id])
}

model Category {
  products  Product[]
}
```

### After (Many-to-Many Relationship)

```prisma
model Product {
  categories  ProductCategory[]
}

model Category {
  productCategories  ProductCategory[]
}

model ProductCategory {
  id         String   @id @default(cuid())
  productId  String
  categoryId String
  createdAt  DateTime @default(now())

  product  Product  @relation(fields: [productId], references: [id], onDelete: Cascade)
  category Category @relation(fields: [categoryId], references: [id], onDelete: Cascade)

  @@unique([productId, categoryId])
  @@index([productId])
  @@index([categoryId])
  @@map("product_categories")
}
```

### Migration

**File:** `prisma/migrations/20260701013258_add_multi_category_support/migration.sql`

The migration safely:
1. Creates the `product_categories` junction table
2. Migrates existing product-category relationships from `products.categoryId` to the junction table
3. Removes the old `categoryId` column from products table
4. Adds appropriate indexes and foreign key constraints

---

## Backend API Changes

### Validators

**File:** `src/validators/product.validator.ts`

```typescript
// Changed from single categoryId to array
export const createProductSchema = z.object({
  categoryIds: z.array(z.string()).min(1, 'At least one category is required'),
  // ... other fields
});

export const updateProductSchema = z.object({
  categoryIds: z.array(z.string()).min(1).optional(),
  // ... other fields
});
```

### Service Layer

**File:** `src/services/product.service.ts`

#### Create Product
```typescript
export const createProduct = async (data: CreateProductData) => {
  // Verify all categories exist
  const categories = await prisma.category.findMany({
    where: { id: { in: data.categoryIds } },
  });

  if (categories.length !== data.categoryIds.length) {
    throw new NotFoundError('One or more categories not found');
  }

  const product = await prisma.product.create({
    data: {
      // ... other fields
      categories: {
        create: data.categoryIds.map((categoryId) => ({
          categoryId,
        })),
      },
    },
    include: {
      categories: {
        include: {
          category: {
            select: { id: true, name: true, slug: true },
          },
        },
      },
    },
  });

  return product;
};
```

#### Update Product
```typescript
export const updateProduct = async (id: string, data: UpdateProductData) => {
  if (data.categoryIds) {
    // Verify categories exist
    const categories = await prisma.category.findMany({
      where: { id: { in: data.categoryIds } },
    });

    if (categories.length !== data.categoryIds.length) {
      throw new NotFoundError('One or more categories not found');
    }

    // Delete existing associations
    await prisma.productCategory.deleteMany({
      where: { productId: id },
    });

    // Create new associations
    updateData.categories = {
      create: data.categoryIds.map((categoryId) => ({
        categoryId,
      })),
    };
  }

  // ... update product
};
```

#### Query Products by Category
```typescript
// Updated where clause to use junction table
const where: any = {};

if (query.categoryId) {
  where.categories = {
    some: {
      categoryId: query.categoryId,
    },
  };
}
```

---

## Frontend Changes

### Admin Product Forms

**Files:**
- `/app/admin/products/new/page.tsx`
- `/app/admin/products/[id]/page.tsx`

#### Form State
```typescript
const [formData, setFormData] = useState({
  categoryIds: [] as string[],  // Changed from single categoryId
  // ... other fields
});
```

#### Category Selection UI
```tsx
<div>
  <label>Categories * (Select at least one)</label>
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
    {categories.map((cat) => (
      <label key={cat.id} className="flex items-center gap-3 p-3 border rounded-xl cursor-pointer">
        <input
          type="checkbox"
          checked={formData.categoryIds.includes(cat.id)}
          onChange={() => toggleCategory(cat.id)}
        />
        <span>{cat.name}</span>
      </label>
    ))}
  </div>
  {formData.categoryIds.length > 0 && (
    <p className="text-xs text-gray-500 mt-2">
      {formData.categoryIds.length} {formData.categoryIds.length === 1 ? 'category' : 'categories'} selected
    </p>
  )}
</div>
```

#### Toggle Handler
```typescript
const toggleCategory = (categoryId: string) => {
  setFormData(prev => ({
    ...prev,
    categoryIds: prev.categoryIds.includes(categoryId)
      ? prev.categoryIds.filter(id => id !== categoryId)
      : [...prev.categoryIds, categoryId]
  }));
};
```

### Product Display Components

**Files:**
- `/components/ProductGridCard.tsx`
- `/components/ProductListCard.tsx`
- `/app/product/[id]/ProductDetailClient.tsx`

#### Display Logic
```tsx
<div className="flex items-center gap-1.5 flex-wrap">
  {product.categories && product.categories.length > 0 ? (
    <>
      {product.categories.slice(0, 2).map((pc: any, idx: number) => (
        <span key={pc.category.id}>
          {pc.category.name}{idx < Math.min(product.categories.length - 1, 1) && ','}
        </span>
      ))}
      {product.categories.length > 2 && (
        <span className="text-gray-500">
          +{product.categories.length - 2}
        </span>
      )}
    </>
  ) : (
    <span>Uncategorized</span>
  )}
</div>
```

---

## Testing Checklist

### Backend Testing

- [ ] Create product with single category
- [ ] Create product with multiple categories
- [ ] Update product categories (add/remove)
- [ ] Verify category validation (non-existent category IDs rejected)
- [ ] Query products by category (products with multiple categories appear correctly)
- [ ] Inventory report displays all categories for multi-category products
- [ ] Verify cascade deletion (deleting product removes junction table entries)

### Frontend Testing

- [ ] Add new product with multiple categories selected
- [ ] Edit existing product and change category selection
- [ ] Verify category checkboxes reflect current product categories
- [ ] Product cards show up to 2 categories with "+N" indicator
- [ ] Product detail page shows all categories as clickable links
- [ ] Breadcrumb navigation uses first category
- [ ] Validation error shows when no categories selected

### Migration Testing

- [ ] Existing products retain their category assignments
- [ ] No data loss during migration
- [ ] Database constraints properly enforced
- [ ] Indexes created successfully

---

## API Endpoints

### POST /api/products

**Request Body:**
```json
{
  "name": "Spiral Notebook A4",
  "slug": "spiral-notebook-a4",
  "description": "Premium quality spiral notebook",
  "sku": "NB-001",
  "price": 250,
  "categoryIds": ["cat-id-1", "cat-id-2"],
  "stockQuantity": 100,
  "inStock": true
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "prod-123",
    "name": "Spiral Notebook A4",
    "categories": [
      {
        "id": "pc-1",
        "category": {
          "id": "cat-id-1",
          "name": "Stationery",
          "slug": "stationery"
        }
      },
      {
        "id": "pc-2",
        "category": {
          "id": "cat-id-2",
          "name": "Office Supplies",
          "slug": "office-supplies"
        }
      }
    ]
  }
}
```

### PUT /api/products/:id

**Request Body:**
```json
{
  "name": "Premium Spiral Notebook A4",
  "categoryIds": ["cat-id-1", "cat-id-3"]
}
```

### GET /api/products?categoryId=cat-id-1

Returns all products that have `cat-id-1` in their categories array.

---

## Database Performance Considerations

### Indexes

The migration creates the following indexes on `product_categories`:

1. `@@unique([productId, categoryId])` - Prevents duplicate associations
2. `@@index([productId])` - Optimizes queries for products' categories
3. `@@index([categoryId])` - Optimizes queries for category's products

### Query Optimization

When querying products by category:

```typescript
// Efficient query using indexed junction table
where: {
  categories: {
    some: {
      categoryId: targetCategoryId
    }
  }
}
```

---

## Known Limitations

1. **UI Display:** Product cards show maximum 2 categories with "+N" indicator to prevent layout overflow
2. **Breadcrumb:** Uses only the first category in the breadcrumb navigation
3. **Category Count:** The `_count.productCategories` now represents the number of product associations (not direct products count)

---

## Future Enhancements

- [ ] Add primary/secondary category designation
- [ ] Category priority ordering in display
- [ ] Bulk category assignment/removal for multiple products
- [ ] Category-based product recommendations
- [ ] Analytics on category combinations

---

## Rollback Plan

If issues arise, rollback can be done by:

1. Reverting the database migration:
   ```bash
   npx prisma migrate resolve --rolled-back 20260701013258_add_multi_category_support
   ```

2. Restoring previous code version:
   ```bash
   git revert <commit-hash>
   ```

3. Re-applying previous migration that had single category relationship

**Note:** Ensure database backup exists before attempting rollback.

---

## Documentation

- Database schema: `prisma/schema.prisma`
- Migration file: `prisma/migrations/20260701013258_add_multi_category_support/`
- Backend services: `src/services/product.service.ts`, `src/services/admin.service.ts`
- Validators: `src/validators/product.validator.ts`
- Frontend forms: `app/admin/products/new/page.tsx`, `app/admin/products/[id]/page.tsx`
- Display components: `components/ProductGridCard.tsx`, `components/ProductListCard.tsx`, `app/product/[id]/ProductDetailClient.tsx`
