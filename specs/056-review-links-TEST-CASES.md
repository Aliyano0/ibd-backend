# 056 — Test case checkouts (review links and approval)

Implemented 2026-12-02 on `feat/review-links`.

Automated files:
- `tests/unit/review-moderation.test.ts` (4 cases — validators, no public approval filter, status rules)
- `tests/integration/review-moderation.db.test.ts` (4 cases — PENDING, public suppression, approval/edit, guest queue)
- `tests/integration/review-invites.db.test.ts` (4 cases — switch, scheduling, daily send, cap/cancel)
- `tests/integration/review-invite-api.db.test.ts` (4 cases — lookup, submit, generic errors, account attach)
- `tests/unit/route-access.test.ts`, `tests/unit/dashboard-overview.test.ts`, `tests/unit/store-settings.test.ts`, `tests/unit/order-tracking.test.ts`, `tests/unit/courier-shipped-email.test.ts` updated.

**Suite status:** local `ibd-local-db` at 127.0.0.1:5433 (`ibd_test`), both migrations applied with `prisma migrate deploy`. **Full suite 92 suites / 1575 tests passed.** `prisma validate`, `format:check`, `typecheck`, `build`, `lint:ci` (286 warnings, limit 288) pass. No remote database or live email used.

## Phase 1 — data, moderation, public reads

| # | Case | Expect | Status |
|---|---|---|---|
| TC-1 | Approved old rows after migration | `status=APPROVED`, others PENDING, `isApproved` in sync | automated (migration + DB suite) |
| TC-2 | New signed-in review | PENDING, verified, display name, no user object | automated |
| TC-3 | Signed-in without delivered purchase | refused | implemented (service rule) |
| TC-4 | Public `isApproved=false` query | still no pending reviews; `ratings` all zero | automated |
| TC-5 | Approve → public read | appears with real star count for rating 5 | automated |
| TC-6 | Edit an approved review | back to PENDING, hidden again | automated |
| TC-7 | Guest invite review | userId null, guestName display, in admin queue | automated |
| TC-8 | Reject | in Rejected queue, never public | automated |
| TC-9 | Admin-only routes, roles | USER/MODERATOR blocked, ADMIN allowed | automated (`route-access`) |
| TC-10 | Dashboard attention | `reviewsPending` counted | automated |

## Phase 2 — switch, scheduling, email

| # | Case | Expect | Status |
|---|---|---|---|
| TC-11 | Switch off on first delivery | no invite at all | automated |
| TC-12 | Switch on, 3-day wait | invite created once, `scheduledFor = deliveredAt + 3d`, no token stored | automated |
| TC-13 | No customer email | no invite | automated |
| TC-14 | Repeated status save | still one invite | automated |
| TC-15 | Due invite job | sent once, SHA-256 hash, 7-day expiry, `EmailLog` row | automated |
| TC-16 | Second job run | no re-send | automated |
| TC-17 | Job while switch off | no send | automated |
| TC-18 | Refunded order | invite cancelled, not sent | automated |
| TC-19 | Daily cap 0 | no send | automated |
| TC-20 | Catch-up / retry / 14-day stop | missed days sent next run, ≤3 attempts, none after 14d | implemented (query predicates) |

## Phase 3 — guest API

| # | Case | Expect | Status |
|---|---|---|---|
| TC-21 | Lookup | first name, expiry, active products only, no order details | automated |
| TC-22 | Submit | one PENDING verified review per product | automated |
| TC-23 | Duplicate submit | refused | automated |
| TC-24 | Hidden product | refused | automated |
| TC-25 | Wrong / expired / cancelled token | identical generic `404` | automated |
| TC-26 | Signed-in order invite | review attached to user | automated |
| TC-27 | HTML in text | `422` | automated (validator) |
| TC-28 | 10 / 15 min per IP, CSRF | limiter + guest CSRF on both routes | automated (`route-access` + middleware) |
| TC-29 | All products reviewed | lookup still works, submit refused | implemented (submit checks reviewed rows) |

## Still to verify after rollout
- Browser checks on the storefront (frontend spec 053).
- Real Brevo delivery and the daily cap against the live account; admin approval of a real invite review.
