# 047 — Feature switches (Admin → Features) and gift wrap

**Status**: ✅ **Implemented 2026-10-11 on branch `045-homepage-support-apis`** (uncommitted) — migrated on the **dev DB only**; production `prisma migrate deploy` is a separate approved step. **Gift wrap ships switched OFF.**
**Docs:** [API reference](./047-feature-switches-and-gift-wrap-API.md) · [test cases](./047-feature-switches-and-gift-wrap-TEST-CASES.md)
**Related:** frontend `ibd-frontend/specs/045-ux-fixes-batch-1.md` §7 (Phase 5) · spec 046 (future add-ons are meant to register here) · PRD FR-FEATURE-001…003, FR-ORDER-028…031

## 1. Why
The owner wants every optional feature we add (gift wrap first) behind an on/off switch **stored in the database** and controlled from the Admin panel, so a feature can be turned on or off without a deploy.

## 2. Feature switches
- **Registry** `src/config/features.ts`: one entry per feature (`id`, `key`, label, description, `defaultEnabled`, optional numeric setting with min/max). Adding a future add-on = adding an entry; the admin screen, the public endpoint and the enforcement read the registry.
- **Storage** `store_settings(key PK, value, updated_at, updated_by)` — a small key/value table. Rows are created on first change; no row = the registry default. **Every feature defaults to OFF** so a deploy never shows something new by itself.
- **Service** `store-settings.service.ts`: reads are cached **15 s** in memory and the cache is cleared on every write (the admin sees the change at once; other instances within 15 s). Writes are validated (known feature, number within min/max, at least one change) and log who changed what.
- **Endpoints**: public `GET /store-settings` (only what the storefront needs: `features`, `giftWrapFee`); admin `GET /admin/features`, `PATCH /admin/features/:id`.

## 3. Gift wrap — owner decisions (2026-10-11)
| Topic | Rule |
|---|---|
| Fee | **One fee per product line**, whatever the quantity; applied **by the server** from the database setting (default Rs. 200, 0–5,000). The browser never sets it. |
| Money | Kept **apart from goods**: `Order.giftWrapTotal`, per-line snapshot `OrderItem.giftWrapFee` (a later fee change never alters an old order). `total = subtotal + shipping + tax − discount + giftWrapTotal`. Promo discounts and the free-delivery threshold look at **goods only**. |
| Availability | `Product.giftWrapAvailable` (default true), chosen per product in admin. |
| Message | Optional, ≤ 120 characters, cleaned (control characters/line breaks → spaces, collapsed), one standard wrap style. HTML-escaped wherever it is put into an email. |
| Switch off / product disallows | A wrap choice stored in a cart/draft is **dropped silently** (it simply stops counting); an **explicit** request (add to cart / place order) is **rejected** with a clear 400. |
| Cancel | Cancelled **before** it is wrapped → the wrap fee is owed back to the customer; a **wrapped** item is **not returnable**. There is no automatic refund engine in the shop (refunds are processed by staff, who set the payment status), so the policy is applied by staff: the admin order screen shows each line's *Wrapped / Not wrapped yet* state. |
| Staff | `PATCH /admin/orders/:orderId/items/:itemId/wrapped` sets/clears `OrderItem.wrappedAt`. Only lines ordered with wrap can be marked. |

## 4. Where wrap is carried
Cart (`cart_items.gift_wrap/gift_message`), draft orders (items JSON, re-validated on resume with a `giftWrap` change note), guest `POST /orders`, `POST /orders` for signed-in users (reads the cart), order responses, all order emails (customer receipt, admin new-order, bank-transfer approved): a 🎁 line with the fee and the escaped message under the item and a **Gift wrap** row before the total.

## 5. Security
- Fee/switch decided server-side only; `expectedTotal` from the browser is checked against the server total (a stale or tampered total is refused as before).
- Admin endpoints require an authenticated admin; PATCH body is a strict zod schema (unknown keys rejected).
- Customer text is length-capped, normalised and escaped (`escapeHtml`) in HTML emails; stored as plain text.

## 6. Changes
Prisma: `store_settings`, `products.gift_wrap_available`, `cart_items.gift_wrap/gift_message`, `orders.gift_wrap_total`, `order_items.gift_wrap/gift_wrap_fee/gift_message/wrapped_at` — migration `20261011150000_gift_wrap`. Code: `config/features.ts`, `services/store-settings.service.ts`, `services/gift-wrap.service.ts`, `utils/gift-wrap.ts`, controllers/routes/validators for store settings, `cart.*`, `order.*`, `payment.validator`/`draft-order.service`, `product.*` (create/update/selects), `email.service.ts`, `order-email.service.ts`, `payment.service.ts`.

## 7. Rollout
1. Deploy backend + `prisma migrate deploy` together (all new columns have defaults, so old rows are valid).
2. Deploy the frontend (it treats a failed/old settings response as "all features off").
3. In **Admin → Features** switch *Gift wrap* on and set the fee when ready.

## 8. Addendum 2026-10-12 — "gift wraps pending" filter for the admin order list
Staff (admin and moderator) need to find orders whose wrap is still to do without scanning the list. `GET /admin/orders?giftWrap=pending` returns only orders that have a **gift-wrapped line not yet marked wrapped** and are **CONFIRMED or PROCESSING**. If `status` is also given it must be one of those two, otherwise nothing matches. One shared definition (`WRAP_TODO_ORDER_STATUSES`, `wrapTodoItemWhere` in `utils/gift-wrap.ts`) is used by this filter and by the dashboard's `giftWrapsToDo` count, so the two always agree. No schema change, no migration. `giftWrap=any` lists every order placed with gift wrap whatever its status or wrap state (history), so wrapped orders can still be found after nothing is pending. Used by the frontend banner and filter in Admin → Orders (frontend spec 045 §8c).
