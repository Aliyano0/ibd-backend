# Spec 023: Online Bank/Wallet Transfer Payment API

**Status**: Production-Ready (Approved for Implementation)
**Created**: 2026-09-10
**Updated**: September 2026 (v2 — revised after cross-spec review)
**Backend Spec**: 023
**Frontend Spec**: 039
**Priority**: High
**Related Specs**: 014 (Guest Checkout), 016 (Order Total Validation), 021 (PayFast — future), 008 (Bot Protection)

---

## Revision History (v2)

| Change | Reason |
|---|---|
| Use existing `BANK_TRANSFER` enum instead of new `ONLINE_TRANSFER` | Value already exists in schema, validators, and frontend types |
| Rename `ONLINE` → `PAYFAST_ONLINE` | Aligns with future PayFast integration (spec 021); value is dormant (zero rows, zero write paths) |
| Receipt is now **mandatory before order placement** | Removes the receipt-reminder cron job, its email template, and `receiptUploadReminderSent` field entirely |
| Added `PAYMENT_REJECTED` order status + customer rejection email + re-upload flow | Admin rejection must notify the customer and allow recovery |
| Guest checkout fully supported (upload, tracking, re-upload) | Ownership via `guestEmail` + `orderNumber`, mirroring the existing track-order pattern |
| Receipt/verification fields moved onto the existing `Payment` model | `Order` model gains **no new fields**; `Payment` was dormant with a perfect fit |
| URL encryption replaced with Cloudinary signed URLs | Storing only the `public_id` and generating signed delivery URLs on demand is strictly more secure than AES-encrypted URLs (no key to leak, no static IV issue) and simpler |
| Draft resume tokens stored **hashed**; server re-validates prices/stock on resume | Prevents link forgery and stale-price orders |
| Env vars aligned to what already exists in `.env` | `BANK_ACCOUNT_NAME`, `BANK_ACCOUNT_NUMBER`, `BANK_NAME`, `BANK_BRANCH`, `ADMIN_EMAIL` are already set — no `IBD_*` aliases |
| `node-cron` added to dependencies; multer stays at `^2.2.0` | Follows existing `package.json` versions |

---

## Overview

Backend API and services for secure bank/wallet transfer payment processing, receipt management, admin verification workflow, automated notifications, and abandoned-checkout recovery.

**Core flow**: Customer selects Bank Transfer at checkout → picks an account (bank / Easypaisa / JazzCash / Nayapay) → transfers money → **uploads receipt before placing the order (mandatory)** → order is created with status `PENDING` → admin verifies → order becomes `CONFIRMED` (approved) or `PAYMENT_REJECTED` (rejected, customer may re-upload a receipt).

## Goals

1. Extend the order system to use the existing `BANK_TRANSFER` payment method
2. Two-phase receipt upload: pre-upload → token → attach at order creation (mandatory, never optional)
3. Reuse the existing `Payment` model for receipt & verification data — no new fields on `Order`
4. Admin payment verification APIs with full audit trail
5. Automated customer/admin emails at every state transition
6. Draft order system for abandoned-checkout recovery (server-side price re-validation on resume)
7. Scheduled jobs: abandoned-cart emails + cleanup (drafts and orphan receipts)
8. Full guest-checkout parity (spec 014)

---

## Database Schema Changes

**File**: `prisma/schema.prisma`

### 1. Enum Changes

```prisma
enum OrderStatus {
  PENDING
  CONFIRMED
  PROCESSING
  SHIPPED
  DELIVERED
  CANCELLED
  REFUNDED
  PAYMENT_REJECTED   // NEW — admin rejected the payment receipt
}

enum PaymentMethod {
  COD
  BANK_TRANSFER       // EXISTING — now active for this feature
  PAYFAST_ONLINE      // RENAMED from 'ONLINE' — reserved for spec 021
}
```

**Migration SQL** (PostgreSQL):

```sql
-- Append new enum value (safe: appending is non-breaking)
ALTER TYPE "OrderStatus" ADD VALUE 'PAYMENT_REJECTED';

-- Rename dormant value (PG 10+; safe: zero rows reference 'ONLINE')
ALTER TYPE "PaymentMethod" RENAME VALUE 'ONLINE' TO 'PAYFAST_ONLINE';
```

> ⚠️ `ONLINE` has no rows and no write path in the codebase (verified: only type definitions and constants reference it). If any environment somehow contains `ONLINE` rows, map them to `PAYFAST_ONLINE` before renaming.

### 2. Extend the Existing `Payment` Model

The `Payment` model already exists and is fully dormant (no code reads/writes it). Extend it and drop the unused `bankTransferProof` column:

