# 072 — Review links made by staff

Storefront side: `ibd-frontend/specs/074-staff-review-links.md` · Progress: [072-Progress.md](./072-Progress.md) ·
API: [072-staff-review-links-API.md](./072-staff-review-links-API.md) · Tests: [072-staff-review-links-TEST-CASES.md](./072-staff-review-links-TEST-CASES.md)
Builds on: [056-review-links.md](./056-review-links.md) (emailed links, review approval) and [054-manual-orders.md](./054-manual-orders.md)
Status: **backend built and tested 2026-12-25, not released.** Decisions settled with the owner the same day (§2).

## 1. What the owner asked for
Customers who order outside the website, for example on WhatsApp, should be able to review what they bought. Staff make a
link, send it to the customer, and the customer fills in the review form for those products.

Today a review link goes out by email only, three days after delivery, and only while the `reviewInvites` switch is on
(it is off by default). An order without an email gets none, and spec 056 §5 left sharing a link by hand out.
This spec replaces that one line; the emailed link stays as it is.

| Part | For | Made by |
|---|---|---|
| 1. Order link | A delivered order in the system, from the website or entered by hand | Admins and moderators |
| 2. Quick link | A past sale that was never entered. Entering it as an order only for a review would take stock and add a sale to the reports | Admins only |

## 2. Decisions
| # | Decision | From |
|---|---|---|
| 1 | Both parts are built, and **released together** | Owner, 2026-12-25 |
| 2 | Quick-link reviews **are** marked "Verified purchase", like the others: a quick link is made only for a sale that took place, and an admin approves the review. (The first plan left the mark out) | Owner, 2026-12-25 |
| 3 | Moderators may make order links; quick links are for admins only | Suggested, owner agreed |
| 4 | A staff link works for **30 days**; the emailed one keeps its 7 | Same |
| 5 | One review for each product on a link, and every review waits for approval (as 056) | Same |
| 6 | A new link for the same order ends the old one | Same |
| 7 | No feature switch: nothing happens until staff press the button. `reviewInvites` controls the email only | Suggested, owner agreed 2026-12-25 |
| 8 | The customer's phone number is not sent to the server for a quick link. The browser uses it to open WhatsApp and forgets it | Suggested, owner agreed 2026-12-25 |
| 9 | A refund ends the link: no new reviews once the order's payment is `REFUNDED`, for emailed links too | Same |

Quick links are for real sales only. Their reviews carry the "Verified purchase" mark with no order behind it, so the mark
rests on the admin who makes the link. Reviews made by the shop itself would mislead customers and break Google's rules for
ratings, which the product pages send to Google. So every link records who made it, and the approval screen shows it.

## 3. Today, checked in the code on 2026-12-25
- `ReviewInvite` has one row per order: `orderId` (unique) and `email` are required, and only the token's SHA-256 hash is
  stored. So a link can be shown once, when it is made, and never again.
- `sendDueReviewInvites` claims rows with `sentAt = null` and writes a **new** `tokenHash`. A staff link stored in a row
  that is still waiting for its email would stop working on the day the job runs (§4.3).
- `loadValidInvite` needs `sentAt`, a future `expiresAt`, no `cancelledAt` and an order that is `DELIVERED`. It reads the
  products from the order.
- `loadValidInvite` does not look at the payment: a link sent before a refund keeps working while the order is `DELIVERED`.
- `createReview` always writes `isVerifiedPurchase: true`, which is what decision 2 needs.
- `sendDueReviewInvites` returns at once while `reviewInvites` is off, so a clean-up inside it would never run.
- `suggestedName` falls back to the part of the email before the `@` for guests, although the order has a name in its
  address. For an order without an email there is nothing to fall back to.
- `lookupReviewInvite` marks a product reviewed only by this invite. A signed-in customer who reviewed it from their account
  sees an open form and is refused on sending.
- `reviewInviteLimiter` allows 10 requests in 15 minutes per IP, lookup included. An order with ten products cannot be
  reviewed in one go, and phones on one mobile network often share an IP.
- `scheduleReviewInvite` uses `skipDuplicates`, so an order that already has a staff link never gets the email as well.

## 4. Design

### 4.1 Data (one migration, additive)
`ReviewInvite`:
- `orderId` and `email` become optional. A quick link has no order; a WhatsApp order often has no email.
- New: `channel` (`EMAIL` | `STAFF`, default `EMAIL`), `customerName?`, `createdById?` (user, set to null if deleted).
- A row without `orderId` is a quick link. `scheduledFor` is set to the time it was made.

New `ReviewInviteItem { id, inviteId, productId }`, unique on (`inviteId`, `productId`), removed with its invite or
product. Used by quick links only; order links keep reading the order's items.

### 4.2 The link
Token as in 056: 32 random bytes as base64url, only the hash stored. The answer carries the finished address, made by the
same `siteUrl()` as the email, with `Cache-Control: no-store`. The address and token are never logged: the logger hides
values by key name, and `url` is not one of its keys.

### 4.3 Order link
Allowed when the order is `DELIVERED`, its payment is not `REFUNDED`, and at least one of its products is still on sale
and not reviewed.

In one transaction, with the order row locked, so that two staff members pressing at once do not both get a link:
- No row yet: create it with `channel = STAFF`, `sentAt = now`, `expiresAt = now + 30 days`.
- A row exists (email waiting, sent, expired or cancelled): give it a new token, `sentAt`, `expiresAt`, `channel = STAFF`,
  and clear `cancelledAt`. Reviews already sent with it stay, and those products stay closed.

