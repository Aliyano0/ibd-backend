# Spec 023 Implementation Progress — Bank Transfer Payment API

**Spec**: [023-online-transfer-payment-api.md](./023-online-transfer-payment-api.md) (v2)
**Branch**: `023-online-transfer-payment-api` (backend) · `039-online-transfer-payment.md` (frontend spec, branch `039-online-transfer-payment`)
**Started**: 2026-09-14
**Last updated**: 2026-09-18 (bank-transfer reason now stored *and* delivered — order payloads include the payment relation and the rejection email carries the admin's reason; draft-order limiter made usable; see the 2026-09-18 post-implementation fix below)

---

## Status: ✅ Backend complete · Pending: user review/commit, then frontend (spec 039)

---

## Completed

### ✅ Phase 0 — Spec & Branches
- [x] Backend spec 023 rewritten to v2 (production-ready) — enum alignment, two-phase receipt, PAYMENT_REJECTED flow, guest parity, Payment model reuse, security fixes
- [x] Frontend spec 039 rewritten to v2, aligned with backend contract
- [x] Branches created (same names as specs): backend `023-online-transfer-payment-api`, frontend `039-online-transfer-payment`

### ✅ Phase 1 — Database (COMPLETE, migration applied to dev DB)
- [x] `OrderStatus` enum: added `PAYMENT_REJECTED` (appended — safe, non-breaking)
- [x] `PaymentMethod` enum: renamed dormant `ONLINE` → `PAYFAST_ONLINE` (zero rows referenced it; used `ALTER TYPE ... RENAME VALUE` instead of Prisma's full type rebuild)
- [x] `Payment` model extended: added `accountUsed`, `receiptPublicId`, `verifiedAt`, `verifiedBy`, `rejectedReason`; dropped never-used `bankTransferProof`
- [x] `DraftOrder` model created: JSON snapshots, hashed resume tokens, recovery flags, expiry, indexes
- [x] `User` model: added `draftOrders DraftOrder[]` relation
- [x] **DB drift fixed via baselining** (see "Migration history repair" below — important for production deploy)
- [x] Migration applied to dev DB: `20260914020628_bank_transfer_payments_and_draft_orders`
- [x] `EmailType` enum: added `PAYMENT_PENDING_VERIFICATION`, `PAYMENT_APPROVED`, `PAYMENT_REJECTED`, `ABANDONED_CART` (migration `*_add_payment_email_types` applied; client regenerated)
- [x] `prisma generate` run; verified zero drift (`migrate diff` = "No difference detected")

### ✅ Phase 2 — Enum/Type Alignment (backend code touchpoints)
- [x] `src/utils/constants.ts` — `PAYMENT_METHOD.PAYFAST_ONLINE` (renamed from `ONLINE`), `ORDER_STATUS.PAYMENT_REJECTED` added
- [x] `src/types/common.types.ts` — `PaymentMethod` type: `'COD' | 'BANK_TRANSFER' | 'PAYFAST_ONLINE'`
- [x] `src/validators/order.validator.ts`:
  - `createOrderSchema`: added `paymentAccountSelected` (enum bank/easypaisa/jazzcash/nayapay) + `receiptToken`, with `superRefine` requiring both when `paymentMethod = BANK_TRANSFER`
  - `updateOrderStatusSchema` + `orderQuerySchema`: added `PAYMENT_REJECTED` status
- [x] `src/validators/payment.validator.ts` created: `reUploadReceiptSchema` (receiptToken + guestEmail + honeypot), `verifyPaymentSchema` (approved + required rejectionReason when false), `pendingVerificationQuerySchema`, `verificationHistoryQuerySchema`, `createDraftOrderSchema` (with honeypot + guest email in body), `PAYMENT_ACCOUNTS` const
- [x] Typecheck clean (`tsc --noEmit` exit 0)

### ✅ Phase 3 — Receipt services & middleware
- [x] `src/services/receipt-token.service.ts` — HMAC-SHA256 sign/verify reusing `JWT_SECRET`, timing-safe compare, `hashToken` (SHA-256), `generateResumeToken` (32-byte CSPRNG)
- [x] `src/services/receipt-url.service.ts` — `getSignedReceiptUrl` (type: 'authenticated', TTL, expires_at), `getSignedReceiptDownloadUrl` (attachment), `getResourceType`
- [x] `src/middleware/upload.middleware.ts` — added `uploadReceipt` (memory storage, 5MB, images+PDF filter, single file); existing exports untouched; multer stays `^2.2.0`; `handleUploadError` reports 5MB limit for receipts
- [x] `src/utils/file-signature.ts` — magic-byte validation (JPEG/PNG/WebP RIFF+WEBP/PDF %PDF)
- [x] `src/middleware/rateLimiter.ts` — `receiptUploadLimiter` (10/IP/hr), `receiptReUploadLimiter` (5/IP/hr), `draftOrderLimiter` (5/IP/hr)
- [x] Typecheck clean

### ✅ Phase 4 — Order service changes (core)
- [x] `orderService.createOrder`: BANK_TRANSFER branch — verifies receipt token + confirms Cloudinary asset exists (`cloudinary.api.resource`, type authenticated) before transaction; creates `Payment` row inside existing `$transaction` (accountUsed, receiptPublicId, amount=calculatedTotal)
- [x] Post-commit best-effort: renames receipt `payment-receipts/{orderId}/receipt` (retry once; on failure stays in tmp/ — cleanup cross-checks Payment), updates `Payment.receiptPublicId`, sends `sendOrderPendingVerificationEmail` + `sendAdminPaymentReceiptEmail`
- [x] Guests fully supported (customer email/name resolution already handles guest)
- [x] Typecheck clean

### ✅ Phase 6 — Emails (done ahead of controller since order.service imports them)
- [x] `email.service.ts` appended: `sendOrderPendingVerificationEmail`, `sendAdminPaymentReceiptEmail` (signed URL 24h TTL, PDF→download link / image→inline img), `sendPaymentApprovedEmail`, `sendPaymentRejectedEmail` (reason + re-upload link, guest→track-order), `sendAbandonedCartEmail` (items table + resume link + unsubscribe footer)
- [x] All use existing `sendEmail` core (Nodemailer/Brevo routing + EmailLog persistence) with new EmailType values
- [x] Typecheck clean

---

## ⚠️ CRITICAL: Migration history repair (needed on production deploy)

**Problem**: Production DB had `prisma db push` changes (googleId, variants, promo/shipping, badges) that were never captured in migration files. Dev DB is an import of prod, so both were drifted. `migrate dev` demanded a destructive reset.

**Fix applied (dev)**: Baselined —
1. Deleted 7 stale migration dirs; created `prisma/migrations/0_baseline/migration.sql` (full current schema state, 24 tables)
2. `npx prisma migrate resolve --applied 0_baseline` (marks applied without running SQL)
3. Deleted the 7 stale rows from `_prisma_migrations` table (kept only `0_baseline`)
4. Created + applied the real bank-transfer migration on top
5. EmailType values migration applied the same way (append-only, safe on prod directly)

**On production deploy, BEFORE `migrate deploy`**:
```bash
# 1. Mark baseline as applied (no SQL runs — prod DB already has this state):
npx prisma migrate resolve --applied 0_baseline
# 2. Delete the 7 stale _prisma_migrations rows (migration_name != '0_baseline'):
#    20260607215811_initial_schema, 20260609210546_simplify_order_model,
#    20260625235155_add_original_price_to_products, 20260627080344_remove_weight_dimensions_add_instock,
#    20260701013258_add_multi_category_support, 20260701015338_add_product_badges,
#    20260803182332_add_promo_codes_and_shipping_methods
# 3. Then deploy (applies bank-transfer + email-types migrations only):
npx prisma migrate deploy
```
Also: `add_product_indexes.sql` (manual script) was removed from migrations dir — its indexes are included in the baseline.

---

## Next Up (in order)

### Phase 5 — Payment controller & routes ✅ DONE
- [x] `src/services/payment.service.ts`: `getPendingVerifications` (filters/sort/pagination, signed URLs 1h TTL regenerated per request), `verifyPayment` (approve: CONFIRMED+PAID+email; reject: PAYMENT_REJECTED+FAILED+reason+email; single transaction; 409 if not PENDING; audit log with admin ID), `getVerificationHistory` (approved/rejected/date filters, verifiedBy), `notifyAdminOfReUpload`
- [x] `src/controllers/payment.controller.ts`: `getBankDetails` (public, env-driven; warns if unconfigured), `preUploadReceipt` (honeypot → magic bytes → upload_stream to tmp/ → signed receiptToken + 24h expiry), `reUploadReceipt` (ownership JWT/guestEmail; guards method+status PAYMENT_REJECTED/PENDING; asset swap in transaction; rename into order folder; destroy old asset; notify admin), `getReceiptThumbnail` (ownership-checked, 5-min TTL signed URL), + 3 admin controllers
- [x] `src/routes/payment.routes.ts`: all endpoints with rate limiters + CSRF + optional auth + requireAdmin for admin routes; mounted in app.ts (`apiPrefix`)
- [x] Typecheck clean

### Phase 7 — Draft orders & jobs ✅ DONE
- [x] `src/services/draft-order.service.ts`: `createOrUpdateDraft` (transactional upsert — one active draft per identity; raw token shown once, SHA-256 hash stored; 72h expiry; abandonment flags reset on update), `resumeDraft` (token-hash lookup → expiry 410 → **full server-side re-validation**: product/variant existence+activity+stock, prices, promo re-check, shipping method re-check with conditional pricing — returns `revalidated` snapshot + `changes` report), `markAbandonedEmailSent`
- [x] `src/controllers/draft-order.controller.ts` + routes: POST /orders/draft (draftOrderLimiter + CSRF + optionalAuth + honeypot), GET /orders/draft/:token (410 with `{expired: true}` payload)
- [x] `src/jobs/abandoned-cart-email.job.ts` — hourly, 6h delay, per-draft + cross-draft anti-spam (1/recipient/24h), re-issues fresh resume token per email (hash rotation), bounded batch 100
- [x] `src/jobs/cleanup.job.ts` — daily 2AM: expired drafts deleteMany + Cloudinary search for tmp receipts >24h, cross-checked against Payment.receiptPublicId (claimed assets never destroyed)
- [x] `src/jobs/index.ts` — `initializeJobs()` with idempotent guard + `JOBS_ENABLED=false` kill switch; wired in `src/app.ts` (verified at boot: "Scheduled jobs initialized")
- [x] `node-cron@3.0.3` + `@types/node-cron` installed

### Phase 8 — Testing & docs ✅ DONE
- [x] Build clean (`tsc` + `tsc-alias`); boot verified (DB connect → jobs init → listen 5000 → health 200)
- [x] **E2E smoke test executed** (full lifecycle, see TEST-CASES file): guest receipt upload (valid PNG accepted; forged MIME rejected via magic bytes; honeypot rejected) → guest BANK_TRANSFER order (PENDING + Payment row + receipt renamed to `payment-receipts/{orderId}/receipt`) → admin reject with reason (PAYMENT_REJECTED/FAILED) → guest re-upload wrong email 403 / correct email → PENDING + admin notified → admin approve (CONFIRMED/PAID + verifiedAt/By) → double-verify 409 → verification history OK → draft save/resume (revalidated totals + changes report; garbage token 404)
- [x] Fixed during testing: admin query params now zod-parsed in controllers (was raw-cast — `?limit=5` gave 400); guest `fullName` now derived from shipping address JSON (was showing email)
- [x] `specs/023-online-transfer-payment-TEST-CASES.md` created (60+ cases incl. security checklist + not-yet-covered list)
- [x] `DOCUMENTATION.md` updated (feature #17 + version 1.1.0)
- [x] `.gitignore` fixed — removed stale `prisma/migrations/*_migration.sql` ignore that would exclude the new migration files from git

## Files changed (backend branch `023-online-transfer-payment-api`)

**New**: `src/controllers/payment.controller.ts`, `src/controllers/draft-order.controller.ts`, `src/services/payment.service.ts`, `src/services/receipt-token.service.ts`, `src/services/receipt-url.service.ts`, `src/services/draft-order.service.ts`, `src/routes/payment.routes.ts`, `src/utils/file-signature.ts`, `src/jobs/index.ts`, `src/jobs/abandoned-cart-email.job.ts`, `src/jobs/cleanup.job.ts`, `src/validators/payment.validator.ts`, `prisma/migrations/0_baseline/`, `prisma/migrations/20260914020628_bank_transfer_payments_and_draft_orders/`, `prisma/migrations/20260914115723_add_payment_email_types/`, `specs/023-online-transfer-payment-TEST-CASES.md`

**Modified**: `prisma/schema.prisma` (enums, Payment, DraftOrder, EmailType), `src/app.ts` (payment routes + jobs), `src/services/order.service.ts` (BANK_TRANSFER branch), `src/services/email.service.ts` (5 email functions), `src/middleware/upload.middleware.ts` (uploadReceipt), `src/middleware/rateLimiter.ts` (3 limiters), `src/validators/order.validator.ts`, `src/utils/constants.ts`, `src/types/common.types.ts`, `DOCUMENTATION.md`, `.gitignore`, `package.json` (+node-cron)

## Remaining (not code)
- [ ] E2E re-test of the new email workflow (placement → NO standard confirmation; approve → full confirmation + admin notification) — **blocked mid-test: permission classifier outage, curl unavailable; retest when Bash works**
- [ ] **User review + commit** on `023-online-transfer-payment-api` (no commit made — per instructions)
- [ ] Frontend implementation (spec 039, branch `039-online-transfer-payment`)
- [ ] Staging email-delivery verification (EMAIL creds may be unset in dev — emails logged only)
- [ ] Multi-day cron observation (2AM cleanup run)

## Post-implementation fix (2026-09-15): email workflow correction

User flagged: bank-transfer orders were sending the standard "Order Confirmation / Admin Order Notification" emails at placement (same as COD) — wrong for pending-verification orders.

**New workflow (user-confirmed)**:
- **BANK_TRANSFER placement**: customer → "Pending Verification" email **now includes full cart details table**; admin → "Payment Receipt + verify link" email. **Standard confirmation emails SUPPRESSED** (skipped via `if (data.paymentMethod !== 'BANK_TRANSFER')` around the COD confirmation block in order.service).
- **Admin APPROVES**: customer → **full order-confirmed email** (items, subtotal/shipping/total, delivery address — replaced the short "Payment Verified" template; subject `Order Confirmed — #N (Payment Verified)`); admin → **standard order notification** (same full-details email COD orders get at checkout, built in payment.service verifyPayment).
- **Admin REJECTS**: customer → rejection email (unchanged); admin → nothing new.
- **COD / PAYFAST_ONLINE**: unchanged — full confirmation at checkout.

**Responsive templates** (user requirement "add responsiveness in all the html templates"): all 5 bank-transfer emails rebuilt on a responsive base (600px max-width table layout, `role="presentation"`, centered card with border-radius, `max-width: 100%` images, full-width-safe buttons) + shared helpers `itemsTableHtml` / `buttonHtml` / `footerHtml` in email.service.ts.

**Files changed**: `src/services/order.service.ts` (suppress COD confirmation for BANK_TRANSFER; map Prisma items → email items), `src/services/payment.service.ts` (approve branch re-fetches full order; sends full customer confirmation + admin order notification), `src/services/email.service.ts` (BankTransferEmailOrder.items added, responsive helpers, all 5 templates rebuilt, approved email = full confirmation).

Typecheck + build clean. E2E re-test pending (see Remaining).

Already set in `.env` (canonical, user-managed): `BANK_ACCOUNT_NAME`, `BANK_ACCOUNT_NUMBER`, `BANK_NAME`, `BANK_BRANCH`, `ADMIN_EMAIL`, `CLOUDINARY_*`.

**All set in `.env` as of 2026-09-14**: `EASYPAISA_NUMBER`, `JAZZCASH_NUMBER`, `NAYAPAY_NUMBER` (placeholder values — **replace with real wallet numbers before staging**), `CLOUDINARY_RECEIPTS_FOLDER=payment-receipts`, `DRAFT_ORDER_EXPIRY_HOURS=72`, `ABANDONED_CART_EMAIL_DELAY_HOURS=6`. Optional: `JOBS_ENABLED=false` to disable cron jobs.

DB: `.env` `DATABASE_URL`/`DIRECT_URL` point to the **development** Neon DB (`ep-autumn-smoke-...ap-southeast-1`) — user switched from production. Prod deploy needs the migration-history repair steps above.

## Post-implementation fix (2026-09-18): test-run follow-ups (reason in email + order payloads, draft limiter)

Three spec-039 test failures traced back to backend behaviour.

**1. The rejection reason never reached the customer's email (TC-038/TC-039)**
`verifyPayment` passed `order.payment` to `sendPaymentRejectedEmail` — the Payment row
loaded *before* the `$transaction` — so `rejectedReason` was always the pre-update
value (null on a first rejection, or after a re-upload reset it) and the template
always rendered its generic fallback ("The receipt could not be verified."). It now
passes the row returned by the transaction, so the email carries the reason the admin
actually selected.

**2. Order payloads carried no payment relation, so the reason was invisible**
`getUserOrders`, `getAllOrders` and `getOrderById` never `include`d `payment`, so
`order.payment` was always `undefined` in both the customer's orders page and the admin
orders table — the rejection reason, the account used and `paidAt` could not render
anywhere. Added a scoped `ORDER_PAYMENT_SELECT` (`id`, `accountUsed`, `paymentStatus`,
`rejectedReason`, `verifiedAt`, `paidAt`). `receiptPublicId` is deliberately excluded —
receipts are only ever served through the signed thumbnail endpoint.

**3. Draft saves were being rate-limited out of existence (TC-044/TC-045)**
`draftOrderLimiter` was 5/hour per IP, counted *successful* requests, and had no
authenticated-user exemption while being mounted **before** `optionalAuthenticate` (so
a `req.user`-based skip could not work — the same ordering flaw spec 024 Phase 0B flags
for `guestOrderCreationLimiter`). Now 30/hour with `skip: (req) => !!req.user`, and the
route order is `optionalCsrfProtection → optionalAuthenticate → draftOrderLimiter`.

**Files changed**: `src/services/payment.service.ts`, `src/services/order.service.ts`,
`src/middleware/rateLimiter.ts`, `src/routes/payment.routes.ts`.

Typecheck + build clean (`tsc && tsc-alias`; `dist` rebuilt). No schema or migration
change.

## Post-implementation fix (2026-09-19): cleanup job never ran + Cloudinary API secret leaked into the logs

Two defects found in a 2 AM `[CleanupJob] Tmp receipt cleanup failed` log line.

**1. `with_field('public_id')` made the Cloudinary search fail on every run (HTTP 400)**
`public_id` is always returned by the search API and is **not** a valid `with_field`
option (valid: `context`, `tags`, `image_metadata`, `image_analysis`, `metadata`,
`quality_analysis`, `accessibility_analysis`). Every run was rejected, so **orphaned
tmp receipts were never deleted** and the 24h retention was never enforced. The call
now omits `with_field` entirely.

**2. The Cloudinary API secret was written to the log files**
`logger.error('...', { error })` passed the whole SDK error object, whose
`request_options.headers.auth` holds `"<api_key>:<api_secret>"`. The JSON file
transports serialised it verbatim — grep-confirmed in `error.log`, `combined.log`,
`warn.log` and `http.log`. `logs/` is gitignored and no log file is tracked in git, so
repository history is unaffected.

Fixes:
- `utils/logger.ts` — secret redaction on **two layers**: a `redactSecrets()` winston
  format *plus* call-boundary wrapping of every level method. The format alone proved
  insufficient: winston renders the payload into `info[Symbol.for('message')]` during
  one pass, and whichever transport serialises it writes that string verbatim,
  bypassing later passes. Redacts sensitive keys (`auth`, `secret`, `password`,
  `token`, `cookie`, `api_key`, `signature`, `DATABASE_URL`…) and credential-shaped
  strings (`key:secret`, Bearer, JWT, connection URLs), while preserving `name`,
  `message`, `stack`, `http_code` for diagnosis.
- `utils/describe-error.ts` (new) — `describeError()` logs only name, message,
  httpCode, code and the provider's own message. Used by the cleanup job, the
  abandoned-cart job and both receipt-controller error paths.

**Verified** with a runtime test against the compiled logger: secret/key occurrences in
`combined.log` = 0, `[REDACTED]` markers present, diagnostics (`message`,
`http_code: 400`, `stack`, `hostname`) preserved, console output redacted too. The test
harness was deleted after the run.

> **RESOLVED — the key was rotated on 2026-09-19.** The Cloudinary API key/secret
> were regenerated, so the value in those log files is inert. Re-rotation isn't
> needed; the log copies can be left as-is or scrubbed harmlessly.
>
> Exposure was `logs/*.log` on the development machine plus any output that snippet
> was pasted into. `.env` is untracked and gitignored, so the repository was never
> affected.
>
> Why it warranted rotating rather than dismissing as "a dev log":
> - The value was an API **key:secret pair**, not a scoped token. There is no
>   "development" scope on a Cloudinary key — a key acts on the whole account.
> - The API secret is specifically the **receipt-signing key**
>   (`receipt-url.service.ts` signs every `type: 'authenticated'` receipt URL with
>   it). Anyone holding it could enumerate assets via the search API and mint their
>   own signed receipt URLs — i.e. read customer payment proofs, which carry names,
>   amounts and bank details. It also permits deletion.
> - The leaked log line included the search expression
>   `folder:payment-receipts/tmp/ AND created_at<…`, disclosing the asset layout.
> - The repository defines a single credential set (`CLOUDINARY_CLOUD_NAME`,
>   `_API_KEY`, `_API_SECRET`, `_URL`) with no dev/prod split, so it was likely also
>   the production key.
>
> Note: signed receipt URLs issued before the rotation are now rejected by Cloudinary
> as invalid signatures. Their TTL is 1h, so the practical impact is negligible — but
> an old receipt link in an email will fail, which is the rotation working, not a bug.

## Spec 040 P0 + P1 implemented (2026-09-19): /users activated, draft recovery + wishlist, draft policy corrected

Backend half of spec 040. See `specs/040-account-area-api.md`.

**P0 — route activation + new endpoints**
- `src/app.ts`: `app.use(\`${apiPrefix}/users\`, userRoutes)` — **the fix for the whole
  dead-feature problem.** `/users/*` was previously mounted only by
  `src/routes/index.ts`, an aggregator `app.ts` never imported, so every
  profile/address call 404'd. Profile + address-book CRUD went live with **zero**
  service/controller/validator changes.
- Deleted the generator scaffolding: `routes/index.ts`, `routes/example.routes.ts`,
  `controllers/example.controller.ts`, `services/example.service.ts`,
  `validators/example.validator.ts`, and the three pure-TODO barrels
  (`controllers/index.ts`, `services/index.ts`, `validators/index.ts`). All verified
  unreferenced before removal.
- Draft recovery: `GET /users/me/draft` (**204** when none; **side-effect-free — never
  rotates the token**, so opening the account area cannot invalidate an emailed resume
  link), `POST /users/me/draft/resume` (mints + returns a fresh token, rotating the
  stored hash), `DELETE /users/me/draft`.
- Wishlist: new `WishlistItem` model (`@@unique([userId, productId])`, cascade FKs) +
  migration `20260919005215_add_wishlist_items`; `GET/POST/DELETE /users/me/wishlist`
  and `POST /users/me/wishlist/merge` (one-time guest local → account merge on login,
  idempotent, skips unknown/inactive products). Adds are idempotent by design — a
  wishlist toggle is a natural double-tap.

**P1 — draft policy corrections (amends spec 023 §5 + §Security)**
- `draftOrderLimiter` is now **guest-only, 5/IP/hour** with `skip: (req) => !!req.user`;
  the route runs `optionalAuthenticate` **before** the limiter so the skip can see
  `req.user`. Guests still need drafts for the recovery email, so the cap bounds
  guest abuse while never counting signed-in customers.
- Abandoned-cart job now measures its 6h window from **`updatedAt`** (last save)
  instead of `createdAt`.
- `createOrder` **deletes the identity's active draft inside its transaction**.
  Previously the only removals were expiry and replacement, so a customer who
  *completed* checkout still received "you left items behind" 6h later.

  Net: **one email per draft, 6h after the last save, and never after a completed
  order.**

**Verification (WSL)**
- `npx tsc --noEmit` → exit 0 · `npm run build` → exit 0
- `prisma migrate deploy` applied `add_wishlist_items`; `migrate status` → "Database
  schema is up to date!" (5 migrations)
- **Runtime routing smoke test** (server booted against the dev DB, jobs disabled):
  ```
  GET    /api/v1/users/profile                 -> 401   (was 404 before the mount)
  GET    /api/v1/users/me/draft                -> 401
  GET    /api/v1/users/me/wishlist             -> 401
  DELETE /api/v1/users/me/draft                -> 401
  GET    /api/v1/users/this-route-does-not-exist -> 404   (router mounted, unknown path)
  ```
  A 401 instead of 404 is the proof the feature is finally reachable; the 404 case
  confirms the router is mounted rather than swallowing everything.
- Bonus confirmation: real boot logs now show `"urlPrefix": "[REDACTED]"` — the
  call-boundary redaction from the 2026-09-19 security fix working in production code.

**Not done (spec 040 P2, optional)**: `POST /orders/draft/send-link` for the guest
"email me my saved checkout" form.

## Notes / decisions so far

- Backend CLAUDE.md's "no payment integration" rule = PayFast gateway (spec 021, still deferred). Bank transfer + manual admin verification has no gateway; user explicitly requested it.
- Multer stays `^2.2.0` (user instruction — no downgrade). node-cron is the only new dependency.
- Receipts: mandatory before checkout (no reminder cron/email/field — v2 spec decision).
- `.env` bank vars use the user's names (`BANK_*`), not the v1 spec's `IBD_*`.
- Tax: not charged (Order.taxAmount = 0); DraftOrder has no tax field — matches Order.