```prisma
model Payment {
  id              String        @id @default(cuid())
  orderId         String        @unique
  paymentMethod   PaymentMethod
  paymentStatus   PaymentStatus @default(PENDING)
  amount          Decimal       @db.Decimal(10, 2)
  transactionId   String?       // Reserved for PAYFAST_ONLINE (spec 021)
  accountUsed     String?       // 'bank' | 'easypaisa' | 'jazzcash' | 'nayapay'
  receiptPublicId String?       // Cloudinary public ID (authenticated asset)
  verifiedAt      DateTime?
  verifiedBy      String?       // Admin user ID (audit)
  rejectedReason  String?       @db.Text
  paidAt          DateTime?
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt
  order           Order         @relation(fields: [orderId], references: [id], onDelete: Cascade)

  @@index([orderId])
  @@map("payments")
}
```

**Changes vs. current schema**:
- `bankTransferProof String?` → **removed** (never referenced in code; drop the column in migration)
- Added: `accountUsed`, `receiptPublicId`, `verifiedAt`, `verifiedBy`, `rejectedReason`

### 3. `Order` Model — No New Fields

The `Order` model gains **nothing** except the new enum values above. Verification state lives on `Payment`; receipt upload time is `Payment.createdAt`; which account was used is `Payment.accountUsed`. This keeps a single source of truth per concern:
- Display/state → `Order.status` (authoritative)
- Payment detail → `Payment` (mirrors: reject sets `Order.status = PAYMENT_REJECTED` **and** `Payment.paymentStatus = FAILED` in one transaction)

### 4. New `DraftOrder` Model

Fields align with `Order` (no separate `tax` field — tax is not charged today; `Order.taxAmount` already defaults to `0` and drafts simply omit it):

```prisma
model DraftOrder {
  id                      String   @id @default(cuid())
  userId                  String?
  user                    User?    @relation(fields: [userId], references: [id], onDelete: Cascade)
  guestEmail              String?

  // Checkout snapshot (JSON)
  shippingAddress         Json
  billingAddress          Json
  items                   Json     // [{ productId, variantId?, quantity }]

  paymentMethod           PaymentMethod
  paymentAccountSelected  String?

  // Calculations — snapshot values; ALWAYS re-validated server-side on resume
  subtotal                Decimal  @db.Decimal(10, 2)
  shippingCost            Decimal  @default(0) @db.Decimal(10, 2)
  discountAmount          Decimal  @default(0) @db.Decimal(10, 2)
  total                   Decimal  @db.Decimal(10, 2)
  promoCodeId             String?
  shippingMethodId        String?

  // Recovery
  resumeTokenHash         String?  @unique   // SHA-256 of the raw token — NEVER store raw tokens
  abandonedCartEmailSent  Boolean  @default(false)
  lastAbandonedEmailAt    DateTime?

  expiresAt               DateTime
  createdAt               DateTime @default(now())
  updatedAt               DateTime @updatedAt

  @@index([userId])
  @@index([guestEmail])
  @@index([expiresAt])
  @@index([abandonedCartEmailSent, createdAt])
  @@map("draft_orders")
}
```

### 5. Migration

```bash
npx prisma migrate dev --name bank-transfer-payments-and-draft-orders
```

The migration must contain: the two enum alterations, `Payment` column adds/drop, and the `draft_orders` table.

---

## Code Touchpoints (Enum Alignment)

Every file that hardcodes payment-method values must be updated in the same PR:

| File | Change |
|---|---|
| `prisma/schema.prisma` | Enums per above |
| `src/utils/constants.ts:70` (`PAYMENT_METHOD`) | `ONLINE: 'ONLINE'` → `PAYFAST_ONLINE: 'PAYFAST_ONLINE'` |
| `src/types/common.types.ts:44` | `'COD' \| 'BANK_TRANSFER' \| 'PAYFAST_ONLINE'` |
| `src/validators/order.validator.ts:68` | `z.enum(['COD', 'BANK_TRANSFER'])` — already correct; add `paymentAccountSelected` + `receiptToken` fields (see below) |
| `src/validators/*` (any other `ONLINE` refs) | Grep and update |
| Frontend `types/api.ts:336`, `lib/validators/checkout.ts:105`, `useOrderSubmission.ts:136` | See frontend spec 039 |

---

## Environment Variables

**Already present in `.env` (use as-is — these are the canonical names):**

```bash
BANK_ACCOUNT_NAME=<account title>     # e.g. account holder name
BANK_ACCOUNT_NUMBER=<number>
BANK_NAME=<bank name>
BANK_BRANCH=<branch>
ADMIN_EMAIL=<admin notification email>   # already consumed by email.service.ts
```

**Additions:**

```bash
# Mobile wallets (numbers shown to customers at checkout)
EASYPAISA_NUMBER=03XXXXXXXXX
JAZZCASH_NUMBER=03XXXXXXXXX
NAYAPAY_NUMBER=03XXXXXXXXX

# Cloudinary receipts folder (CLOUDINARY_* creds already set)
CLOUDINARY_RECEIPTS_FOLDER=payment-receipts

# Draft orders
DRAFT_ORDER_EXPIRY_HOURS=72
ABANDONED_CART_EMAIL_DELAY_HOURS=6
```