Setting `sentAt` is what keeps the email job away from the row. The customer gets one request, not two.

If the job has already claimed the row and is sending the email at that moment, the staff link wins: the job's
clean-up after a failed send must only reset the row when `tokenHash` is still its own.

### 4.4 Quick link
Body: `customerName` (2–40 characters, no `<` or `>`) and 1 to 20 different products. Every product must exist and be on
sale. Creates the invite and its items together. No stock, order, report or email is touched.

### 4.5 Reading and sending a review
- `loadValidInvite` takes its products from the order, or from the items for a quick link. When there is an order, it must
  be `DELIVERED` and its payment not `REFUNDED`; otherwise the customer gets the usual "no longer valid" answer.
- Suggested name: `customerName`, then the account's name, then the name in the order's address, then "Customer". The
  email is no longer used, for emailed links too: it could put part of an address on a public page.
- `isVerifiedPurchase` stays true for every review, quick links included (decision 2).
- A product the customer already reviewed from their account is shown as reviewed.
- The answer says whether the link is for an `ORDER` or a `QUICK` purchase, for the wording of the page, and gives a real
  first name ("Sara", not "Sara K.").
- Opening a link, sending a review and making a link no longer empty the public catalogue cache: they change nothing the
  shop shows. Opening a link is a `POST`, so until now every visit did. Approving a review still empties it.
- `reviewInviteLimiter` goes from 10 to 30 per 15 minutes. The token cannot be guessed, so the limit only has to stop
  floods.

## 5. API
| Route | Who | What |
|---|---|---|
| `POST /admin/orders/:orderId/review-link` | Staff | Makes the link. `201 { url, expiresAt, customerName, products: [name] }` |
| `GET /admin/orders/:orderId/review-link` | Staff | `{ id, state, channel, createdAt, expiresAt, createdBy, reviewed, total }`. Never the address |
| `POST /admin/review-links` | Admin | Quick link (§4.4), same answer |
| `GET /admin/review-links?page=&limit=` | Admin | Quick links and order links made by staff, newest first, with the state and who made them |
| `DELETE /admin/review-links/:id` | Staff for order links, admin for quick links | Cancels; the link stops at once, reviews stay |

`state`: `NONE`, `EMAIL_WAITING`, `ACTIVE`, `DONE` (every product reviewed), `EXPIRED`, `CANCELLED`.

Errors: `400` order not delivered, refunded, or nothing left to review, each with its own message; `404` unknown order,
product or link; `403` a moderator on a quick link; `422` wrong fields; `429` more than 30 links in 15 minutes for one
staff member. The public routes keep their single answer for every invalid link.

`GET /admin/reviews` adds `source` (`ORDER`, `EMAIL_LINK`, `STAFF_LINK`, `QUICK_LINK`) and `linkCreatedBy`. The public
review list does not get either. A review older than the order's present link says `ORDER`: that link was not used for it.

All five routes are in `review.routes.ts`: everything in `admin.routes.ts` after its gate is for admins only.

## 6. Security and privacy
- Whoever has the link can review, as with the emailed one. The page shows only a first name and products: no phone,
  address, prices or order number.
- WhatsApp opens a link by itself to draw a preview. This uses nothing up: the page asks for the products only when it
  runs in a browser, and only sending a form writes something.
- The staff member who made a link is stored. Deleting a product removes it from open quick links.
- Quick links keep a customer's name. Cancelled and expired ones without a review are deleted 90 days after they end. This
  is a step of the nightly clean-up job, not of the review email job, which does nothing while its switch is off.

## 7. Release and going back
Both parts go out in one release (decision 1). Backend first; the storefront of today keeps working with it. The migration adds columns and a table and loosens two
columns, so nothing is rewritten.

Going back to older code after the first staff link: old code expects an order on every invite, so opening a **quick**
link would answer `500` instead of "no longer valid". Cancel the open quick links first. Order links keep working.

## 8. Tests
Against the local database:
- Order link: refused before delivery, after a refund, and with nothing left to review; made for a WhatsApp order with no
  email; two at once leave one working link; a new link ends the old one and keeps its reviews.
- With the email: a waiting email is not sent after a staff link; a failed send does not wipe a staff link.
- Quick link: stock, orders and reports unchanged; review marked verified, waits for approval, counts after it.
- A refund after the link was made: opening it and sending a review are both refused.
- Clean-up: runs with `reviewInvites` off; keeps links that have a review, are open, or ended less than 90 days ago.
- Roles: customer, moderator and admin on all five routes, and the route-access list.
- 30 days and 7 days; cancelled; suggested names, never from the email; a product already reviewed from the account.
- Emailed links work as before.

## 9. Phases
1. Data, order links, suggested names, limiter (§4.1–4.3, §4.5).
2. Quick links, list and cancelling, source in the approval list, clean-up (§4.4, §5, §6).
3. API notes, test-case file, `DOCUMENTATION.md`, and a pointer in 056 §5.
4. Release of all of it, before the storefront.

## 10. Not included
Sending WhatsApp messages by itself (this needs WhatsApp's paid business service), reminders, photos in reviews, rewards
for reviews, and reviews of the shop as a whole.
