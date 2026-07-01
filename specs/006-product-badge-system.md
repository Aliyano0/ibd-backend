# Product Badge System

**Feature ID:** 006
**Date:** July 1, 2026
**Status:** Implemented
**Author:** Claude (Kiro)

---

## Overview

Implemented a comprehensive product badge system that allows admins to manually assign badges to products and automatically displays system-generated badges based on business rules. The system supports up to 2 badges per product with a priority-based display system.

---

## Feature Requirements

### Badge Types
The system supports four badge types:
- **SALE** - Red badge for discounted products
- **HOT** - Orange badge for best-selling products
- **NEW** - Green badge for recently added products
- **LIMITED** - Purple badge for low-stock items

### Badge Assignment
1. **Manual Badges**: Admin can select up to 2 badges when creating/editing products
2. **Automatic Badges**: System automatically calculates badges based on product data
3. **Badge Priority**: Manual > SALE > LIMITED > HOT > NEW
4. **Display Limit**: Maximum 2 badges shown per product

### Automation Rules
- **SALE**: Automatically added when `originalPrice > price`
- **HOT**: Automatically added for top 10 best-selling products (based on `totalReviews`)
- **NEW**: Automatically added for products created within last 15 days
- **LIMITED**: Automatically added when `stockQuantity < 15`

---

## Database Changes

### Schema Updates

**File:** `ibd-backend/prisma/schema.prisma`

Added `badges` field to Product model:

```prisma
model Product {
  id                  String   @id @default(cuid())
  name                String
  slug                String   @unique
  // ... other fields
  badges              String[] @default([])
  // ... rest of fields
}
```

### Migration

**Migration:** `20260701015338_add_product_badges`

```sql
-- AlterTable
ALTER TABLE "products" ADD COLUMN "badges" TEXT[] DEFAULT ARRAY[]::TEXT[];
```

Applied successfully to production database.

---

## Backend Implementation

### 1. Validators

**File:** `ibd-backend/src/validators/product.validator.ts`

Updated validators to include badges field:

```typescript
// Create Product Schema
badges: z.array(z.enum(['SALE', 'HOT', 'NEW', 'LIMITED']))
  .max(2, 'Maximum 2 badges allowed')
  .default([])

// Update Product Schema
badges: z.array(z.enum(['SALE', 'HOT', 'NEW', 'LIMITED']))
  .max(2, 'Maximum 2 badges allowed')
  .optional()
```

### 2. Badge Calculation Logic

**File:** `ibd-backend/src/services/product.service.ts`

#### Helper Functions

**calculateAutomaticBadges()**
- Calculates automatic badges based on product data
- Returns array of badge types that apply to the product

**mergeBadges()**
- Merges manual and automatic badges
- Enforces priority: Manual > SALE > LIMITED > HOT > NEW
- Limits result to 2 badges maximum

**getTopSellerIds()**
- Retrieves IDs of top 10 best-selling products
- Currently uses `totalReviews` as proxy for sales

**attachBadgesToProduct()**
- Main function that combines all badge logic
- Called on all product retrieval endpoints
- Returns product with final calculated badges

#### Implementation Details

```typescript
type BadgeType = 'SALE' | 'HOT' | 'NEW' | 'LIMITED';

function calculateAutomaticBadges(product: {
  price: number | string;
  originalPrice?: number | string | null;
  stockQuantity: number;
  createdAt: Date | string;
  totalReviews: number;
}): BadgeType[] {
  const badges: BadgeType[] = [];

  // SALE badge
  if (originalPrice && originalPrice > price) {
    badges.push('SALE');
  }

  // LIMITED badge
  if (product.stockQuantity < 15) {
    badges.push('LIMITED');
  }

  // NEW badge
  const fifteenDaysAgo = new Date();
  fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);
  if (createdAt >= fifteenDaysAgo) {
    badges.push('NEW');
  }

  return badges;
}

function mergeBadges(manualBadges: string[], automaticBadges: BadgeType[]): BadgeType[] {
  const badgePriority: BadgeType[] = ['SALE', 'LIMITED', 'HOT', 'NEW'];
  const result: BadgeType[] = [];

  // Add manual badges first (highest priority)
  for (const badge of manualBadges) {
    if (result.length >= 2) break;
    if (badgePriority.includes(badge as BadgeType)) {
      result.push(badge as BadgeType);
    }
  }

  // Fill remaining slots with automatic badges
  for (const priorityBadge of badgePriority) {
    if (result.length >= 2) break;
    if (!result.includes(priorityBadge) && automaticBadges.includes(priorityBadge)) {
      result.push(priorityBadge);
    }
  }

  return result;
}
```

