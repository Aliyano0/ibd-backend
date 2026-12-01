# 056 — Review links and review moderation API

Part of spec 056. Storefront partner: `ibd-frontend/specs/053-review-links.md`. Implemented 2026-12-02 on `feat/review-links`.

## Data
`Review` gains `status` (`PENDING` | `APPROVED` | `REJECTED`, default `PENDING`), `guestName`, `orderId`, `inviteId`, `moderatedAt`, `moderatedBy`; `userId` is now nullable. `isApproved` defaults false and always mirrors `status === "APPROVED"`. Unique on (`inviteId`, `productId`). Old approved reviews were backfilled to APPROVED; everything else to PENDING.

`ReviewInvite` has one row per delivered order (`orderId` unique), `email`, `scheduledFor`, `sentAt?`, `expiresAt?`, `tokenHash?` (unique), `cancelledAt?`, `attempts`. Only the SHA-256 hash of the 32-byte base64url token is stored.

Rollback note: **hide guest reviews before rolling back** past the first guest review — old code assumes `review.user` exists.

## Feature switch
`reviewInvites` in `config/features.ts`, **off by default**, wait in days setting (1–30, default 3). While off, nothing is scheduled or sent, and the daily job no-ops. Orders delivered while off never get an invite. Admin → Features controls it.

## `PUT /admin/orders/:orderId/status` (change)
On the **first** move to `DELIVERED`, if the switch is on and the order has a customer email, an invite is created with `scheduledFor = deliveredAt + waitDays`. No email = no invite. Repeat saves never create a second one.

Daily job at **10:00 Asia/Karachi**: due, unsent, uncancelled invites (max 14 days old, fewer than 3 attempts) are sent in batches of 50; rows are claimed atomically before sending; a failed send resets `sentAt` for a later retry; an order no longer DELIVERED or with `paymentStatus=REFUNDED` is cancelled. Review emails are capped at **20/day** by `EmailLog` (`REVIEW_INVITE`), env override `REVIEW_INVITE_DAILY_CAP`. `expiresAt = sentAt + 7 days`; no reminder is sent.

## Public invite API
Both routes: **public with CSRF** for signed-out writes, `reviewInviteLimiter` (10 / 15 min per IP), token only in the validated JSON body.

### `POST /review-invites/lookup`
Body `{ "token": "…" }`. Answer: `{ firstName, suggestedDisplayName, expiresAt, products: [{ id, name, image, option, reviewed }] }`. Hidden or deleted products are left out. No email, address, prices, order number or token in the answer.

### `POST /review-invites/reviews`
Body `{ token, productId, rating (1–5), title?, comment?, displayName (2–40) }`. Creates a **PENDING**, verified review (`isVerifiedPurchase=true`), one per invited product. Titles/comments/display names containing `<` or `>` are refused with `422`. An order belonging to an account attaches the review to that user and refuses a second review of the same product. Submitting when every product is reviewed is refused; lookup still shows the reviewed states.

Wrong, expired and cancelled tokens all answer `404 "This review link is no longer valid"` — one generic error, no enumeration.

## Moderation (admin only)
- `GET /admin/reviews?status=PENDING|APPROVED|REJECTED&productId=&page=&limit=` — moderation queue.
- `PUT /admin/reviews/:id/status` with `{ "status": "APPROVED" | "REJECTED" }` — sets `moderatedAt`/`moderatedBy`.
- `PUT /admin/reviews/:id/approve` (legacy) still works; `isApproved:false` maps to `PENDING`, not REJECTED.
- Editing an approved/rejected review resets it to PENDING. Every status change, edit and delete recalculates the product rating/count from APPROVED reviews and clears the product/public caches.
- Moderators are deliberately excluded (PRD FR-ADMIN-020). The dashboard `attention` count gains `reviewsPending`.

## Public reads (change)
`GET /products/:id/reviews` now ignores any `isApproved` query value and returns APPROVED reviews only, each with `displayName` (guest name or user's full name) instead of a user id/full-name object. Adds `ratings: [{ rating: 1…5, count }]` and the existing pagination. `sortBy` is limited to `createdAt`/`rating`.

## Emails
`REVIEW_INVITE` email: product names, a private `/review/<token>` link and the expiry date (Asia/Karachi), HTML-escaped. Customer-facing copy deliberately says nothing about moderation. Email service is off in tests; no live email was sent.
