# 063: Delivery prices by province and region

**Status:** phases 1-5 built 2026-12-14 on `feat/delivery-regions`, not released. Phase 6 (rollout) waits for the owner's prices.
The API notes and test cases are in [the API file](./063-delivery-prices-by-region-API.md) and
[the test-case file](./063-delivery-prices-by-region-TEST-CASES.md).
Storefront half: `ibd-frontend/specs/060-delivery-prices-by-region.md`. Progress: `063-Progress.md`.

## 1. Goal

The shop is going to deliver **all over Pakistan**. Every region has its own delivery charge and delivery time:
Karachi and the rest of Sindh are separate, as are Punjab, Khyber Pakhtunkhwa, Balochistan, Islamabad, Azad Kashmir
and Gilgit-Baltistan. **The owner edits charges and times in the admin dashboard**, without a code change.

- **Free delivery** stays in Karachi, on the existing threshold. Every other region has an **optional** threshold that
  starts empty (no free delivery) and can be added in the dashboard.
- **Overnight delivery** is for Karachi only.
- **Cash on delivery** is allowed in every region.

What the shopper sees:

- **Cart:** "Delivery charges will be calculated at checkout." No delivery amount or estimate.
- **Checkout, before a province is chosen:** "Select a province first to see delivery options and charges."
- **Checkout, after:** the methods, charges and times of that region. The server charges that same amount.

## 2. Today (read from the code, 2026-12-05)

| Item | Today |
|---|---|
| Price | One per method (`ShippingMethod`: `baseCost`, `conditionalCost`, `freeShippingThreshold`, `duration`), already editable in the admin dashboard. The address plays no part |
| Methods (local copy of the data; live values not checked) | Standard: Rs. 400 under Rs. 4,500, free from Rs. 4,500, 2–4 business days. Overnight: Rs. 700, "Karachi only" |
| Where delivery goes | The site says Karachi only, "more cities coming soon". **Neither checkout nor the API refuses another province**: checkout lists seven provinces and the order validator accepts any non-empty `state`. "Karachi only" on Overnight is text, not a rule |
| Province value | Free text on the server; a list at checkout (default "Sindh"); free text in the address book and in the manual order form |
| City | Free text everywhere |
| The same price rule, written out several times | `resolveShippingCost` (`order-shared.ts`: quote, manual orders), an inline copy in `order.service.ts` (web orders), another in `draft-order.service.ts` (saved checkouts), `calculateShippingCost` (`shippingMethod.service.ts`), and two in the storefront (`lib/shipping.ts`) |
| Quote | `POST /quote` takes a method, no destination |
| Order record | Keeps `shippingCost` and `shippingMethodId` |

## 3. Design

### 3.1 Regions

A fixed list kept in the backend and served to the storefront:

| Code | Shown as | Province stored on the address |
|---|---|---|
| `KARACHI` | Karachi | Sindh |
| `SINDH` | Sindh (outside Karachi) | Sindh |
| `PUNJAB` | Punjab | Punjab |
| `KPK` | Khyber Pakhtunkhwa | Khyber Pakhtunkhwa |
| `BALOCHISTAN` | Balochistan | Balochistan |
| `ISLAMABAD` | Islamabad | Islamabad Capital Territory |
| `AJK` | Azad Kashmir | Azad Kashmir |
| `GB` | Gilgit-Baltistan | Gilgit-Baltistan |

One function, `resolveRegion(state, city)`, decides the region: the province is matched ignoring case and common
spellings (`KPK`, `Baluchistan`, `AJK`, `ICT`); within Sindh, a city containing the word "Karachi" (or `KHI`) is
`KARACHI`, any other is `SINDH`. A province it cannot read has no region. Addresses keep their present fields, so
saved addresses and old orders need no change.

A fixed list instead of zones edited in the dashboard, because provinces do not change and the only city priced apart
is Karachi. Another city needing its own price later means one more region in code, or a zones table.

### 3.2 Data (additive migration)

**Karachi keeps the method's existing fields** (`baseCost`, `conditionalCost`, `freeShippingThreshold`, `duration`) and
the existing threshold rule. Nothing is copied or re-entered, so Karachi's charges and its free delivery stay exactly
as they are today.

**The other seven regions get their own rows:**