### 3. Updated Endpoints

All product retrieval endpoints now include badge calculation:
- `GET /api/v1/products` - List products
- `GET /api/v1/products/:id` - Get product by ID
- `GET /api/v1/products/slug/:slug` - Get product by slug
- `GET /api/v1/products/featured` - Get featured products
- `GET /api/v1/products/new-arrivals` - Get new arrivals
- `GET /api/v1/products/category/:id` - Get products by category

### 4. Product Creation/Update

**Create Product:**
```typescript
const product = await prisma.product.create({
  data: {
    // ... other fields
    badges: data.badges || [],
  }
});

// Attach calculated badges before returning
const topSellerIds = await getTopSellerIds();
return attachBadgesToProduct(product, topSellerIds);
```

**Update Product:**
```typescript
if (data.badges !== undefined) updateData.badges = data.badges;

const updatedProduct = await prisma.product.update({
  where: { id },
  data: updateData
});

// Attach calculated badges before returning
const topSellerIds = await getTopSellerIds();
return attachBadgesToProduct(updatedProduct, topSellerIds);
```

---

## Frontend Implementation

### 1. Type Definitions

**File:** `ibd-frontend/types/api.ts`

Updated Product interface:

```typescript
export interface Product {
  id: string;
  name: string;
  // ... other fields
  badges: string[];  // Changed from badge: string
  // ... rest of fields
}
```

### 2. Admin Forms

#### Add Product Form
**File:** `ibd-frontend/app/admin/products/new/page.tsx`

Added badge selection UI with:
- Color-coded badge buttons (SALE=red, HOT=orange, NEW=green, LIMITED=purple)
- Multi-select functionality (up to 2 badges)
- Visual feedback when limit reached
- Helper text showing automation rules

```typescript
const toggleBadge = (badge: string) => {
  setFormData(prev => {
    const currentBadges = prev.badges;

    if (currentBadges.includes(badge)) {
      return { ...prev, badges: currentBadges.filter(b => b !== badge) };
    }

    if (currentBadges.length >= 2) {
      return prev; // Maximum reached
    }

    return { ...prev, badges: [...currentBadges, badge] };
  });
};
```

#### Edit Product Form
**File:** `ibd-frontend/app/admin/products/[id]/page.tsx`

Same badge selection UI as add form, pre-populated with existing manual badges.

### 3. Product Display Components

#### ProductGridCard
**File:** `ibd-frontend/components/ProductGridCard.tsx`

```typescript
{product.badges && product.badges.length > 0 && (
  <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5">
    {product.badges.slice(0, 2).map((badge, idx) => {
      const badgeColors = {
        SALE: 'bg-red-500',
        HOT: 'bg-orange-500',
        NEW: 'bg-green-500',
        LIMITED: 'bg-purple-500'
      };
      const colorClass = badgeColors[badge as keyof typeof badgeColors] || 'bg-ibd-navy';

      return (
        <span
          key={badge}
          className={`${colorClass} text-white font-jaldi font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wide shadow-sm ${idx === 0 ? 'text-[0.7rem]' : 'text-[0.65rem]'}`}
        >
          {badge}
        </span>
      );
    })}
  </div>
)}
```

