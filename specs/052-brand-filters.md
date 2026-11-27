# 052 — Brands and publishers (backend)

Frontend side: `ibd-frontend/specs/049-brand-filters.md` · Progress: [052-Progress.md](./052-Progress.md)
Branch: `feat/brand-filters` (both repos), cut from `chore/foundation-ci-lint-deps`.
**Merge order: spec 051 first, then this.** Nothing merges or deploys before 2026-12-01.

## 1. Goal
Shoppers filter products by brand (publisher for books). Admins manage brands from the dashboard, as they do
categories. Search finds brand names. Google product data names the real maker.

## 2. Owner decisions (2026-11-27)
| # | Decision |
|---|---|
| 1 | Brands appear in the filter panel only (no brand buttons, no nesting under categories) |
| 2 | Several brands can be selected, including on All Products |
| 3 | Brand names work in search; product pages show the brand and link to that brand's products |
| 4 | One brand per product. Dollar Pointer and Piano Pointer are separate products. Pointers stay in Pens (no third category level) |
| 5 | Books have a publisher, shown as "Publisher" |
| 6 | No own-label brand for now; unbranded products stay blank (no "Generic" option) |
| 7 | Names only, no logos. Everything is managed from the admin dashboard |
| 8 | Assignments for existing products are proposed from the catalogue and applied after approval (§8) |
| 9 | Shareable filter links, no brand pages. SEO work is in frontend spec 049 |

## 3. Data model
Additive migration: one enum, one table, one nullable column. Existing rows are not changed.

```prisma
enum BrandType { BRAND  PUBLISHER }

model Brand {
  id           String    @id @default(cuid())
  name         String
  nameKey      String    @unique  // trimmed, single-spaced, lower-cased name
  slug         String    @unique  // set on create; never changes
  type         BrandType @default(BRAND)
  displayOrder Int       @default(0)
  isActive     Boolean   @default(true)
  createdAt    DateTime  @default(now())
  updatedAt    DateTime  @updatedAt
  products     Product[]
  @@map("brands")
}
// Product: brandId String?  ·  brand Brand? (onDelete: Restrict)  ·  @@index([brandId])
```
- `nameKey` makes "Dollar" and "dollar " the same name, enforced by the database.
- The slug is made on the server (`&` → `and`, other punctuation → `-`; "M&G" → `m-and-g`). A clash gets `-2`.
  A name with no Latin letter or digit is rejected, because it cannot make a slug.
- The slug stays the same after a rename, so shared links keep working.

## 4. API
| Method and path | Access | Purpose |
|---|---|---|
| `GET /brands` | public, signed `service:web` read, public cache | Filter options with product counts |
| `GET /admin/brands` | admin | All brands, hidden ones included, with product counts |
| `POST /admin/brands` | admin | Create (`name`, `type`) |
| `PUT /admin/brands/reorder` | admin | Save the order; registered **before** `/:id` |
| `PUT /admin/brands/:id` | admin | Rename, change type, hide or restore (`isActive`) |
| `DELETE /admin/brands/:id` | admin | Remove = hide. Product links are kept |

- Writes use the same protections as category writes. Moderators have no brand management.
- Bodies are validated with Zod: `name` 1–60 characters after trimming; unknown fields are not saved.
- A duplicate name answers 409. If the match is a hidden brand, the message says to restore it.
- Every route gets a line in `tests/unit/route-access.test.ts`.
- `/brands` joins `SERVICE_GET_PREFIXES` here **and** in the storefront's `lib/internal-signing.ts`.

### 4.1 `GET /brands`
- Accepts the product list's filters: `categoryId`, `categoryIds`, `search`, `isFeatured`, `isNewArrival`,
  `locallyManufactured`, `minPrice`, `maxPrice`, `inStock`, plus `brand` (the current selection).
- Returns `{ brands: [{ id, name, slug, type, count }] }`, ordered by `displayOrder`, then name.
- `count` is the number of **active** products matching every filter **except** `brand`, so choosing Dollar does
  not hide Piano.
- Lists visible brands with a count above 0. A selected visible brand is also listed when its count is 0, so it can
  be unticked. A selected slug missing from the answer is unknown or hidden.
- `includeInactive` is not accepted.

## 5. Products
- Create and update accept `brandId`: optional; `null` clears it; an unknown ID answers 404. A hidden brand cannot
  be newly assigned (400); a product that already has it can be saved without losing it.
- The list accepts `brand=dollar,piano` (slugs, OR). It combines with the other filters with AND. Hidden or unknown
  slugs match nothing.
- Search also matches the name of a visible brand.
- Public list and detail return `brand: { id, name, slug, type } | null`. A hidden brand is `null` and its `brandId`
  is not returned.
- The admin reads (by ID with a staff token, and the list with `includeInactive=true`) and the create and update
  answers also give `brandId` and the brand's `isActive`. The slug page always has the public shape, because one
  cached answer serves shoppers and staff.
- Other queries load whole product rows (cart, orders, wishlist, featured, category products), so the database
  client hides `brandId` by default (`omit` in `src/config/database.ts`). The TypeScript types still list it: a new
  query that needs it must ask with `select` or `omit: { brandId: false }`, or it gets `undefined`.

### 5.1 Traps in the current code
- The controller serves the list and the slug page from **`product.service.optimized.ts`**. The admin edit form's
  by-ID read uses `product.service.ts`. Brand support belongs in the paths that are called;
  `product.service.ts#getProducts` has no caller and is left alone.
