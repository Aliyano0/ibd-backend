# 045 — Homepage support APIs (bulk / school-list inquiries, category images)

**Status**: ✅ **Implemented 2026-10-11 on branch `045-homepage-support-apis`** (uncommitted) — Part A (inquiries) and Part B (category photo) built, migrated on the **dev DB only**, 48 automated tests + live checks green. Admin inbox screen and attachments deliberately deferred. Production migration is a separate step.
**Also contains:** a fix for a latent product-list cache-key bug (see §7). **Docs:** [API reference](./045-homepage-support-apis-API.md) · [test cases](./045-homepage-support-apis-TEST-CASES.md)
**Related**: frontend `ibd-frontend/specs/043-homepage-upgrade.md` (this spec exists to serve its §Bulk & school lists and §Quick category row), backend `034`-style anti-spam (Turnstile) as used by guest checkout, `010-category-management`
**Scope**: backend only (Express + Prisma + Brevo + Cloudinary). Frontend work is specified in frontend spec 043.

---

## 1. Why

The redesigned homepage offers two ways to start a bulk order or a school-list order: a pre-filled **WhatsApp** message (no backend) and a **quote-request form** (needs this spec). It also replaces the bottom category tiles with a quick category row that shows a **photo per category** once the backend can store one (icons are used until then).

Both changes are **additive**: a new table + endpoint, and one nullable column. No existing endpoint changes shape.

## 2. Part A — Inquiries (bulk order / school list)

### 2.1 Data model (Prisma)

```prisma
enum InquiryType   { BULK_ORDER SCHOOL_LIST }
enum InquiryStatus { NEW CONTACTED CLOSED }

model Inquiry {
  id            String        @id @default(cuid())
  type          InquiryType
  status        InquiryStatus @default(NEW)
  name          String
  phone         String
  email         String?
  message       String        // what the customer needs (items, school/class for lists)
  quantity      String?       // free text: "50 reams"
  deliveryArea  String?
  source        String?       // "hero-bulk" | "hero-school" | "home-band" | "footer"
  ipHash        String?       // salted hash, for abuse analysis only — never the raw IP
  adminNote     String?
  createdAt     DateTime      @default(now())
  updatedAt     DateTime      @updatedAt

  @@index([status, createdAt])
  @@index([type])
  @@map("inquiries")
}
```

- Migration is **additive** (new enums + table). Run `prisma migrate dev` against the **dev DB only**; production gets `prisma migrate deploy` as a separate, deliberate step (same discipline as spec 044).
- Notes: no attachment column in v1 (§2.3). `EmailLog` already exists; inquiry emails are logged there like every other transactional email.

### 2.2 Endpoint

`POST /api/v1/inquiries` — **public** (guests are the target users).

| Field | Rule |
|-------|------|
| `type` | `BULK_ORDER` \| `SCHOOL_LIST` |
| `name` | trimmed, 2–100 chars |
| `phone` | digits/`+`/spaces, normalised to 10–15 digits (Pakistani mobiles `03xx…` and `+92…` accepted) |
| `email` | optional, valid format, ≤ 254 |
| `message` | 10–2000 chars |
| `quantity` | optional, ≤ 100 |
| `deliveryArea` | optional, ≤ 150 |
| `source` | optional, one of a fixed allow-list |
| `website` | **honeypot** — must be empty; a filled value returns a normal-looking `201` and stores nothing |
| `turnstileToken` | required; verified server-side with Cloudflare (same helper/pattern as guest checkout) |

Response: `sendSuccess(res, { id, message: "…" }, 201)`. Errors use the existing error middleware/format (**`422` validation**, `429` rate limit, `403` missing/invalid CSRF).

