# 046 — Short customer-facing order numbers (`IBD-QK418`)

**Status**: ✅ **Implemented 2026-10-11 on branch `045-homepage-support-apis`** (uncommitted) — migrated on the **dev DB only**; production `prisma migrate deploy` is a separate approved step.
**Docs:** [API reference](./046-short-order-numbers-API.md) · [test cases](./046-short-order-numbers-TEST-CASES.md)
**Related:** frontend `ibd-frontend/specs/045-ux-fixes-batch-1.md` §6 (Phase 4 — the owner's decisions) · PRD FR-ORDER-025…027
**Scope:** backend (Prisma, order service, emails, rate limiting); the frontend shows the new number everywhere a person reads it.

## 1. Why
Customers and the owner saw order numbers like `cmuoxklji0002p6zpqjka76ee` (25 characters) — unreadable on the phone or over WhatsApp. The owner asked for the shape `IBD-AB000`.

## 2. Decisions (owner, 2026-10-11)
- Format **`IBD-` + 2 letters + 3 digits**, **random but unique** (not a counter — a counter would reveal how many orders the shop gets).
- Letters **I and O are never used**, upper-case only → 24 × 24 × 1,000 = **576,000** codes.

## 3. Design
- **New column** `orders.display_number TEXT NOT NULL UNIQUE`. The existing `order_number` (cuid) is untouched: it stays the unguessable reference for payment proof (XPay) and old links, so no security property is lost.
- **Generation** (`src/utils/order-number.ts`): `crypto.randomInt` (not `Math.random`); `generateUniqueDisplayNumber(tx)` draws, checks the code is unused and draws again if not (max 10). It runs **inside the order transaction before the insert**: a unique-violation inside a Postgres transaction would abort it, so the check-then-insert is used, and the unique index remains the real guarantee (a simultaneous double-draw of the same code would fail the insert, not duplicate). If more than 5 draws are ever needed a `warn` is logged — the sign the code space is filling and the format should be lengthened.
- **Backfill**: the migration gives every existing order a random unique code (retry loop in a `DO` block), then makes the column `NOT NULL` + unique. Verified on the dev DB: 59 orders → 59 distinct, valid codes.
- **Display**: `humanOrderNumber(order)` = `displayNumber || orderNumber`. All order emails (customer receipt, admin new-order, bank-transfer pending/verified/rejected, delivered, XPay failed/cancelled, amount-mismatch ops alert) show it; email tracking links prefill it (`/track-order?orderNumber=IBD-QK418`). The XPay metadata reference sent to the gateway stays the long `orderNumber`. Order lists, payment-verification and promo-code responses carry `displayNumber`.
- **Guest tracking** (`POST /orders/track`): accepts the short number in any form (`normalizeDisplayNumber`: trim, strip `#`, spaces/dashes, upper-case, optional `IBD` prefix) **or** the old long reference; **the email must always match** (now case-insensitive, guest or account email). Misses give one generic 404.

## 4. Security
| Risk | Mitigation |
|---|---|
| Short number is guessable (576,000 codes) | The email must also match — a guess needs both. Per-IP limit 5 / 15 min; **new per-email limit**: 10 *failed* lookups / hour (`guestOrderTrackingEmailLimiter`), so rotating IPs cannot keep guessing against one address; successful lookups don't count. |
| Enumeration ("does this order exist?") | Identical `404` + message for wrong number, wrong email, unknown order. |
| Payment endpoints (XPay intent/status) | Unchanged — they keep the long `orderNumber` as proof; customers never type it. |
| Injection via the typed number | The input is normalised against a strict pattern; anything else is only ever compared as an exact string in a parameterised query. |
| Predictable numbers leaking volume | Random, not sequential. |

## 5. Changes
- `prisma/schema.prisma` + migration `20261011130000_order_display_number`.
- `src/utils/order-number.ts` (new); `order.service.ts` (create + track); `email.service.ts` (all order emails, links); `order-email.service.ts`, `payment.service.ts`, `xpay-notifications.service.ts`, `xpay.service.ts` (status view), `promoCode.service.ts`, `admin.service.ts` (pass `displayNumber`); `rateLimiter.ts` + `order.routes.ts` (per-email limiter).
- Tests: `tests/unit/order-number.test.ts` (19), `order-tracking.test.ts` (8), `order-tracking-limiter.test.ts` (2), `order-email-number.test.ts` (3); the five XPay integration suites now create fixtures with a `displayNumber`.

## 6. Rollout
1. Deploy the backend and run `prisma migrate deploy` **together** (the column is `NOT NULL`: new code writes it, old code would fail to insert an order once the migration has run — so no gap between the two).
2. Deploy the frontend (it reads `displayNumber` when present and falls back to `orderNumber`, so order of the two does not matter).
3. Nothing to do for old orders: they were backfilled; their old emails still link with the long reference, which keeps working.
