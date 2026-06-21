# Product Management System Documentation

## Overview
Complete product catalog management system for Iqbal Book Depot, implementing categories, products, variants, images, specifications, and inventory tracking with role-based access control.

**Status**: ✅ Completed and Tested
**Date**: June 9, 2026
**Version**: 1.0.0

---

## Features Implemented

### Category Management
- ✅ Create/Read/Update/Delete categories
- ✅ Hierarchical category structure (parent-child relationships)
- ✅ Category slug-based URLs
- ✅ Display order management
- ✅ Active/inactive status
- ✅ Public category listing
- ✅ Product count per category

### Product Management
- ✅ Create/Read/Update/Delete products
- ✅ Product slug-based URLs
- ✅ SKU management (unique identifiers)
- ✅ Price and stock management
- ✅ Low stock threshold alerts
- ✅ Product dimensions and weight
- ✅ Featured products flag
- ✅ New arrivals flag
- ✅ Locally manufactured flag
- ✅ Active/inactive status
- ✅ Category association
- ✅ Pagination and filtering
- ✅ Search functionality
- ✅ Sorting options

### Product Variants
- ✅ Multiple variants per product
- ✅ Variant-specific pricing
- ✅ Variant-specific stock
- ✅ Custom attributes (size, color, binding, etc.)
- ✅ Unique SKU per variant

### Product Images
- ✅ Multiple images per product
- ✅ Display order management
- ✅ Alt text for accessibility
- ✅ Image URL storage

### Product Specifications
- ✅ Key-value specifications
- ✅ Dynamic specification attributes
- ✅ Multiple specs per product

### Inventory Management
- ✅ Inventory addition logs
- ✅ Inventory deduction logs
- ✅ Stock adjustment logs
- ✅ Reason tracking
- ✅ User tracking (who made changes)
- ✅ Automatic stock updates
- ✅ Inventory history (last 50 entries)

---

## API Endpoints

### Base URL
```
http://localhost:5000/api/v1
```

## Category Endpoints

### 1. Create Category
**Endpoint**: `POST /categories`
**Access**: Admin only

**Request**:
```json
{
  "name": "Books",
  "slug": "books",
  "description": "All types of books including textbooks and novels",
  "displayOrder": 1,
  "parentId": null  // Optional: for subcategories
}
```

**Response** (201):
```json
{
  "success": true,
  "message": "Category created successfully",
  "data": {
    "id": "cmq6wjw1b0001cczpl9w5sn5p",
    "name": "Books",
    "slug": "books",
    "description": "All types of books including textbooks and novels",
    "parentId": null,
    "displayOrder": 1,
    "isActive": true,
    "createdAt": "2026-06-09T17:17:03.599Z",
    "updatedAt": "2026-06-09T17:17:03.599Z",
    "parent": null,
    "_count": {
      "children": 0,
      "products": 0
    }
  }
}
```

### 2. Get All Categories
**Endpoint**: `GET /categories`
**Access**: Public

**Query Parameters**:
- `page` (default: 1)
- `limit` (default: 10)
- `parentId` (optional: filter by parent)
- `isActive` (optional: true/false)