#### ProductListCard
**File:** `ibd-frontend/components/ProductListCard.tsx`

Same badge display logic as ProductGridCard.

#### ProductDetailClient
**File:** `ibd-frontend/app/product/[id]/ProductDetailClient.tsx`

Same badge display logic applied to product detail page.

---

## Badge Display Specifications

### Colors
- **SALE**: `bg-red-500` (Red)
- **HOT**: `bg-orange-500` (Orange)
- **NEW**: `bg-green-500` (Green)
- **LIMITED**: `bg-purple-500` (Purple)

### Layout
- Badges displayed in top-left corner of product images
- Stacked vertically with 1.5 spacing between badges
- First badge slightly larger than secondary badge
- Both badges have shadow for better visibility

### Typography
- Font: Jaldi Bold
- First badge: `0.7rem`
- Second badge: `0.65rem`
- White text on colored background
- Uppercase with tracking-wide

---

## Testing

### Build Status
- ✅ Backend build: Successful
- ✅ Frontend build: Successful
- ✅ TypeScript compilation: No errors

### Manual Testing Required
1. Create product with manual badges
2. Verify badge display on product cards
3. Test automatic badge calculation:
   - Create product with originalPrice > price (should show SALE)
   - Create product with stockQuantity < 15 (should show LIMITED)
   - Create new product (should show NEW for 15 days)
4. Test badge priority system
5. Verify maximum 2 badges displayed
6. Test edit product form badge selection

---

## Usage Instructions

### For Admins

#### Adding Badges to New Products
1. Navigate to Admin → Products → Add New Product
2. Fill in product details
3. In the "Product Badges" section, click badge buttons to select (max 2)
4. Selected badges show colored background
5. Save product

#### Editing Product Badges
1. Navigate to Admin → Products → Select product
2. Modify badge selection in "Product Badges" section
3. Save changes

#### Understanding Automatic Badges
- Manual badges always take priority
- System adds automatic badges if slots available
- SALE badge appears automatically when price < original price
- LIMITED badge appears when stock < 15 units
- NEW badge appears for first 15 days
- HOT badge appears for top 10 best-selling products

---

## Future Enhancements

1. **Analytics Dashboard**: Track which badges drive most conversions
2. **Custom Badges**: Allow admins to create custom badge types
3. **Badge Scheduling**: Set start/end dates for promotional badges
4. **A/B Testing**: Test different badge combinations
5. **Badge Rules Engine**: More complex automation rules
6. **Sales Integration**: Use actual order data for HOT badge instead of reviews

---

## Technical Notes

### Performance Considerations
- Badge calculation happens on-the-fly for every product retrieval
- Top seller query runs once per request, not per product
- Consider caching top seller IDs for better performance
- Badge merging logic is O(n) where n = 4 (number of badge types)

### Database Considerations
- Badges stored as PostgreSQL string array
- Supports efficient querying if needed in future
- Manual badges persisted, automatic badges calculated
- No additional indexes needed currently

---

## Related Files

### Backend
- `prisma/schema.prisma` - Schema definition
- `prisma/migrations/20260701015338_add_product_badges/` - Migration
- `src/validators/product.validator.ts` - Validation schemas
- `src/services/product.service.ts` - Badge logic

### Frontend
- `types/api.ts` - TypeScript definitions
- `app/admin/products/new/page.tsx` - Add product form
- `app/admin/products/[id]/page.tsx` - Edit product form
- `components/ProductGridCard.tsx` - Grid view display
- `components/ProductListCard.tsx` - List view display
- `app/product/[id]/ProductDetailClient.tsx` - Detail page display

---

## Conclusion

The product badge system has been successfully implemented with both manual and automatic badge assignment capabilities. The system provides a flexible, priority-based approach that allows admins to highlight specific products while automatically promoting products based on business rules. The implementation is type-safe, validated, and built for performance.