**Removed from v1 of this spec** (no longer needed): `IBD_*` bank vars, `IBD_ADMIN_EMAIL`, `RECEIPT_ENCRYPTION_KEY`, `RECEIPT_ENCRYPTION_IV`. Receipt HMAC signing reuses the existing `JWT_SECRET`.

---

## API Endpoints

### 1. Get Bank/Wallet Details

**Endpoint**: `GET /api/payment/bank-details`
**Auth**: None (public) · **Cache**: 1 hour (values are static)

**Response**:
```typescript
{
  success: true,
  data: {
    bank: {
      name: string,          // BANK_NAME
      title: string,         // BANK_ACCOUNT_NAME
      accountNumber: string, // BANK_ACCOUNT_NUMBER
      branch: string         // BANK_BRANCH
    },
    wallets: {
      easypaisa: string,
      jazzcash: string,
      nayapay: string
    }
  }
}
```

**Implementation file**: `src/controllers/payment.controller.ts` (new)

---

### 2. Pre-Upload Receipt (before order placement)

**Endpoint**: `POST /api/payment/receipts`
**Auth**: Optional (guests allowed) · **Rate limit**: 10 requests/IP/hour
**Content-Type**: `multipart/form-data`

**Request**: `receipt` file (JPEG/PNG/WebP/PDF, max 5MB) + `_honeypot` text field (must be empty)

**Server-side validation** (never trust the client):
1. Honeypot must be empty (existing `_honeypot` convention from `order.controller.ts`)
2. **Magic-byte sniffing** — reject if the file content doesn't match its extension:
   - JPEG: `FF D8 FF` · PNG: `89 50 4E 47` · WebP: `RIFF....WEBP` · PDF: `%PDF`
3. Size ≤ 5MB (5 * 1024 * 1024)

**Multer config** — add to `src/middleware/upload.middleware.ts` (keep existing exports untouched; multer stays `^2.2.0`):

```typescript
const receiptFilter = (_req, file, cb) => {
  const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];
  allowed.includes(file.mimetype)
    ? cb(null, true)
    : cb(new BadRequestError('Invalid file type. Only JPEG, PNG, WebP, or PDF allowed'));
};

export const uploadReceipt = multer({
  storage: multer.memoryStorage(),
  fileFilter: receiptFilter,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
}).single('receipt');
```

Magic-byte validation happens in the controller (after memory upload, before Cloudinary) via a small `validateFileSignature(buffer, mimetype)` utility.

**Cloudinary upload**:
```typescript
const result = await cloudinary.uploader.upload(fileBuffer, {
  folder: `${process.env.CLOUDINARY_RECEIPTS_FOLDER}/tmp`,
  resource_type: 'auto',
  type: 'authenticated',        // private asset — requires signed URL to view
  unique_filename: true
});
```

