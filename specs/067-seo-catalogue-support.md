# 067: Backend support for better SEO

**Status:** built 2026-12-14, not released. Progress: [067-Progress.md](./067-Progress.md). Main spec, with the audit and reasons: `ibd-frontend/specs/065-seo-catalogue-discovery.md`.

## 1. Why

The storefront will give each category its own address (`/category/<slug>`) and each list page its own address (`?page=2`). Most of the work is in the frontend. The API needs three small guarantees first.

## 2. Changes (no migration), needed before frontend phase 4

1. **Reserved addresses.** Add `category` and `brand` to `RESERVED_SLUGS` (`campaign.service.ts`); `categories` is there but `category` is not. Check, read only, that no live campaign uses either.
2. **Stable list order.** `getProductsOptimized` sorts by one field (`createdAt`, `totalReviews`, `averageRating`), so products with equal values can repeat or go missing between pages. Add `id` as the second sort key everywhere.
3. **Category and product slugs do not change.** `PUT /categories/:id` accepts a new `slug`, though no admin screen sends one. Refuse a different slug with a clear validation error, as brands already do (052: made on create, never changed). The same slug sent back is accepted. The product update accepts a new slug too, and five product addresses Google had ranked are now 404s (frontend 065 §2, S6), so it gets the same rule.
4. **Counts of visible products** (added while building). `GET /categories/tree-view` counted hidden products too. The storefront hides empty categories by this number, so it now counts active products only, unless an admin asks for inactive ones.

## 3. Dropped

Barcode and maker's code fields (`gtin`, `mpn`): the owner will not enter them (2026-12-14).

## 4. Not changed

- Category intro text: `Category.description` exists and is filled for all 48 categories.
- The `limit` query value has no upper bound (the sitemap asks for 5000). Worth a cap some day, not part of this spec.

## 5. Tests

- Reserved: creating a campaign called `category` or `brand` is refused.
- Order: 30 products with the same `createdAt`, read in pages of 24, give 30 different products. The same for each sort.
- Slug (category and product): changed → 400; same → 200; a rename leaves the slug alone.

Local database only. Update `DOCUMENTATION.md` and write the API and test-case files when built.