**Response** (200):
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "categories": [...],
    "pagination": {
      "total": 2,
      "page": 1,
      "limit": 10,
      "totalPages": 1
    }
  }
}
```

### 3. Get Category by ID
**Endpoint**: `GET /categories/:id`
**Access**: Public

### 4. Get Category by Slug
**Endpoint**: `GET /categories/slug/:slug`
**Access**: Public

### 5. Update Category
**Endpoint**: `PUT /categories/:id`
**Access**: Admin only

### 6. Delete Category
**Endpoint**: `DELETE /categories/:id`
**Access**: Admin only

**Note**: Cannot delete categories with subcategories or products.

---

## Product Endpoints

### 1. Create Product
**Endpoint**: `POST /products`
**Access**: Admin only

**Request**:
```json
{
  "name": "Introduction to Programming",
  "slug": "intro-to-programming",
  "description": "A comprehensive guide for beginners",
  "sku": "BOOK-001",
  "categoryId": "cmq6wjw1b0001cczpl9w5sn5p",
  "price": 29.99,
  "stockQuantity": 50,
  "lowStockThreshold": 10,
  "weight": 1.2,  // Optional: in kg
  "dimensions": {  // Optional
    "length": 25,
    "width": 18,
    "height": 3
  },
  "isFeatured": true,
  "isNewArrival": true,
  "locallyManufactured": false
}
```

**Response** (201):
```json
{
  "success": true,
  "message": "Product created successfully",
  "data": {
    "id": "cmq6wqnlm0003cczpx6u5rtda",
    "name": "Introduction to Programming",
    "slug": "intro-to-programming",
    "description": "A comprehensive guide for beginners",
    "sku": "BOOK-001",
    "categoryId": "cmq6wjw1b0001cczpl9w5sn5p",
    "price": "29.99",
    "stockQuantity": 50,
    "lowStockThreshold": 10,
    "isFeatured": true,
    "isNewArrival": true,
    "locallyManufactured": false,
    "isActive": true,
    "category": {
      "id": "cmq6wjw1b0001cczpl9w5sn5p",
      "name": "Books",
      "slug": "books"
    }
  }
}
```

### 2. Get All Products
**Endpoint**: `GET /products`
**Access**: Public

**Query Parameters**:
- `page` (default: 1)
- `limit` (default: 10)
- `categoryId` (filter by category)
- `search` (search in name, description, SKU)
- `isFeatured` (true/false)
- `isNewArrival` (true/false)
- `locallyManufactured` (true/false)
- `minPrice` (minimum price filter)
- `maxPrice` (maximum price filter)
- `inStock` (true: only in-stock products)
- `sortBy` (field to sort by, default: createdAt)
- `sortOrder` (asc/desc, default: desc)

**Response** (200):
```json
{
  "success": true,
  "message": "Success",
  "data": {
    "products": [
      {
        "id": "cmq6wqnlm0003cczpx6u5rtda",
        "name": "Introduction to Programming",
        "slug": "intro-to-programming",
        "price": "29.99",
        "stockQuantity": 70,
        "isFeatured": true,
        "isNewArrival": true,
        "category": {
          "id": "cmq6wjw1b0001cczpl9w5sn5p",
          "name": "Books",
          "slug": "books"
        },
        "images": [
          {
            "id": "cmq6wv3io0005cczps6sh02fh",
            "url": "https://example.com/images/intro-programming-cover.jpg",
            "altText": "Introduction to Programming Book Cover",
            "displayOrder": 0
          }
        ],
        "_count": {
          "variants": 1,
          "reviews": 0
        }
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

### 3. Get Product by ID
**Endpoint**: `GET /products/:id`
**Access**: Public

Includes: category, variants, images, specifications, review count

### 4. Get Product by Slug
**Endpoint**: `GET /products/slug/:slug`
**Access**: Public

**Response** includes full product details with:
- Category information
- All variants
- All images
- All specifications
- Review count

### 5. Get Featured Products
**Endpoint**: `GET /products/featured`
**Access**: Public

**Query Parameters**:
- `limit` (default: 10) - Maximum number of featured products to return

**Description**: Returns products marked as featured, ordered by creation date (newest first).

**Response** (200):
```json
{
  "success": true,
  "data": [
    {
      "id": "cmq6wqnlm0003cczpx6u5rtda",
      "name": "Introduction to Programming",
      "slug": "intro-to-programming",
      "price": "29.99",
      "stockQuantity": 70,
      "isFeatured": true,
      "isNewArrival": true,
      "category": {
        "id": "cmq6wjw1b0001cczpl9w5sn5p",
        "name": "Books",
        "slug": "books"
      },
      "images": [
        {
          "id": "cmq6wv3io0005cczps6sh02fh",
          "url": "https://example.com/images/intro-programming-cover.jpg",
          "altText": "Introduction to Programming Book Cover",
          "displayOrder": 0
        }
      ],
      "_count": {
        "variants": 1,
        "reviews": 5
      }
    }
  ]
}
```

### 6. Get New Arrivals
**Endpoint**: `GET /products/new-arrivals`
**Access**: Public

**Query Parameters**:
- `limit` (default: 10) - Maximum number of new arrival products to return

**Description**: Returns products marked as new arrivals, ordered by creation date (newest first).

**Response** (200): Same format as Get Featured Products

### 7. Get Products by Category ID
**Endpoint**: `GET /categories/:id/products`
**Access**: Public

**URL Parameters**:
- `id` - Category ID (cuid)

**Query Parameters**:
- `page` (default: 1)
- `limit` (default: 20)

**Description**: Returns all active products in a specific category with pagination.

**Response** (200):
```json
{
  "success": true,
  "data": {
    "products": [
      {
        "id": "cmq6wqnlm0003cczpx6u5rtda",
        "name": "Introduction to Programming",
        "slug": "intro-to-programming",
        "price": "29.99",
        "stockQuantity": 70,
        "isFeatured": true,
        "category": {
          "id": "cmq6wjw1b0001cczpl9w5sn5p",
          "name": "Books",
          "slug": "books"
        },
        "images": [
          {
            "id": "cmq6wv3io0005cczps6sh02fh",
            "url": "https://example.com/images/intro-programming-cover.jpg",
            "displayOrder": 0
          }
        ],
        "_count": {
          "variants": 1,
          "reviews": 5
        }
      }
    ],
    "pagination": {
      "total": 15,
      "page": 1,
      "limit": 20,
      "totalPages": 1
    }
  }
}
```

### 8. Get Products by Category Slug
**Endpoint**: `GET /categories/slug/:slug/products`
**Access**: Public

**URL Parameters**:
- `slug` - Category slug (e.g., "books", "islamic-books")

**Query Parameters**:
- `page` (default: 1)
- `limit` (default: 20)

**Description**: Returns all active products in a specific category using the category slug for SEO-friendly URLs.

**Response** (200): Same format as Get Products by Category ID

### 9. Update Product
**Endpoint**: `PUT /products/:id`
**Access**: Admin only

### 10. Delete Product
**Endpoint**: `DELETE /products/:id`
**Access**: Admin only

---

## Product Variant Endpoints

### 1. Create Variant
**Endpoint**: `POST /variants`
**Access**: Admin only

**Request**:
```json
{
  "productId": "cmq6wqnlm0003cczpx6u5rtda",
  "name": "Hardcover Edition",
  "sku": "BOOK-001-HC",
  "price": 39.99,
  "stockQuantity": 25,
  "attributes": {
    "binding": "Hardcover",
    "edition": "First Edition"
  }
}
```

**Response** (201):
```json
{
  "success": true,
  "message": "Variant created successfully",
  "data": {
    "id": "cmq6wuywv0004cczphmi5yia7",
    "productId": "cmq6wqnlm0003cczpx6u5rtda",
    "name": "Hardcover Edition",
    "sku": "BOOK-001-HC",
    "price": "39.99",
    "stockQuantity": 25,
    "attributes": "{\"binding\":\"Hardcover\",\"edition\":\"First Edition\"}",
    "isActive": true
  }
}
```

### 2. Get Product Variants
**Endpoint**: `GET /products/:productId/variants`
**Access**: Public

### 3. Update Variant
**Endpoint**: `PUT /variants/:id`
**Access**: Admin only

### 4. Delete Variant
**Endpoint**: `DELETE /variants/:id`
**Access**: Admin only

---

## Product Image Endpoints

### 1. Add Product Image
**Endpoint**: `POST /images`
**Access**: Admin only

**Request**:
```json
{
  "productId": "cmq6wqnlm0003cczpx6u5rtda",
  "url": "https://example.com/images/intro-programming-cover.jpg",
  "altText": "Introduction to Programming Book Cover",
  "displayOrder": 0
}
```

### 2. Get Product Images
**Endpoint**: `GET /products/:productId/images`
**Access**: Public

### 3. Update Image
**Endpoint**: `PUT /images/:id`
**Access**: Admin only

### 4. Delete Image
**Endpoint**: `DELETE /images/:id`
**Access**: Admin only

---

## Product Specification Endpoints

### 1. Add Specification
**Endpoint**: `POST /specifications`
**Access**: Admin only

**Request**:
```json
{
  "productId": "cmq6wqnlm0003cczpx6u5rtda",
  "key": "Pages",
  "value": "450"
}
```

### 2. Get Product Specifications
**Endpoint**: `GET /products/:productId/specifications`
**Access**: Public

### 3. Update Specification
**Endpoint**: `PUT /specifications/:id`
**Access**: Admin only

### 4. Delete Specification
**Endpoint**: `DELETE /specifications/:id`
**Access**: Admin only

---

## Inventory Log Endpoints

### 1. Add Inventory Log
**Endpoint**: `POST /inventory`
**Access**: Admin only

**Request**:
```json
{
  "productId": "cmq6wqnlm0003cczpx6u5rtda",
  "type": "ADDITION",  // ADDITION, DEDUCTION, ADJUSTMENT
  "quantity": 20,
  "reason": "New stock arrival"
}
```

**Response** (201):
```json
{
  "success": true,
  "message": "Inventory log added successfully",
  "data": {
    "log": {
      "id": "cmq6wv5i50007cczp9rof9sj2",
      "productId": "cmq6wqnlm0003cczpx6u5rtda",
      "type": "ADDITION",
      "quantity": 20,
      "reason": "New stock arrival",
      "createdBy": "cmq5nrccp0009jmzpi7zfu2if",
      "createdAt": "2026-06-09T17:25:49.085Z"
    },
    "newStockQuantity": 70
  }
}
```

**Inventory Types**:
- `ADDITION`: Adds quantity to current stock
- `DEDUCTION`: Subtracts quantity from current stock
- `ADJUSTMENT`: Sets stock to exact quantity value

### 2. Get Inventory Logs
**Endpoint**: `GET /products/:productId/inventory`
**Access**: Admin only

Returns last 50 inventory logs for the product.

---

## Database Schema

### Category Model
```prisma
model Category {
  id           String     @id @default(cuid())
  name         String     @unique
  slug         String     @unique
  description  String?
  parentId     String?
  displayOrder Int        @default(0)
  isActive     Boolean    @default(true)
  createdAt    DateTime   @default(now())
  updatedAt    DateTime   @updatedAt

  parent   Category?  @relation("CategoryHierarchy", fields: [parentId], references: [id])
  children Category[] @relation("CategoryHierarchy")
  products Product[]
}
```

### Product Model
```prisma
model Product {
  id                  String   @id @default(cuid())
  name                String
  slug                String   @unique
  description         String?
  sku                 String   @unique
  categoryId          String
  price               Decimal  @db.Decimal(10, 2)
  stockQuantity       Int      @default(0)
  lowStockThreshold   Int      @default(10)
  weight              Decimal? @db.Decimal(10, 2)
  dimensions          String?  // JSON
  isFeatured          Boolean  @default(false)
  isNewArrival        Boolean  @default(false)
  locallyManufactured Boolean  @default(false)
  isActive            Boolean  @default(true)
  averageRating       Decimal? @db.Decimal(3, 2)
  totalReviews        Int      @default(0)
  createdAt           DateTime @default(now())
  updatedAt           DateTime @updatedAt

  category       Category              @relation(fields: [categoryId], references: [id])
  variants       ProductVariant[]
  images         ProductImage[]
  specifications ProductSpecification[]
  inventoryLogs  InventoryLog[]
}
```

### ProductVariant Model
```prisma
model ProductVariant {
  id            String   @id @default(cuid())
  productId     String
  name          String
  sku           String   @unique
  price         Decimal  @db.Decimal(10, 2)
  stockQuantity Int      @default(0)
  attributes    String   // JSON
  isActive      Boolean  @default(true)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)
}
```

### ProductImage Model
```prisma
model ProductImage {
  id           String   @id @default(cuid())
  productId    String
  url          String
  altText      String?
  displayOrder Int      @default(0)
  createdAt    DateTime @default(now())

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)
}
```

### ProductSpecification Model
```prisma
model ProductSpecification {
  id        String   @id @default(cuid())
  productId String
  key       String
  value     String
  createdAt DateTime @default(now())

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)
}
```

### InventoryLog Model
```prisma
model InventoryLog {
  id        String   @id @default(cuid())
  productId String
  type      String   // ADDITION, DEDUCTION, ADJUSTMENT
  quantity  Int
  reason    String?
  createdBy String?
  createdAt DateTime @default(now())

  product Product @relation(fields: [productId], references: [id], onDelete: Cascade)
}
```

---

## Testing Results

### Test Cases Executed

#### ✅ Category Management
1. **Create category**: Successfully creates new categories
2. **Get all categories**: Returns paginated list with counts
3. **Get by slug**: Retrieves category with children and product count
4. **Update category**: Modifies category details
5. **Prevent deletion**: Blocks deletion of categories with products
6. **Hierarchical structure**: Parent-child relationships work correctly

#### ✅ Product Management
1. **Create product**: Successfully creates with all attributes
2. **Duplicate SKU prevention**: Returns 409 error
3. **Duplicate slug prevention**: Returns 409 error
4. **Get all products**: Returns paginated, filtered, sorted list
5. **Search functionality**: Searches name, description, SKU
6. **Price range filter**: min/max price filtering works
7. **Featured/New arrivals**: Flag-based filtering works
8. **Get by slug**: Returns complete product details
9. **Update product**: Modifies product attributes
10. **Stock validation**: Prevents negative stock

#### ✅ Access Control
1. **Public endpoints**: Categories and products accessible without auth
2. **Admin-only creation**: Returns 401 without token
3. **Admin-only updates**: Requires ADMIN role
4. **Admin-only deletion**: Requires ADMIN role

#### ✅ Product Variants
1. **Create variant**: Successfully creates with custom attributes
2. **Unique SKU**: Enforces uniqueness across variants
3. **Independent pricing**: Each variant has own price
4. **Independent stock**: Each variant tracks own inventory

#### ✅ Product Images
1. **Add image**: Successfully adds with display order
2. **Multiple images**: Supports multiple images per product
3. **Display order**: Images sorted correctly

#### ✅ Product Specifications
1. **Add specification**: Key-value pairs added successfully
2. **Multiple specs**: Supports multiple specifications
3. **Dynamic attributes**: Any key-value combination allowed

#### ✅ Inventory Management
1. **Addition**: Correctly increases stock quantity
2. **Deduction**: Correctly decreases stock quantity
3. **Adjustment**: Sets exact stock quantity
4. **Negative stock prevention**: Blocks operations causing negative stock
5. **User tracking**: Records who made changes
6. **History**: Maintains log of last 50 changes

---

## File Structure

```
src/
├── validators/
│   └── product.validator.ts      # Zod validation schemas
├── services/
│   └── product.service.ts        # Business logic
├── controllers/
│   └── product.controller.ts     # HTTP handlers
├── routes/
│   └── product.routes.ts         # Route definitions
└── middleware/
    └── auth.middleware.ts        # requireAdmin middleware
```

---

## Security Features

### Access Control
- **Public Access**: Categories and products viewable by all
- **Admin-Only**: All create, update, delete operations
- **Token Validation**: JWT verification for protected routes
- **Role Verification**: ADMIN role required for management operations

### Data Validation
- **Unique Constraints**: SKU and slug uniqueness enforced
- **Required Fields**: All essential fields validated
- **Data Types**: Type checking on all inputs
- **Price Validation**: Positive numbers only
- **Stock Validation**: Non-negative integers only

### Business Rules
- **Category Protection**: Cannot delete categories with products or subcategories
- **SKU Uniqueness**: Enforced across products and variants
- **Slug Format**: Lowercase with hyphens only
- **Inventory Safety**: Prevents negative stock quantities
- **Cascade Deletes**: Related entities deleted when parent removed

---

## Performance Considerations

### Database Optimization
- **Indexes**: Created on slug, SKU, categoryId, displayOrder
- **Pagination**: All list endpoints support pagination
- **Selective Loading**: Only load related data when needed
- **Count Queries**: Optimized with Prisma's `_count`

### API Design
- **Filtering**: Server-side filtering reduces payload size
- **Sorting**: Database-level sorting for efficiency
- **Pagination**: Prevents large data transfers
- **Image URLs**: Store URLs only, not binary data

---

## Next Steps

1. ✅ **Completed**: Product Management System
2. ⏭️ **Next**: Shopping Cart System
3. **Future Enhancements**:
   - Image upload functionality (currently URL-based)
   - Bulk product import/export
   - Product duplication feature
   - Advanced search with Elasticsearch
   - Product recommendations
   - Related products
   - Product reviews and ratings
   - Product comparison
   - Wishlist functionality
   - Low stock notifications
   - Price history tracking
   - Discount and promotion support

---

**Documentation Version**: 1.0.0
**Last Updated**: June 9, 2026
**Author**: Claude Sonnet 4.5