**Protection** (all required before enabling):
- New `inquiryLimiter` in `src/middleware/rateLimiter.ts` — e.g. 5 requests / hour / IP (+ 20 / day) — following `guestOrderCreationLimiter`.
- CSRF pair handled the same way as guest orders (`optionalCsrfProtection`; the frontend obtains it through the existing server action — no browser→backend call).
- **Turnstile was not added.** The repo has no Turnstile verification helper (spec 034 is not wired into any endpoint), so v1 relies on CSRF + two rate limits + the honeypot. Revisit if the form attracts abuse.
- Zod validator in `src/validators/inquiry.validator.ts`; `validate.middleware` as elsewhere.
- No raw phone/email in logs (the logger's redaction must cover the new fields — add a test).

### 2.3 Attachments — **deferred (owner, 2026-10-11)**

No file upload in v1: customers who have a school list send the photo or PDF in the WhatsApp chat ("Pakistani customers prefer WhatsApp"). The form says so next to its WhatsApp button. If uploads are wanted later, add a separate `POST /inquiries/attachment` (multipart, one file ≤ 5 MB, `jpeg|png|webp|pdf`, Cloudinary folder `ibd/inquiries`, same limiter + Turnstile) and a nullable `attachmentUrl` column — an additive migration, nothing here blocks it.

### 2.4 Notification

- `sendAdminInquiryNotification(inquiry)` in `email.service.ts` → `ADMIN_EMAIL` (new `EmailType.INQUIRY_NOTIFICATION`; goes through whichever provider `EMAIL_SERVICE` selects): type, name, phone (with a `https://wa.me/<digits>` deep link), message, quantity, area, attachment link. Sent **after** the row is saved; a mail failure must not fail the request (log + `EmailLog` FAILED, same as order emails).
- Optional auto-acknowledgement to the customer **only if an email was given** ("We received your request and will reply on WhatsApp or email").
- Respects `JOBS_ENABLED`-style safety: no outbound email in tests (mock `brevo.service`).

### 2.5 Admin (phase 3 of this part, separate frontend work)

- `GET /api/v1/admin/inquiries?status=&type=&page=` and `PATCH /api/v1/admin/inquiries/:id` (`status`, `adminNote`) behind `auth` + `role` middleware, mirroring the admin orders endpoints.
- Until the admin screen exists, the email is the inbox.

## 3. Part B — Category image

- Add `imageUrl String?` to `Category` (nullable, additive; existing rows unaffected).
- Admin category create/update accepts `imageUrl` (validator: Cloudinary URL under `ibd/categories`). Upload reuses the product-image upload path/middleware; the admin UI change belongs to frontend spec 043 (Phase 4 follow-up) or the category-management spec.
- Public `GET /categories` and `/categories/tree-view` already return full rows; they will include `imageUrl` automatically — **verify** the selects don't whitelist columns.
- Frontend `Category` type gains `imageUrl?: string | null` (frontend spec 043).

## 4. Tests (written after implementation → `045-homepage-support-apis-TEST-CASES.md`)

- Validator: each field boundary, phone normalisation, honeypot.
- Controller/integration: happy path (201, row saved, admin email requested once), validation 400, rate-limit 429, failed Turnstile 403, honeypot returns 201 **without** a row, email failure does not fail the request.
- Logging: phone/email never appear in log output.
- Category: create/update with and without `imageUrl`; list endpoints return it; old clients unaffected.

## 5. Rollout

1. Implement on a branch `045-homepage-support-apis` (backend), migrate **dev DB** only, run `npm run type-check`, `npm run lint`, `npm test`.
2. Frontend builds against the local backend (dev DB). The hosted Hugging Face Space is **production** — nothing here ships there until the owner approves.
3. Production: `prisma migrate deploy`, then deploy; the frontend flag for the form is enabled last.

## 5b. Project rules to satisfy when implementing (`ibd-backend/CLAUDE.md`)

- **PRD:** PRD.md §Needs lists *"Bulk ordering"* as a business-customer need (line 39) but defines **no functional requirement** for inquiries or quotes (only admin CSV bulk operations, FR-ADMIN-006/007). Before coding, add an FR for *customer bulk/school-list inquiries* to PRD.md (owner approval already given in conversation, 2026-10-10).
- Use the **Prisma and Neon MCP tools** for the schema change / dev-branch migration; Context7 for library docs.
- After implementation: update `DOCUMENTATION.md`, write the API doc + test-case files for this feature, and keep this spec current.
- Security focus: anti-spam, rate limits, PII-safe logging, upload validation (§2.2–2.3).

## 6. Decisions & open questions

1. ~~Attachment in v1?~~ **No — WhatsApp only** (owner, 2026-10-11).
2. ~~Customer auto-acknowledgement email~~ — **not built**; the form tells the customer we reply on WhatsApp or email.
3. ~~Admin inbox screen~~ — **deferred**; the owner email is the inbox for launch volume.
4. ~~Is the Turnstile helper reusable?~~ — **there is none** (see §2.2); not added.
5. **Production rollout (owner):** run `prisma migrate deploy` on production, deploy, set `INQUIRY_IP_SALT` (optional), then turn the frontend flag `NEXT_PUBLIC_ENABLE_QUOTE_FORM=true`.

## 7. Pre-existing bug fixed alongside (found while building the homepage)

`getProductsOptimized` caches each list for 5 minutes, but its cache key left out `locallyManufactured` and `includeInactive`. Whichever request arrived first was served to the other: after one locally-made request, plain `GET /products?page=1&limit=9` answered **4 products instead of 43**. It was latent until the homepage's "Locally made" collection started sending that filter. `includeInactive` is the same shape with a security angle: an anonymous caller could fill the public cache entry with soft-deleted products.
Fixed by adding both fields to the key (5 lines) and pinned by `tests/unit/product-list-cache-key.test.ts`.

### 7.1 `includeInactive` is now admin-only (fixed 2026-10-11)

`GET /products?includeInactive=true` was honoured for **any** caller, so a visitor could list soft-deleted products. Now:
- the route runs `optionalAuthenticate` (visitors still browse without a token; an invalid token is ignored, not an error);
- `product.controller.getProducts` removes `includeInactive` unless `req.user.role === 'ADMIN'`, **before** the query and the cache key are built — so a non-admin neither sees those products nor can fill a cache entry with them;
- non-admins are silently served the normal list (no 403), so old bookmarked URLs keep working;
- the frontend `getProducts` action sends the admin's token **only** when `includeInactive` is requested (admin products page); the public storefront stays anonymous and cacheable.

Verified live (dev DB, one product temporarily deactivated, then restored): visitor / customer token / garbage token → 42; admin token → 43; a visitor request after the admin one → still 42. Tests: `tests/unit/product-include-inactive.test.ts` (4).

### 7.2 Every inactive record is admin-only (fixed 2026-10-11)

Same rule, applied to all public reads. A hidden item looks exactly like one that does not exist (**404**), never 403. The services are safe by default (`includeInactive = false`); only the controllers pass `isAdminRequest(req)` (`src/utils/admin-request.ts`: valid token **and** role `ADMIN`), and each of these GET routes runs `optionalAuthenticate`.

| Endpoint | Visitor / customer / bad token | Admin |
|---|---|---|
| `GET /products/:id`, `/products/slug/:slug`, `/products/:id/stock` | 404 if the product is inactive | 200 |
| `GET /products/:id/variants` | 404 if the product is inactive; only active variants (`?isActive=` ignored) | all variants, `?isActive=` honoured |
| `GET /products/:id/images`, `/products/:id/specifications` | 404 if the product is inactive | 200 |
| `GET /variants/:id/images` | 404 if the variant or its product is inactive | 200 |
| `GET /categories` | active only, whatever `?isActive=` says | `?isActive=` honoured, default all |
| `GET /categories/:id`, `/categories/slug/:slug` | 404 if inactive; inactive children omitted | 200, all children |
| `GET /categories/:id/products`, `/categories/slug/:slug/products` | 404 if the category is inactive; inactive sub-categories not matched | 200 |
| `GET /categories/tree-view` | active top-level + active children | the same, plus hidden ones only with `?includeInactive=true` |

Verified live on the dev DB with one product, one variant, one top-level and one child category hidden (then restored): all rows above as visitor, customer token, garbage token and admin. Tests: `tests/unit/inactive-visibility.test.ts` (13), `tests/unit/admin-request.test.ts` (3).

**Client impact:** the storefront already hides inactive items, so nothing visible changes for customers, except that inactive **variants** no longer appear in the variant picker (they were being returned before). Checkout and "order again" already treat a missing product as "no longer available". Admin screens that need hidden records send their token (frontend `getProductById`, `getProductVariants`, `getVariantImages` take `{ admin: true }`).

**Not covered:** product reviews of a hidden product, and anything owner-scoped (cart, wishlist, orders), which are not public catalogue reads.

## 8. Validation middleware now applies the cleaned body (fixed 2026-10-11)

`validateBody` used to validate and then **throw the result away**, so handlers read exactly what the client sent: unknown fields, un-applied defaults and un-applied transforms (e.g. the order schema's `+92…` phone normalisation) never took effect.

- **Change:** `req.body` is replaced with the schema's parsed output (`src/middleware/validate.middleware.ts`). Unknown fields are dropped; defaults, trimming and transforms apply. **A handler can read only what its schema declares.**
- **Query and params are deliberately left raw.** `z.coerce.boolean()` turns `"false"` into `true`, and services compare literal strings (`includeInactive === 'true'`); substituting coerced values would change behaviour. They are still validated.
- **Audit before the change:** a compile-time check compared, for all 72 (route schema → service parameter type / cast type / direct `req.body.x` read) pairs, the fields the code can read against the fields the schema keeps, including nested objects. Result: **nothing read was missing from a schema** (honeypot `_honeypot` is declared in every schema that uses it). The check was validated with two negative controls that did fail as expected. Service parameters typed `any` would be a blind spot — there are none. The check was a throwaway script, not kept in the repo.
- **One behaviour change to know about:** new orders now store phone numbers as `+92…` (E.164) — what the order schema always intended and what the XPay spec (041) expects — instead of the raw text the customer typed.
- **Exploit closed:** `POST /users/addresses` wrote `{ userId, ...data }`, so a `userId` in the body planted an address in another user's account (reproduced against the dev DB). Fixed twice: the middleware drops the field, and `createAddress` now names every column. Re-tested live: the address belongs to the caller and a forced `id` is ignored. Tests: `tests/unit/validate.middleware.test.ts` (6), `tests/unit/user-address-mass-assignment.test.ts` (3).
- **Rule going forward:** to read a new field from a body, add it to the schema first, otherwise it silently arrives as `undefined`.