- `ShippingRate`: `shippingMethodId`, `region` (never `KARACHI`), `isActive`, `charge`, `freeShippingThreshold`
  (**optional, empty by default**), `duration`. Unique on method and region. The migration creates **no rows**: the
  owner enters each region in the dashboard.
- `ShippingMethod.karachiOnly` (default false; the migration sets it for the `overnight` method).
- `ShippingMethod.offeredInKarachi` (default true), so a method meant only for other regions can be added.
- `Order.shippingRegion` (nullable): the region the order was priced for.
- No existing column changes or goes away.

### 3.3 The price rule

One function used by the quote, web orders, saved checkouts and manual orders:

1. Switch off (§3.4): today's behaviour, from the method itself.
2. Switch on, no province yet: **no delivery charge at all** (not zero, and not another region's price). Totals are
   goods only and say delivery is still to be chosen.
3. Switch on, Karachi: an active method offered in Karachi, priced by today's rule from its own fields: at or above
   `freeShippingThreshold` free; below it `conditionalCost`, else `baseCost`; with no threshold `baseCost`.
4. Switch on, any other region: an active method that is not `karachiOnly` and has an active rate there. If the rate
   has a threshold and the goods reach it, free; otherwise `charge`. With no threshold, always `charge`.
5. Anything else: the method is **not offered** there. No silent fallback price.

The threshold is measured as today: on the goods after item prices, before spend-and-save and promo codes, without gift
wrap (FR-ORDER-029). The server always works the region out from the address; a region or price sent by the browser is
never trusted.

**Overnight is Karachi only:** `karachiOnly` means no rate can be saved for it elsewhere, checkout does not show it
there, and the server refuses it. Today this is only the text in its name (§2).

### 3.4 Switch

Store setting `feature.regional_delivery`, **off** at release. It cannot be turned on until **every region** has at
least one method, because the shop delivers everywhere. The dashboard names the regions still missing. While it is on, a
change that would leave a region with no method is refused.

### 3.5 Admin dashboard

Admin → Shipping, per method:

| Region | Editable |
|---|---|
| Karachi | Offered; charge, charge below threshold, free-delivery threshold, delivery time (today's fields) |
| Each other region | Offered; delivery charge; delivery time; free delivery from (optional, empty at first) |

Changes apply to new quotes and orders at once. Orders already placed keep their charge.

### 3.6 API

| Call | Change |
|---|---|
| `GET /shipping-methods` (public, cached) | Adds `regionalDelivery` (the switch), `regions`, and per method `karachiOnly`, `offeredInKarachi` and its active `rates`. Existing fields unchanged |
| `PUT /shipping-methods/admin/:id/rates` (admin only) | Replaces a method's rates for the seven regions: `{ region, isActive, charge, freeShippingThreshold \| null, duration }`. Refuses `KARACHI`, an unknown region, or any rate on a `karachiOnly` method |
| Existing method create/update | Accepts `karachiOnly` and `offeredInKarachi` |
| `POST /quote` | Optional `destination: { state, city }`. With the switch on and no destination there is no delivery charge: the answer carries goods totals and `deliveryPending: true` |
| `POST /orders`, saved checkout, `POST /admin/orders` | Same bodies. With the switch on, an address whose province cannot be read is refused (`400 DELIVERY_REGION_REQUIRED`, "Select a province"), and so is a method not offered there (`400 DELIVERY_NOT_AVAILABLE`, naming the region). A saved checkout may be stored without a province; it then has no delivery charge |
| Order answers | Add `shippingRegion` |

Rate changes clear the public catalogue cache as other shipping writes do (spec 050).

### 3.7 Elsewhere

- Saved checkouts are re-priced for their address on resume and report a change (existing `shipping` change type).
- Manual orders: the admin's override of the delivery fee stays.
- Orders already placed keep their stored fee. Emails show that stored fee, so they need no change.
- Online payment charges the stored order total: no change. Payment methods do not depend on the region.

### 3.8 Security

Rates are written by admins only (not moderators, as for methods today). Amounts are bounded and non-negative; the
delivery time is length-limited text. The public answer carries prices and times only.

## 4. Phases

| # | Phase | Contents |
|---|---|---|
| 1 | One price rule | Replace the copies in §2 with one function, **no change in behaviour**; tests pin today's answers first (overlaps spec 061 step B1b for shipping) |
| 2 | Regions and rates | Region list and `resolveRegion`, migration, admin call, switch, quote destination, all four order paths, API notes (`063-delivery-prices-by-region-API.md`) |
| 3 | Storefront: admin | Charges and times per region in the dashboard (storefront spec 060) |
| 4 | Storefront: shoppers | Checkout, cart, saved checkout, address book, manual order form |
| 5 | Storefront: wording | Banner, FAQ, shipping page, product pages follow the data |
| 6 | Rollout | Backend first, then storefront; owner enters the seven regions, checks a quote per region, turns the switch on |

Rough size: backend 2–3 days, storefront 3–4 days.

## 5. Planned checks (test-case file written as each phase is built)

- Phase 1: the same inputs give the same fee on all paths before and after.
- Karachi with the switch on gives the same fee as today below, at and above its threshold.
- Straight after the migration no other region has a rate or a threshold.
- Each other region: its own charge and time; no free delivery until a threshold is added; then below, at and above it;
  removing the threshold ends free delivery; inactive rate.
- `resolveRegion`: every listed spelling; Karachi against the rest of Sindh; unreadable province.
- Overnight is offered for Karachi, refused for each of the other seven regions on every order path, and no rate can be
  saved for it.
- Cash on delivery can be placed for every region.
- No destination: no delivery charge in the quote. Missing or unreadable province: order refused.
- The switch cannot be turned on while a region has no method.
- Quote, order, saved checkout and manual order give the same fee for the same address and basket.
- A browser-sent region or price changes nothing; customers and moderators cannot write rates.
- Switch off: byte-for-byte today's answers apart from the new fields.
- Migration on an empty database and on a copy with orders; full suite, typecheck, lint, build.

## 6. Not in this plan

Pricing by weight or size (products carry no weight), live courier rates, delivery outside Pakistan, areas within
Karachi, and payment rules by region.

## 7. Risks

- A customer in Karachi who types only an area as the city would be charged the Sindh price. The storefront prevents it
  by offering "Karachi" as a choice of its own and filling the city (storefront spec 060 §3).
- Old saved addresses with an unreadable province must be chosen again at checkout.
- Shoppers see no delivery amount before checkout. That is the owner's choice; a short note in the cart says so.

## 8. Owner decisions (2026-12-05)

| Subject | Decision |
|---|---|
| Where | Delivery all over Pakistan |
| Karachi and Sindh | Priced separately |
| Other regions | Each has its own delivery charge: Punjab, Khyber Pakhtunkhwa, Balochistan, Azad Kashmir and the others |
| Editing | Charges and delivery times are set in the admin dashboard |
| Free delivery | Karachi only, on the existing threshold. Other regions: an optional threshold added from the dashboard; empty at first |
| Overnight delivery | Karachi only |
| Cash on delivery | Allowed outside Karachi too |
| Until this is live | Orders from outside Karachi are **not** blocked; the shop handles them on WhatsApp |
| Cart | Says delivery charges will be calculated at checkout |
| Checkout | Asks for the province first |

### Added 2026-12-14

| Subject | Decision |
|---|---|
| Default province | None. Every form starts on "Select province"; Sindh is never assumed, with the switch on or off |
| Rural areas | A note asks shoppers to message on WhatsApp before ordering, for availability and payment options. Nothing is blocked |
| Old saved addresses | Checkout used to preselect Sindh, so a saved Sindh address outside Karachi is asked about once (storefront spec 060) |
| Karachi | Picking it fixes the city to "Karachi"; the area goes in the street address |
| Manual orders | A missing province is refused while prices are by region (the server used to assume Sindh) |
| Google product data | Keeps its delivery price, which is labelled as Karachi's |
| Free delivery outside Karachi | Stays as it is until this is released |

Differences from §3 as built: `GET /shipping-methods` does not send the region list. The storefront holds the same list and
reading rule (`lib/deliveryRegions.ts`), because checkout needs it before any request; both repositories test the same
spelling table. The rule lives in `src/services/delivery-pricing.ts`, the list in `src/config/delivery-regions.ts`.

No open questions. Before the switch is turned on (phase 6) the owner enters a charge and delivery time for each of the
seven regions outside Karachi.