- The list's cache key names each filter by hand. `brand` **must** be added to it, with slugs sorted and
  de-duplicated, or one brand's results are served for another. Extend `tests/unit/product-list-cache-key.test.ts`.
- The slug page uses an explicit `select`; the brand must be added to it.
- The list and the counts share one function that builds the filter, so they cannot disagree.

## 6. Caching
`GET /brands` uses `cachePublicResponse()`. Brand writes are catalogue writes, so the existing
`clearPublicCacheOnWrite` empties the cache. Brand writes also invalidate the product list and slug caches.

## 7. Security
Admin-only writes; validated input; parameterised Prisma queries only; the length and number of `brand` slugs are
capped (20) before querying; hidden brands are not exposed on public reads.

## 8. Assigning existing products
`scripts/assign-brands.ts` (command), with the approved list and the logic in `scripts/brand-assignments.ts`.

```
DIRECT_URL=postgresql://… npm run brands:assign                  # dry run: prints the plan, writes nothing
DIRECT_URL=postgresql://… npm run brands:assign -- --apply       # writes to a local database
… npm run brands:assign -- --apply --confirm-host=<host>         # writes to a database on another machine
```
- **It does not read `.env`**, which has pointed at the production database before. The database is named in the
  shell. It prints the host and database name, never the connection string.
- **Dry run by default.** Writing to a database on another machine also needs its host repeated. Other arguments are
  refused, so a mistyped flag is not ignored.
- Matches products by slug. It reports listed products it cannot find and active products that stay blank.
- Creates missing brands and sets `brandId` only where it is empty. It keeps a brand an admin has already set, does
  not assign a hidden brand and does not change an existing brand's type; each case is reported.
- Corrects "CTIFREE" to "Citifree" in the Citifree calculator's description.
- Writes in one transaction (all or nothing). Each update repeats its condition, so a dashboard edit made after the
  plan was read is not overwritten. Running it again changes nothing.
- Writes to the database directly, which does not clear caches. Afterwards, save any brand in the dashboard.
- Runs on the local database during the build. **Production needs the owner's go-ahead**, after the list is compared
  with the production catalogue (the proposal came from a copy of the dev catalogue).

### 8.1 Approved list (29 of 43 real products in the local copy)
| Brand | Products |
|---|---|
| Casio | FX82MS · fx991ES PLUS 2nd Edition · fx991ES plus (both fx-991ES listings stay) |
| Dollar | Board Ink 15ml · My Pencil · Pointer WOW Fineliner |
| STD | H-30 Hole Punch · Heavy Duty Hole Punch |
| Oxford (**publisher**) | Countdown Math Book · Salam Islamiyat Book |
| BLC | A4 Printing Paper 70Gsm |
| Citifree | Calculator CT 140E |
| Crown | Office Attendance Register |
| Dux | Jumbo 12 Color Pencils |
| EcoTone | Laser Toner |
| Euro Pen | Money Tester Pen |
| Fuji | Gun Tacker Stapler |
| Garden | Snow Spray |
| Goldfish | 12 Color Pencils |
| Kids Wish | Fomic Clay |
| M&G | Writing Pencils |
| Mercury | Stapler |
| Osaka | Tape |
| PASBAN | Mouse/Rat Trap Book |
| Pilot | Master Board Marker |
| POLO | Sticky Notes |
| SHENGHAN | Spiral Notebook |
| Shiny | Round Stamp |
| Tuff | Hot Glue Sticks |

Euro Pen and Garden follow the owner's note that those two are sold as "Euro Pen Money Tester" and "Garden Snow
Spray". The other 14 real products stay blank. The two XPay test widgets are ignored. A Piano brand is added by the
admin when a Piano product exists.

## 9. Phases
1. Schema, migration, brand service, admin routes, validation, route-access lines.
2. Product assignment, list filter and cache key, search, `GET /brands` with counts and its signed-read prefix,
   detail responses.
3. Assignment script (built and run on the local database only).

Each phase: tests first, then `format`, `lint:ci`, `typecheck`, tests (database suites on local `ibd_test` only),
`build`. Update [052-Progress.md](./052-Progress.md), the API docs and `DOCUMENTATION.md`; write
`052-brand-filters-TEST-CASES.md` after implementation.

## 10. Rollout
1. After spec 051 is live. Deploy this backend **before** the storefront: the new storefront needs `GET /brands` and
   its signed-read prefix. The migration is additive and the old storefront ignores the new fields.
2. With the direct (non-pooler) production URL in the shell, run the dry run. Compare its plan, and its lists of
   missing and blank products, with §8.1. After the owner's go-ahead, apply with `--confirm-host`, then save any
   brand in the dashboard. From WSL, a Neon `ETIMEDOUT` is fixed by
   `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=3000`.
3. Rollback: redeploy the previous backend. The new table and column can stay; the old code does not read them.

## 11. Out of scope
Logos, brand pages, an own-label brand, brands per variant, a third category level, brand filters on variant
attributes.

## 12. Found while building
The add-to-cart stock check did nothing for products without variants (`checkStock` read a field that does not
exist). The owner asked for the fix on 2026-11-27. It is on the foundation branch (spec 051 §7.5, `df7b4aa`) and
merged into this branch.
