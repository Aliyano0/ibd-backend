# Test cases — feature switches & gift wrap (spec 047)

## Automated — all passing
| # | Case | File |
|---|---|---|
| A1 | Features are OFF by default; fee defaults to Rs. 200; public view carries only switches + fee | `tests/unit/store-settings.test.ts` |
| A2 | Stored `true`/fee are honoured; reads are cached (one query for many checks) | same |
| A3 | Turning a feature on is visible immediately (cache cleared) and logged with the actor | same |
| A4 | Invalid changes refused (unknown feature, nothing to change, fee < 0, > 5000, NaN) with nothing written | same |
| A5 | Admin list shows label, state and the fee setting | same |
| A6 | Explicit wrap request needs switch ON **and** product allowing it; stored choice silently dropped otherwise; one fee per line | same |
| A7 | `cleanGiftMessage`: whitespace/control chars collapsed, 120 cap, empty → null, Urdu/emoji kept, markup left as text | same |
| A8 | Wrap request refused while switch OFF, nothing written (stock/orders unchanged) | `tests/integration/gift-wrap.db.test.ts` |
| A9 | Order without wrap unaffected (`giftWrapTotal` 0) | same |
| A10 | Fee charged once per line (qty 3 → one fee), added as its own total; message cleaned | same |
| A11 | Two wrapped lines = two fees | same |
| A12 | Fee is a snapshot: owner changes the fee later → old order unchanged, new order uses new fee | same |
| A13 | Product that disallows wrap refuses it | same |
| A14 | Staff mark a wrapped line wrapped / undo; non-wrap line and unknown item refused | same |
| A15 | Request schema caps message at 120 and cleans control characters | same |
| A16 | Email: fee + message shown under the item; message HTML-escaped (`<script>` → `&lt;script&gt;`); nothing for unwrapped | `tests/unit/order-email-number.test.ts` |

## Manual (dev backend, verified 2026-10-11)
| # | Steps | Expected |
|---|---|---|
| M1 | `GET /store-settings` fresh | `giftWrap:false`, fee 200 |
| M2 | Admin `PATCH /admin/features/giftWrap {enabled:true,settingValue:200}` then `GET /store-settings` | `giftWrap:true` immediately |
| M3 | PATCH with fee 99999 / unknown key / no token | 400 / 422 / 401 |
| M4 | Product list + detail | include `giftWrapAvailable` |
| M5 | Production, before go-live | switch OFF: no wrap UI anywhere; explicit API request refused |
| M6 | Place a real wrapped COD order, open the admin notification email | 🎁 line, message, Gift wrap row, correct total |

## Addendum 2026-10-12 — `giftWrap=pending` filter
| # | Case | File |
|---|---|---|
| A9 | Five orders (wrap to do, wrap done, no wrap, cancelled with wrap, shipped with wrap): `giftWrap=pending` → only the first; with `status=CONFIRMED` → the same; with `status=SHIPPED` → none; `giftWrap=any` → the four orders that have wrap (not the plain one), whatever status; no filter → all five; marking the last wrap done removes it; the dashboard `giftWrapsToDo` goes up by one when a wrap is undone | `tests/integration/gift-wrap.db.test.ts` |
| M5 | `GET /admin/orders?giftWrap=pending` as a moderator token → 200; `?giftWrap=all` → 422 | manual |