**Receipt token** (HMAC — binds the uploaded asset to this backend so it can't be swapped for an arbitrary public ID at order creation):

```typescript
// src/services/receipt-token.service.ts
const hmac = (publicId: string) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET!).update(publicId).digest('base64url');

export const signReceiptToken = (publicId: string) => `${publicId}.${hmac(publicId)}`;
export const verifyReceiptToken = (token: string): string | null => {
  const idx = token.lastIndexOf('.');
  if (idx < 0) return null;
  const publicId = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = hmac(publicId);
  // timing-safe compare
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) ? publicId : null;
};
```

**Response**:
```typescript
{
  success: true,
  message: 'Receipt uploaded',
  data: {
    receiptToken: string,   // `${publicId}.${hmac}` — required at order creation
    fileType: string,      // echoed for preview UI
    expiresAt: string      // 24h — after which tmp cleanup deletes it
  }
}
```

**Errors**: 400 invalid type/size/signature · 400 honeypot triggered · 429 rate limited · 500 upload failed

---

### 3. Create Order (Modified — Existing Endpoint)

**Endpoint**: `POST /api/orders` (existing; guest-capable per spec 014)
**Body additions** when `paymentMethod = 'BANK_TRANSFER'`:

```typescript
paymentMethod: 'BANK_TRANSFER',            // zod enum now allows it
paymentAccountSelected: 'bank' | 'easypaisa' | 'jazzcash' | 'nayapay',  // required
receiptToken: string,                       // required — from step 2
```

**Zod update** (`src/validators/order.validator.ts`):
```typescript
paymentMethod: z.enum(['COD', 'BANK_TRANSFER']),
paymentAccountSelected: z.enum(['bank', 'easypaisa', 'jazzcash', 'nayapay']).optional(),
receiptToken: z.string().min(1).optional(),
// then: .refine(d => d.paymentMethod !== 'BANK_TRANSFER' || (d.paymentAccountSelected && d.receiptToken),
//   { message: 'Bank transfer requires an account selection and a receipt' })
```

**Process** (extends the existing `orderService.createOrder` transaction):
1. Existing honeypot + validation + **server-side total re-validation (spec 016 — client totals are advisory)**
2. `verifyReceiptToken(receiptToken)` → invalid/expired signature → 400 `'Receipt token invalid or expired — please re-upload'`
3. Confirm the asset exists: `cloudinary.api.resource(publicId, { type: 'authenticated' })` → 404/400 if deleted
4. Inside the existing `$transaction`:
   - Create `Order` (status `PENDING`, `paymentStatus PENDING`)
   - Create `OrderItem` rows + stock decrement (existing logic)
   - Create `Payment`: `accountUsed`, `receiptPublicId` = publicId from token, `amount` = order total, status `PENDING`
5. After commit — best-effort, non-blocking (log failures, never fail the order):
   - `cloudinary.uploader.rename(publicId, finalPublicId, { type: 'authenticated', invalidate: true })` where `finalPublicId = payment-receipts/{orderId}/receipt` (moves it out of `tmp/` so cleanup can't claim it; on rename failure, retry once, then leave in `tmp/` — the cleanup job cross-checks the DB before deleting)
   - Email customer: "Order Pending Verification" (below)
   - Email admin: "New Payment Receipt" with signed receipt URL (below)
6. Response: created order incl. `orderNumber` (guests use it for tracking)

**Errors**: all existing order-creation errors + 400 receipt token invalid/missing asset.

---

### 4. Re-Upload Receipt After Rejection

**Endpoint**: `POST /api/orders/:orderId/receipt`
**Rate limit**: 5 requests/IP/hour

**Ownership** — either:
- **Authenticated**: JWT user must equal `order.userId`, or
- **Guest**: body must include `guestEmail` matching `order.guestEmail` (same trust model as the existing guest track-order endpoint)

**Body**: `{ receiptToken: string, guestEmail?: string, _honeypot?: string }`

**Guards**:
- `paymentMethod = 'BANK_TRANSFER'`
- `Order.status ∈ { PAYMENT_REJECTED, PENDING }` (PENDING covers the rare case of a receipt lost between upload and order creation)
- New token verifies + asset exists

**Process** (single transaction):
1. Destroy the old Cloudinary asset (`cloudinary.uploader.destroy(oldPublicId)`) — best-effort after commit
2. `Payment.receiptPublicId` = new publicId, `rejectedReason = null`, `paymentStatus = PENDING`
3. `Order.status = PENDING` (re-enters the admin pending queue)
4. Rename new asset to `payment-receipts/{orderId}/receipt-{n}`
5. Email admin: new receipt submitted for previously rejected order

**Errors**: 403 not owner · 404 order not found · 409 status not in allowed set · 400 bad token

---

### 5. Create/Update Draft Order

**Endpoint**: `POST /api/orders/draft`
**Auth**: Optional · **Rate limit**: 5 requests/IP/hour
**Upsert semantics**: one active draft per identity — a new submission from the same `userId`/`guestEmail` **replaces** their existing non-expired draft (prevents email-spam volume and stale duplicates).

**Trigger**: Frontend saves a draft when the customer reaches the **payment step** and updates it on entering review (see frontend spec 039).

> **Implementation note (spec 040 §5):** the limiter is **guest-only — 5/IP/hour**
> with `skip: (req) => !!req.user`, so authenticated customers are never counted.
> The route runs `optionalAuthenticate` **before** the limiter so that skip can see
> `req.user`. See the note under §Security "Rate limits" below.

**Body**:
```typescript
{
  guestEmail?: string,           // required when unauthenticated
  shippingAddress: OrderAddress,
  billingAddress: OrderAddress,
  items: Array<{ productId: string, variantId?: string, quantity: number }>,
  paymentMethod: 'COD' | 'BANK_TRANSFER',
  paymentAccountSelected?: string,
  subtotal: number,               // snapshot — advisory only
  shippingCost?: number,
  discountAmount?: number,
  total: number,                  // snapshot — advisory only
  promoCodeId?: string,
  shippingMethodId?: string
}
```

**Validation**: identity present (userId from JWT or guestEmail), items non-empty, products exist & in stock at save time.

**Process**:
1. Generate `resumeToken = crypto.randomBytes(32).toString('base64url')`
2. Store **only** `SHA-256(resumeToken)` in `resumeTokenHash` (a DB leak must not yield usable links)
3. `expiresAt = now + DRAFT_ORDER_EXPIRY_HOURS (72h)`
4. Upsert draft
5. Response: `{ draftOrderId, resumeToken, expiresAt }` — token shown once, only in this response

---

### 6. Resume Draft Order

**Endpoint**: `GET /api/orders/draft/:token`

**Process**:
1. Hash the token (`SHA-256`), look up the draft → 404 if none
2. `expiresAt < now` → **410 Gone** (`{ expired: true }`) — frontend offers a fresh checkout
3. **Re-validate everything server-side** (this is the anti-stale-price core):
   - Re-fetch each product/variant: existence, `inStock`, current price
   - Re-validate promo code (may have expired/been fully redeemed)
   - Re-validate shipping method (may have changed price/availability)
   - Recompute subtotal / shipping / discount / total with current values
4. Return the draft **plus** the re-validated snapshot and a change report:

```typescript
{
  success: true,
  data: {
    draftOrder: DraftOrder,
    revalidated: {
      items: Array<{ productId, variantId?, name, unitPrice, quantity, available: boolean }>,
      subtotal, shippingCost, discountAmount, total
    },
    changes: Array<
      | { type: 'price', productId, variantId?, old: number, new: number }
      | { type: 'stock', productId, variantId?, available: false }
      | { type: 'unavailable', productId }
      | { type: 'promo', message: string }
      | { type: 'shipping', message: string }
    >
  }
}
```

The frontend prefills from `draftOrder` but must display/use `revalidated` totals; final order placement goes through `POST /api/orders` which re-validates again (spec 016). Draft totals are never trusted.

**Errors**: 404 not found · 410 expired

---

### 7. Admin: Pending Payment Verifications

**Endpoint**: `GET /api/admin/orders/pending-verification`
**Auth**: Admin (existing role middleware)

**Query**: `page` (1) · `limit` (20, max 100) · `sortBy`: `newest|oldest|amount` · `timeRange`: `today|week|month|all`

**Implementation**: query `Order` where `status = PENDING` and `paymentMethod = 'BANK_TRANSFER'`, joined with `Payment`, user, and items. For each row, generate a **signed Cloudinary URL** (see Security) with a 1-hour TTL for the receipt.

**Response**:
```typescript
{
  success: true,
  data: {
    orders: Array<{
      id, orderNumber,
      customer: { id?, fullName, email, isGuest },   // guests have no id
      total, paymentAccountUsed,
      receiptUrl,          // signed URL, 1h TTL — regenerate per request
      receiptUploadedAt,   // Payment.createdAt
      createdAt,
      items: Array<{ productName, variantName?, quantity, price }>
    }>,
    pagination: { page, limit, total, totalPages }
  }
}
```

---

### 8. Admin: Verify Payment (Approve/Reject)

**Endpoint**: `POST /api/admin/orders/:orderId/verify-payment`
**Auth**: Admin

**Body**: `{ approved: boolean, rejectionReason?: string }` — `rejectionReason` **required** when `approved = false`.

**Guards**: order exists · `paymentMethod = 'BANK_TRANSFER'` · `Order.status = PENDING` (else **409 already verified**).

**Approve** (single transaction):
- `Order.status = CONFIRMED`
- `Payment.paymentStatus = PAID`, `paidAt`, `verifiedAt`, `verifiedBy = admin.id`
- Email customer: "Payment Approved"

**Reject** (single transaction):
- `Order.status = PAYMENT_REJECTED`
- `Payment.paymentStatus = FAILED`, `rejectedReason`, `verifiedAt`, `verifiedBy`
- Email customer: "Payment Rejected" — reason, receipt attached (see email section), re-upload instructions

**Response**: `{ orderId, status: OrderStatus, verifiedAt }`
**Errors**: 400 missing reason · 403 not admin · 404 not found · 409 already verified

**Audit**: log admin ID, order ID, action, and reason via `logger.info('[PaymentVerification] ...')` — retained with structured logs.

---

### 9. Admin: Verification History

**Endpoint**: `GET /api/admin/orders/verification-history`
**Auth**: Admin

**Query**: `page` · `limit` · `status: 'approved'|'rejected'|'all'` · `dateFrom` · `dateTo`

Returns verified orders with `verifiedBy` admin name, `verifiedAt`, `rejectedReason` (if any), signed receipt URLs.

---

## Services

### Draft Order Service — `src/services/draft-order.service.ts`

- `createOrUpdateDraft(data, userId?)` — upsert + token generation + hashing (as above)
- `resumeDraft(token)` — hash lookup, expiry check, **server-side re-validation**, change report
- `markAbandonedEmailSent(id)` — sets flag + `lastAbandonedEmailAt`

### Receipt Token Service — `src/services/receipt-token.service.ts`
HMAC sign/verify as specified in endpoint 2.

### Signed URL Service — `src/services/receipt-url.service.ts`

```typescript
import { v2 as cloudinary } from 'cloudinary';

/** Signed delivery URL for an authenticated receipt asset. */
export const getSignedReceiptUrl = (
  publicId: string,
  resourceType: 'image' | 'raw',   // PDFs are 'image' per Cloudinary's classification
  ttlSeconds = 3600,
): string =>
  cloudinary.url(publicId, {
    type: 'authenticated',
    resource_type: resourceType,
    sign_url: true,
    secure: true,
    expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,  // Cloudinary honors expires_at on signed URLs
  });
```

**Why this replaces v1's AES-256-CBC URL encryption**: storing only the `public_id` means a DB leak yields nothing viewable — generating a URL requires the Cloudinary API secret (server-side only). There is no encryption key to rotate, no static-IV weakness, and no ciphertext to manage. Access control is enforced by Cloudinary itself.

**TTLs**: API responses → 1h (fresh per request) · emails → 24h (admin acts within a day) · customer rejection email → attach the file bytes instead of linking (see below).

---

## Email Templates

**All emails are added to the existing `src/services/email.service.ts` as exported functions with inline HTML** — matching the established pattern (`sendAdminOrderNotification`, `sendOrderReceiptEmail`). No separate template files.

Uses existing env: `ADMIN_EMAIL`, `FRONTEND_URL`, `EMAIL_FROM`.

### 1. `sendOrderPendingVerificationEmail(order, payment)`
**Trigger**: Order created with `BANK_TRANSFER` · **To**: customer
Content: order number, total, account used, receipt received ✓, "verification within 24 hours", what happens next, track link (auth: profile orders · guest: `/track-order`). Include `List-Unsubscribe` for transactional safety.

### 2. `sendAdminPaymentReceiptEmail(order, payment)`
**Trigger**: Order created with `BANK_TRANSFER` · **To**: `ADMIN_EMAIL`
Content: order number, customer, total, account, **signed receipt URL (24h TTL)** embedded as `<img>`, direct link to `/admin/payment-verification`.

### 3. `sendPaymentApprovedEmail(order, payment)`
**Trigger**: Admin approves · **To**: customer
Content: payment verified ✓, order confirmed, estimated delivery, tracking link.

### 4. `sendPaymentRejectedEmail(order, payment)`
**Trigger**: Admin rejects · **To**: customer (authenticated **or** guest email)
Content: rejection reason, next steps, re-upload link (auth: order page · guest: `/track-order` prefilled), support contact.
**Attachment**: download the receipt bytes at send time via `cloudinary.uploader.private_download_url` (or signed download URL) and attach the file — so the customer keeps their proof even though the asset may later be replaced.

### 5. `sendAbandonedCartEmail(draftOrder)`
**Trigger**: 6h after abandonment · **To**: user email or guest email
Content: cart summary (from the draft's `items` JSON with product names), **resume link** `/checkout?resume={token}`, 72h expiry note.
**Headers**: `List-Unsubscribe` + one-click `List-Unsubscribe-Post: No` — required so recipients can opt out.

**Email failures never block order/verification flows**: wrap sends in try/catch, log via `logger.error`, continue (existing email-service convention).

---

## Scheduled Jobs (`src/jobs/`)

Directory exists (empty). Add `node-cron@^3.0.3` to `package.json` dependencies.

### `src/jobs/abandoned-cart-email.job.ts` — ~~hourly (`0 * * * *`)~~ every 3 h (`0 */3 * * *`) since 2026-10-20, spec 049

```typescript
const cutoff = Date.now() - HOURS(ABANDONED_CART_EMAIL_DELAY_HOURS /* 6 */);
const drafts = await prisma.draftOrder.findMany({
  where: {
    abandonedCartEmailSent: false,
    createdAt: { lte: new Date(cutoff) },
    expiresAt: { gt: new Date() },
    // anti-spam: max one abandoned email per recipient email per 24h
    OR: [
      { lastAbandonedEmailAt: null },
      { lastAbandonedEmailAt: { lt: new Date(Date.now() - 24 * 3600 * 1000) } }
    ]
  }
});
```

> **Amended 2026-09-20/21 (spec 040 §5).** Two changes landed after this was written:
> 1. eligibility measures from **`updatedAt`** (the last save), not `createdAt` — a
>    customer who resumed an old cart must not be emailed on a stale clock;
> 2. `createOrUpdateDraft` **preserves `lastAbandonedEmailAt`** on re-save (only
>    `abandonedCartEmailSent` resets). Previously a re-save nulled the timestamp, so
>    the 24h window applied only across *different* draft rows and a customer who
>    returned, edited their cart and left again could be reminded a second time
>    inside 24h.

For each: skip if recipient (user email or guestEmail) received any abandoned email in the last 24h (cross-draft check), send, mark sent.

### `src/jobs/cleanup.job.ts` — daily 2 AM (`0 2 * * *`)

1. **Expired drafts**: `deleteMany({ expiresAt: { lt: new Date() } })`
2. **Orphan tmp receipts**: fetch all `Payment.receiptPublicId` values (claimed set) → Cloudinary Admin API search `resources/search` for `folder:payment-receipts/tmp AND created_at < now-24h` → destroy every asset **not** in the claimed set.

### `src/jobs/index.ts`

```typescript
import cron from 'node-cron';

export function initializeJobs() {
  cron.schedule('0 * * * *', abandonedCartEmailJob);   // jitter ±5s built in
  cron.schedule('0 2 * * *', cleanupJob);
  logger.info('Scheduled jobs initialized');
}
```

Call `initializeJobs()` from `src/app.ts` **after** DB/middleware init. Guard with a check that it runs only in the primary process (skip under dev hot-reload duplicates).

> Removed in v2: the receipt-upload-reminder job and `receiptUploadReminderSent` — receipts are mandatory before checkout, so a receipt-less `PENDING` order can only result from a rare upload race and is handled by the re-upload endpoint (status guard includes `PENDING`).

---

## Validation Rules

**Receipt file**: types JPEG/PNG/WebP/PDF · ≤5MB · magic-byte verified server-side · honeypot empty · Cloudinary `type: 'authenticated'`.

**Honeypot**: reuse the existing `_honeypot` field convention (`order.controller.ts`) across all three write paths (receipt pre-upload, order creation, re-upload).

**Draft orders**: identity required · items non-empty · products exist/stocked at save · snapshot totals advisory-only.

**Verification**: admin role · order in `PENDING` · rejection reason required on reject.

---

## Security Measures

1. **Receipt access**: Cloudinary authenticated assets + signed URLs with TTL; DB stores only `public_id`; no encryption keys to manage. Customers can never see others' receipts; admin URLs expire.
2. **Receipt tokens**: HMAC-SHA256 (reuses `JWT_SECRET`), timing-safe compare — a client cannot reference an arbitrary asset or tamper with a public ID.
3. **Draft resume tokens**: 32-byte CSPRNG, stored SHA-256-hashed, 72h DB expiry. A DB leak yields no usable links; tokens aren't JWTs so there's no payload to forge.
4. **Anti-spam (drafts/emails)**: 5 drafts/IP/hour · one active draft per identity · one abandoned email per recipient per 24h · `List-Unsubscribe` headers honored.
5. **Price integrity**: client totals advisory everywhere — final totals computed server-side at order creation (spec 016) and re-computed on draft resume. Promo/shipping re-validated, not carried over.
6. **File uploads**: server-side MIME + magic bytes · strict 5MB cap · unique filenames · isolated `payment-receipts/` folder · old asset destroyed on re-upload.
7. **Honeypot**: `_honeypot` on every public write path, silently rejected with logging (existing pattern).
8. **Rate limits** (existing `rateLimit.middleware.ts` style):

| Endpoint | Limit |
|---|---|
| `POST /api/payment/receipts` | 10/IP/hour |
| `POST /api/orders/draft` | 5/IP/hour |
| `POST /api/orders/:id/receipt` | 5/IP/hour |
| `GET /api/payment/bank-details` | standard API limiter |

   > **Implementation note (spec 040 §5, supersedes the 2026-09-18 deviation):** the
   > draft limiter is now **guest-only — 5/IP/hour** (unchanged from this table for
   > guests) with `skip: (req) => !!req.user`, so authenticated saves are never
   > counted; the route runs `optionalAuthenticate` **before** the limiter so that skip
   > can see `req.user`. Rationale: the spam vector is the anonymous
   > draft → recovery-email path, and counting customers against the cap is what broke
   > abandoned-checkout recovery with a 429 (spec 039 · TC-044/TC-045). Two related
   > corrections ship with it:
   > - the abandoned-cart job's 6h window now measures from **`updatedAt`** (last save)
   >   rather than `createdAt`, so a customer who resumes an old cart and leaves again
   >   is emailed on the correct clock;
   > - `createOrder` **deletes the identity's active draft inside its transaction**, so
   >   a customer who completes checkout is never emailed about a cart they already
   >   bought (previously the only removals were expiry and replacement).
   >
   > Net policy: **one email per draft, 6h after the last save, and never after a
   > completed order.**

9. **Admin audit**: `verifiedBy` + `verifiedAt` persisted; approve/reject/re-upload actions logged with admin ID and reason.

---

## Error Handling

- **Cloudinary upload fails** (pre-upload): 500 with retry guidance; nothing persisted.
- **Order commit succeeds but rename/emails fail**: order stands (status `PENDING`); failures logged with `orderId`; rename retried once; re-upload path covers the residue.
- **Email failures**: logged, never block order creation or verification (queue/retry is future work).
- **Cron failures**: wrapped in try/catch per record; job logs duration and counts; failures retried naturally next tick (idempotent by flags).

---

## Testing Strategy

**Unit**: receipt token sign/verify (incl. tamper cases) · magic-byte validator · draft token hashing · resume re-validation (price change, stock-out, promo expiry) · verification guards (409s, reason requirement).

**Integration**: guest + auth receipt pre-upload → order creation (valid/invalid/expired token) · re-upload after rejection (owner vs. non-owner vs. guest mismatch) · approve/reject transactions (order+payment consistency) · draft upsert/resume/410 · both cron jobs (idempotency, anti-spam window).

**E2E**: full COD vs. Bank Transfer checkout parity · guest bank-transfer checkout → track-order → re-upload after rejection · abandoned draft → email → resume with changed prices → completed order.

> Per project convention, create `specs/023-online-transfer-payment-TEST-CASES.md` after implementation.

---

## Performance Considerations

- Indexes: `draft_orders(expiresAt)`, `draft_orders(abandonedCartEmailSent, createdAt)`, plus payment-verification query path `orders(status, paymentMethod, createdAt)` — add a partial index if the pending queue grows large.
- Cache bank-details response (1h) — values are static.
- Cron queries are index-backed and bounded; abandoned job processes in pages of 100.
- Emails are fire-and-forget (non-blocking) on the request path.

---

## Monitoring & Logging

**Metrics**: receipt pre-upload success rate · order-with-receipt conversion · verification latency (order→admin action) · rejection rate · draft creation vs. resume vs. completion · email delivery.

**Logs (structured, tagged)**: `[PaymentVerification]` approve/reject with admin ID · `[ReceiptUpload]` success/failure + honeypot triggers · `[DraftOrder]` create/resume/expire · cron run counts.

**Alerts**: pending-verification backlog > 50 · email failure rate > 10% · cron job failure · Cloudinary error rate spike.

---

## Rollback Plan

1. Hide Bank Transfer in the frontend payment step (feature flag/env) — backend keeps serving existing `PENDING` orders.
2. Stop cron jobs via env guard.
3. Enum values `PAYMENT_REJECTED` / `PAYFAST_ONLINE` are additive — no rollback needed.
4. Receipts live in Cloudinary independent of DB; `Payment` rows retain `receiptPublicId` for manual verification.
5. Worst case: convert pending Bank Transfer orders to COD via a one-off admin script (status `PENDING` + method swap).

---

## Dependencies

```json
{
  "node-cron": "^3.0.3"     // NEW — only addition
}
```

`cloudinary ^2.10.0`, `multer ^2.2.0`, `jsonwebtoken ^9.0.3`, `express-rate-limit` — already present, no version changes.

---

## Timeline

| Phase | Days |
|---|---|
| Schema + migration + enum touchpoints | 1 |
| Receipt pre-upload + token service | 1.5 |
| Order creation extension + re-upload | 1.5 |
| Admin verification APIs | 1.5 |
| Draft order service + resume re-validation | 2 |
| Emails (5 templates) | 1 |
| Cron jobs | 1 |
| Tests + test-case file | 3 |

**Total**: ~12.5 days

---

## Production deployment — migration history gate (BLOCKING)

**Current state**: the migration-history drift (`prisma db push` changes never
captured as migrations) has been repaired on the **development database only**, by
baselining. **Production has NOT been repaired.**

**Gate — do not run until both are true:**

1. The spec 023 / 024 / 039 / 040 test cases have **passed** on the tested build.
2. The repair below has completed and been verified.

```bash
# 1. Mark the baseline applied — NO SQL runs; production already has this state.
npx prisma migrate resolve --applied 0_baseline

# 2. Delete the 7 stale _prisma_migrations rows (keep only '0_baseline'):
#    20260607215811_initial_schema
#    20260609210546_simplify_order_model
#    20260625235155_add_original_price_to_products
#    20260627080344_remove_weight_dimensions_add_instock
#    20260701013258_add_multi_category_support
#    20260701015338_add_product_badges
#    20260803182332_add_promo_codes_and_shipping_methods

# 3. Deploy — applies bank-transfer, email-types (+ 040 wishlist) migrations only:
npx prisma migrate deploy
```

Never run `migrate dev` / `migrate reset` against production. Verification queries and
the full rationale live in **spec 040 §12** (canonical), with the dev-side history in
`023-progress.md §CRITICAL: Migration history repair`.

This gate **blocks merging this branch to production**.

---

## Sign-off

- [x] Enum alignment (`BANK_TRANSFER` reuse, `PAYFAST_ONLINE` rename) — verified against codebase
- [x] Guest checkout parity designed (spec 014 patterns)
- [x] Receipt mandatory-before-checkout (reminder flow removed)
- [x] `PAYMENT_REJECTED` + rejection email + re-upload recovery loop
- [x] Security review items resolved (signed URLs, hashed tokens, rate limits, price re-validation)
- [ ] Technical Lead Review
- [ ] Database Migration Tested
- [ ] **Production migration-history repair completed** (see the gate above and spec 040 §12) — required before merging to production
- [ ] API Documentation Complete
