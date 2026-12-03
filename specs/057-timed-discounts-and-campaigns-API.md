# 057 — Timed discounts and campaigns: API

Spec: [057-timed-discounts-and-campaigns.md](./057-timed-discounts-and-campaigns.md)
Phase: **BE 1** (pricing service, sales, campaigns, admin API), **BE 2** (on-time start and end), **BE 3a** (quantity deals, spend and save), **BE 3b** (quote, order, cart, saved checkout, manual orders)
Last updated: 2026-12-02

All routes are under `/api/v1`. Responses use the standard envelope:

```json
{ "success": true, "message": "Success", "data": { ... } }
```

Admin routes require a signed-in **ADMIN** access token (`Authorization: Bearer …`).
Public routes are unauthenticated and cached with the public-response cache.

## Feature switches

Four switches live in Admin → Features, **all OFF by default**:

| Switch id | Setting key | What it gates |
|---|---|---|
| `timedSales` | `feature.timed_sales` | Timed sales, their pricing, and public campaign/sale reads |
| `kits` | `feature.kits` | Kits (phase 4) |
| `quantityDeals` | `feature.quantity_deals` | Quantity deals (phase 3) |
| `spendAndSave` | `feature.spend_and_save` | Spend-and-save deals (phase 3) |

While `timedSales` is off, `GET /campaigns`, `GET /campaigns/slug/:slug` and
`GET /sales` return an empty result (`404` for a campaign by slug), and product
and order pricing ignores every sale. Admin routes keep working so the owner can
prepare a campaign before switching it on.

A sale is **live** when all of these are true: its own `isActive` is true, it is
not archived, now is inside its window (`startsAt <= now < endsAt`), and, when it
belongs to a campaign, the campaign is active and now is inside the campaign's
window.

---

## Admin — campaigns

### `GET /admin/campaigns`

Lists every campaign, newest start first.

```json
{
  "success": true,
  "data": {
    "campaigns": [
      {
        "id": "cmp_...",
        "name": "Eid Reads",
        "slug": "eid-reads",
        "title": "Eid Reads",
        "intro": "Save on our Eid selection.",
        "heroImage": "https://res.cloudinary.com/.../eid.jpg",
        "heroColor": "#0f766e",
        "bannerText": "Up to 30% off",
        "showOnHomepage": true,
        "seoTitle": "Eid Reads | Iqbal Book Depot",
        "seoDescription": "Timed Eid discounts.",
        "startsAt": "2026-04-01T00:00:00.000Z",
        "endsAt": "2026-04-16T00:00:00.000Z",
        "isActive": true,
        "archivedAt": null,
        "saleCount": 4,
        "createdAt": "2026-03-01T10:00:00.000Z",
        "updatedAt": "2026-03-20T08:30:00.000Z"
      }
    ]
  }
}
```

### `POST /admin/campaigns`

Body (all optional text fields accept `null`):

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | yes | 1–120 chars, trimmed |
| `slug` | string | yes | `^[a-z0-9]+(?:-[a-z0-9]+)*$`, ≤80, unique, not a reserved storefront route |
| `title` | string \| null | no | ≤200 |
| `intro` | string \| null | no | ≤1000 |
| `heroImage` | string \| null | no | valid URL (Cloudinary) |
| `heroColor` | string \| null | no | ≤20 |
| `bannerText` | string \| null | no | ≤200 |
| `showOnHomepage` | boolean | no | default `false` |
| `seoTitle` | string \| null | no | ≤200 |
| `seoDescription` | string \| null | no | ≤300 |
| `startsAt` | ISO date | yes | |
| `endsAt` | ISO date \| null | no | must be after `startsAt` |
| `isActive` | boolean | no | default `true` |

Reserved slugs (`RESERVED_SLUGS` in `campaign.service.ts`; re-check it whenever a
top-level storefront page is added): the storefront pages `about`, `account`,
`bulk-order`, `cart`, `checkout`, `faq`, `forgot-password`, `login`, `orders`,
`privacy-policy`, `product`, `products`, `register`, `reset-password`, `review`,
`shipping-and-returns`, `terms-and-conditions`, `track-order`, `user`,
`verify-email`; the files `sitemap`, `robots`, `manifest`, `favicon`,
`opengraph-image`, `homepage`; and `categories`, `track`, `wishlist`, `kits`,
`admin`, `auth`, `users`, `health`, `shipping-methods`, `inquiries`,
`store-settings`, `webhooks`, `metrics`, `api`.

Returns `201` with `{ "campaign": { ... } }`.

### `GET /admin/campaigns/:id`

Returns `{ "campaign": { ... } }`, or `404 Campaign not found`.

### `PUT /admin/campaigns/:id`

Accepts any subset of the create body (except `startsAt` becomes optional). Date
validation runs against the stored value when only one date is sent.

### `PATCH /admin/campaigns/:id/switch`

```json
{ "isActive": false }
```

Returns the updated campaign.

### `DELETE /admin/campaigns/:id`

Archives the campaign (`isActive: false`, `archivedAt: now`). Returns
`{ "success": true, "data": null, "message": "Campaign archived" }`. An archived
campaign is never live again through the normal UI; its sales stop being live.

### `POST /admin/campaigns/:id/copy`

```json
{ "name": "Eid Reads (copy)", "slug": "eid-reads-copy" }
```

Copies the campaign, **inactive** and **off the homepage**.

---

## Admin — sales

### Sale shape (`AdminSale`)

```json
{
  "id": "sale_...",
  "name": "Notebooks 20% off",
  "discountType": "PERCENTAGE",
  "value": 20,
  "targets": { "categories": ["cat_..."] },
  "startsAt": "2026-04-01T00:00:00.000Z",
  "endsAt": "2026-04-16T00:00:00.000Z",
  "isActive": true,
  "campaignId": "cmp_...",
  "archivedAt": null,
  "affectedProductCount": 42,
  "createdAt": "2026-03-01T10:00:00.000Z",
  "updatedAt": "2026-03-20T08:30:00.000Z"
}
```

`targets` is at least one of:

```json
{
  "products": ["prod_..."],
  "categories": ["cat_..."],
  "brands": ["brand_..."]
}
```

A category target covers its **subcategories**. A product matches if its id, any
of its category ids, or its brand id is in the matching list. Variants are priced
from their **own** price when a sale reaches their product.

`affectedProductCount` counts the distinct active products the targets reach.

### `GET /admin/sales`

Returns `{ "sales": [ ... ] }`, newest start first.

### `POST /admin/sales`

| Field | Type | Required | Rules |
|---|---|---|---|
| `name` | string | yes | 1–120 |
| `discountType` | `"PERCENTAGE"` \| `"FIXED_AMOUNT"` | yes | |
| `value` | number | yes | positive. Percentage: 1–90. Fixed amount: any amount above 0 (rupees off per unit; skipped for an item it would take to zero or below) |
| `targets` | object | yes | at least one of products/categories/brands |
| `startsAt` | ISO date | yes | |
| `endsAt` | ISO date \| null | no | after `startsAt` |
| `isActive` | boolean | no | default `true` |
| `campaignId` | string \| null | no | campaign must exist and be active |

When `campaignId` is set, the sale window must sit inside the campaign window:

- sale start must not be before the campaign start,
- sale start must be before the campaign end,
- sale end (when set) must not be after the campaign end.

Errors: `400` with a clear message (`End date must be after start date`,
`Sale starts before its campaign starts`, `Cannot add a sale to an inactive
campaign`, …).

Returns `201` with `{ "sale": { ... } }`.

### `POST /admin/sales/preview`

Same body as create. Nothing is saved. Returns:

```json
{
  "success": true,
  "message": "Sale preview",
  "data": {
    "preview": {
      "sale": { "...": "the proposed sale" },
      "affectedProducts": [
        {
          "productId": "prod_...",
          "productName": "A4 Notebook",
          "oldPrice": 1000,
          "newPrice": 800,
          "savings": 200,
          "dealEndsAt": "2026-04-16T00:00:00.000Z"
        }
      ],
      "skippedProducts": [
        {
          "productId": "prod_...",
          "productName": "Pencil",
          "reason": "zero_or_below"
        }
      ],
      "overlappingSales": [
        {
          "saleId": "sale_...",
          "saleName": "Stationery 10% off",
          "productId": "prod_..."
        }
      ]
    }
  }
}
```

`skippedProducts[].reason` is one of `zero_or_below`, `already_lower`,
`out_of_range`. `overlappingSales` lists other **currently live** sales that also
reach the product.

### `GET /admin/sales/:id`

Returns `{ "sale": { ... } }`, or `404 Sale not found`.

### `PUT /admin/sales/:id`

Accepts any subset of the create body (except `startsAt` optional). Date and
campaign rules run against stored values when only one side is sent. Sending
`campaignId: null` removes the sale from its campaign.

### `PATCH /admin/sales/:id/switch`

```json
{ "isActive": false }
```

### `DELETE /admin/sales/:id`

Archives the sale (`isActive: false`, `archivedAt: now`).

### `POST /admin/sales/:id/copy`

```json
{ "name": "Notebooks 20% off (copy)" }
```

Copies the sale **inactive** and **outside any campaign**.

---

## Public

### `GET /campaigns`

Returns the live campaigns (`{ "campaigns": [ ... ] }`). Empty while
`timedSales` is off. Ordered by end date (soonest first), then name.

### `GET /campaigns/slug/:slug`

Returns `{ "campaign": { ... } }` for a live campaign, `404` otherwise. Cached
with the public cache; admin writes clear it.

### `GET /sales`

Returns `{ "sales": [ ... ] }` — the currently live sales only. Empty while
`timedSales` is off.

```json
{
  "success": true,
  "data": {
    "sales": [
      {
        "id": "sale_...",
        "name": "Notebooks 20% off",
        "discountType": "PERCENTAGE",
        "value": 20,
        "targets": { "categories": ["cat_..."] },
        "startsAt": "2026-04-01T00:00:00.000Z",
        "endsAt": "2026-04-16T00:00:00.000Z",
        "isActive": true
      }
    ]
  }
}
```

---

## Price fields added to product reads

When `timedSales` is on, every product returned by the public catalogue
(`GET /products`, `GET /products/:id`, `GET /products/slug/:slug`) also carries:

| Field | Type | Meaning |
|---|---|---|
| `regularPrice` | number | The product's normal price (before any deal) |
| `salePrice` | number \| null | The sale price, or `null` when no sale is live |
| `saleEndsAt` | ISO date \| null | When the winning sale ends (for "Ends 15 April") |
| `dealName` | string \| null | The name of the winning sale |

`price` itself is unchanged (the stored regular price). Storefronts display
`salePrice` when present, with `regularPrice` struck through.

## Order integration

When `timedSales` is on, `POST /orders` prices every line with the pricing
service:

- `OrderItem.unitPrice` / `totalPrice` become the sale price.
- `OrderItem.regularUnitPrice` keeps the pre-sale unit price.
- `OrderItem.dealType` is `"SALE"` and `dealName` names the winning sale.
- `Order.subtotal` is the sale-adjusted subtotal.
- `Order.autoDiscountAmount` / `autoDiscountName` record the **savings** for
  display. They are **informational only**: the sale saving is already inside
  the lower `subtotal`, so `autoDiscountAmount` is **not** subtracted again.
- `Order.discountAmount` stays for promo codes and manual staff discounts.

The order total is therefore calculated once, from the sale prices, exactly as
before for orders with no live sale.

## Migrations

`prisma/migrations/20261202020000_timed_discounts_campaigns_and_kits` is
additive: six new tables (`campaigns`, `sales`, `quantity_deals`,
`spend_deals`, `kits`, `kit_items`) and five nullable/defaulted columns on
`orders` / `order_items`. Nothing existing is renamed or dropped. The migration
was applied to the local database and `prisma migrate diff` reports no drift
from the schema.

---

## BE 2 — starting and ending on time, listing price (added 2026-12-02)

### Sale fields on product answers

Every storefront product read now carries the sale fields, so a card, a list and a page agree:

| Read | Fields |
|---|---|
| `GET /products`, `/products/featured`, `/products/new-arrivals`, `/products/locally-manufactured`, `/categories/:id/products`, `/categories/slug/:slug/products` | `regularPrice`, `salePrice`, `saleEndsAt`, `dealName` on each product |
| `GET /products/:id`, `GET /products/slug/:slug` | the same four on the product, plus `regularPrice` and `salePrice` on each **option** a sale lowers |

`GET /products/:id/variants` (the option list the storefront quick view loads) carries the same `regularPrice` and
`salePrice` on each option a sale lowers, for shoppers and staff alike. It was missed in the first BE 2 pass and found
in the FE 2 browser run: the card said Rs. 2,000 while the quick view's options said Rs. 2,500.

For a product with options, `variantOptions` gains `fromSalePrice` (the lowest option price once sales apply)
**only when a sale lowers an option**. While nothing is on sale, option answers are byte-for-byte what they were.
The sale is worked out on every read (never kept in the cached answer), so a switch, edit or archive shows at once.

Not yet priced: the cart, wishlist and checkout (owner decision, 2026-12-02: they follow in BE 3 with the quote).
Until then `timedSales` must stay off in production, or a sale order fails the `expectedTotal` check.

### `Product.currentPrice`

Nullable decimal: the listing price while a sale applies, on the same basis as `price`. Empty means `price`.
Used by the price filter and price sort only; orders never read it. Refreshed:

- after a sale, campaign or deal-switch write (before the response is sent),
- after any product, category, brand or option write (once, about 2 seconds later, so a bulk edit refreshes once),
- at every boundary and at startup (below).

Only rows whose value changes are written; with Timed sales off every value is cleared.

### Price filter and sort

- `minPrice` / `maxPrice`: a product matches on `currentPrice` when it has one, else on `price`.
- `sortBy=price_asc|price_desc`: with Timed sales on, ordered by sale price else price (ties by id); the page's rows are loaded afterwards.
  With it off, the plain query is used as before.

### Boundaries

A **boundary** is a start or end of any deal or campaign that is on and not archived (start included in a window,
end excluded). At each one the API clears its public cache and product cache, refreshes the listing prices, and calls the
storefront's cache-clearing address (one retry a minute later if that fails).

- The next boundary is looked up in the database only at startup and after a deal change; timers in between compare the
  clock with the remembered time, so an idle shop never wakes the database. The longest single timer is 6 hours.
- The last boundary handled is saved in `store_settings` under `deals.last_boundary`. A restart handles, once, any
  boundary that passed while down. With nothing recorded it records "now" and handles nothing.
- Runs only where scheduled jobs run (`JOBS_ENABLED` not `false`).

### Storefront cache call

`POST {STOREFRONT_REVALIDATE_URL}/api/revalidate-catalog`, body `{"tag":"catalog"}`, headers
`x-revalidate-timestamp` (milliseconds) and `x-revalidate-signature` = hex HMAC-SHA256 of
`${timestamp}.POST./api/revalidate-catalog` with `STOREFRONT_REVALIDATE_SECRET` (own secret, 32+ characters,
same on both sides; in the rotation runbook). Either variable missing: the call is skipped and logged. The storefront
refuses a bad signature or a timestamp more than five minutes off.

---

## BE 3a — quantity deals and spend and save (added 2026-12-02)

Admin API and pricing engine for two more deal types. **Nothing here reaches shoppers yet:** the quote, order,
cart and promo-code rules are BE 3b. Both types have their own switch in Admin → Features (`quantityDeals`,
`spendAndSave`, both off by default) and every deal has its own `isActive`. A deal is live when the type switch is
on, the deal is on and not archived, now is inside its window (start included, end not) and, in a campaign, the
campaign is on and inside its window.

Errors follow the rest of the admin API: a body that fails the schema answers **422**; a rule the service checks
(unknown campaign, window outside the campaign, an edit that would leave an invalid deal) answers **400**; an
unknown id **404**. A customer token gets **403**, no token **401**. Used deals are archived, never deleted.

### Quantity deal shape (`AdminQuantityDeal`)

```json
{
  "id": "qd_...",
  "name": "Buy 3 save 10%",
  "scope": "SAME_PRODUCT",
  "targets": { "products": ["prod_..."], "categories": [], "brands": [] },
  "tiers": [
    { "minQuantity": 3, "type": "PERCENTAGE", "value": 10 },
    { "minQuantity": 6, "type": "PERCENTAGE", "value": 20 }
  ],
  "startsAt": "2026-04-01T00:00:00.000Z",
  "endsAt": "2026-04-16T00:00:00.000Z",
  "isActive": true,
  "campaignId": null,
  "archivedAt": null,
  "affectedProductCount": 12,
  "createdAt": "...",
  "updatedAt": "..."
}
```

- `scope`: `SAME_PRODUCT` counts the units of one product (all options together); `MIXED_GROUP` counts the units of
  all targeted items together. At least one target (product, category or brand); a category covers its subcategories.
- Tiers: 1–10, each `minQuantity` a whole number from 2 to 1000 and unique. `PERCENTAGE` is 1–90, `FIXED_AMOUNT` is
  per unit and above 0. A higher tier may not give a smaller value than a lower tier **of the same type**. Tiers are
  stored sorted by `minQuantity`.
- Every unit that matches the targets counts toward the minimum, even one a sale already makes cheaper. Prices are
  worked out from the regular price and rounded down to whole rupees; a result of zero or less is skipped.

| Route | Body | Result |
|---|---|---|
| `GET /admin/quantity-deals` | | `{ "quantityDeals": [...] }`, newest start first, archived included |
| `POST /admin/quantity-deals` | `name`, `scope`, `targets`, `tiers`, `startsAt`, `endsAt?`, `isActive?`, `campaignId?` | `201` `{ "quantityDeal" }` |
| `POST /admin/quantity-deals/preview` | same as create | `{ "preview" }` (below); saves nothing |
| `GET /admin/quantity-deals/:id` | | `{ "quantityDeal" }` |
| `PUT /admin/quantity-deals/:id` | any create field | `{ "quantityDeal" }`; dates and campaign window are checked against the stored values |
| `PATCH /admin/quantity-deals/:id/switch` | `{ "isActive": boolean }` | `{ "quantityDeal" }` |
| `DELETE /admin/quantity-deals/:id` | | archives: `isActive` false, `archivedAt` set |
| `POST /admin/quantity-deals/:id/copy` | `{ "name" }` | `201`; the copy is **off** and **outside any campaign** |

Preview answer:

```json
{
  "preview": {
    "deal": { "name": "...", "scope": "SAME_PRODUCT", "targets": {}, "tiers": [] },
    "affectedProducts": [
      {
        "productId": "prod_...",
        "productName": "A4 Notebook",
        "regularPrice": 1000,
        "tierPrices": [
          { "minQuantity": 3, "unitPrice": 900 },
          { "minQuantity": 6, "unitPrice": 800 }
        ],
        "saleIsLower": false
      }
    ],
    "skippedProducts": [{ "productId": "prod_...", "productName": "Pencil", "reason": "zero_or_below" }],
    "overlappingDeals": [{ "dealId": "qd_...", "dealName": "Other live deal" }],
    "warnings": ["The Quantity deals switch is off, so no quantity deal is live yet."]
  }
}
```

`tierPrices[].unitPrice` is `null` where a tier would take the price to zero. `saleIsLower` is true when a live sale
is already at or below the best tier. `overlappingDeals` are other **live** quantity deals on the same products.

### Spend-and-save shape (`AdminSpendDeal`)

```json
{
  "id": "sd_...",
  "name": "Rs. 200 off over Rs. 3,000",
  "minimum": 3000,
  "discountType": "FIXED_AMOUNT",
  "value": 200,
  "maximum": null,
  "startsAt": "...",
  "endsAt": "...",
  "isActive": true,
  "campaignId": null,
  "archivedAt": null,
  "createdAt": "...",
  "updatedAt": "..."
}
```

- `minimum` above 0. `PERCENTAGE` is 1–90; `FIXED_AMOUNT` is above 0. `maximum` (a cap on the saving) is allowed
  **only on a percentage deal**: a fixed deal with a `maximum` is refused, on create and on edit.
- The saving is worked out on the **full-price** total only (no sale or quantity price, not in a kit), rounded down
  to whole rupees and never above that total. With several live deals the biggest saving applies; a tie goes to the
  higher minimum, then the earlier id, so the answer never flips between calls.

Routes mirror quantity deals: `GET|POST /admin/spend-deals`, `POST /admin/spend-deals/preview`,
`GET|PUT|DELETE /admin/spend-deals/:id`, `PATCH /admin/spend-deals/:id/switch`, `POST /admin/spend-deals/:id/copy`.

Preview answer: `deal` (as proposed), `examples` (the saving at 1×, 2× and 5× the minimum, each with
`bestOtherSaving`, `bestOtherName` and `wins`), `overlappingDeals` (other live deals) and `warnings` (switch off;
saves nothing at the minimum; a fixed saving as large as the minimum; another live deal saves more at all three
totals).

### Engine (no route yet)

- `src/services/basket-pricing.ts` (pure): `priceBasketLines` prices each line (sale, then quantity deals, lowest
  wins, tie to the sale) and returns `isFullPrice` and a `nextTier` hint ("add N more"); `evaluateSpendDeals`
  returns the winning deal and a progress hint ("spend Rs. X more"); `fullPriceTotal`.
- `src/services/live-deals.service.ts`: `getLiveQuantityDeals`, `getLiveSpendDeals` (the §3 rules above).
- Both are used by the quote and the order in BE 3b.

### Boundaries and caches

Quantity-deal and spend-deal starts and ends are boundaries for the scheduler (§7.3), so a cached product page
that will carry quantity tiers is cleared on time. They never change `Product.currentPrice` (§7.4), so a change
clears the product cache and recalculates the next boundary but does not refresh listing prices.

### Migrations

None. The `QuantityDeal` and `SpendDeal` tables came with the BE 1 migration. `Order.spendDealName` arrives in 3b.

---

## BE 3b — quote, order, cart, saved checkout, manual orders (added 2026-12-02)

Every place that prices a basket now calls one function, `priceBasket` in `src/services/basket.service.ts`:
the quote, the web order (guest and account), the account cart, a saved checkout on resume, and manual orders.
They cannot disagree. Order of work: each line gets the lowest of its regular price, the best live sale and the best
quantity tier (§5.1, §5.2); then spend and save and the promo code both work on the **full-price** goods only;
only the **bigger saving** applies, a tie going to spend and save (§5.3). With every switch off nothing changes: every
line is full price, the code works on the whole subtotal, and no spend deal is live.

Decisions from the owner (2026-12-02) in force here: a code that loses is dropped, not used; deal hints are
returned (next quantity tier, spend-and-save progress); manual orders use the same engine.

### `POST /orders/quote`

Public. A signed-in customer's token is honoured (for their own per-user promo limit). Prices a cart without placing
an order: no order, no stock taken, a promo code is never counted as used.

```json
{
  "items": [{ "productId": "prod_...", "variantId": "var_...", "quantity": 3, "giftWrap": false }],
  "kits": [],
  "promoCode": "EID10",
  "shippingMethodId": "ship_..."
}
```

- `items`: 0–50 lines; `quantity` a whole number 1–1000; `variantId` and `giftWrap` optional. `promoCode` up to 50
  characters. `kits` is accepted for the storefront to send, but a **non-empty list answers 400** until BE 4.
- Body-schema errors answer **422**; an unknown or switched-off `shippingMethodId` answers **400** (the shopper's
  mistake to fix, not a silent Rs. 0). Without `shippingMethodId` delivery is 0 and `shipping` is `null`.
- Rate limits: 300 quotes per IP per 15 minutes, and **10 promo-code guesses** per 15 minutes (the same as
  `POST /promo-codes/validate`). A quote whose code the server accepts hands its try back, so re-quoting a valid
  code after every cart change never runs out; only wrong codes use the allowance. Both answer 429.

Answer (`data.quote`):

```json
{
  "lines": [
    {
      "index": 0,
      "productId": "prod_...",
      "variantId": null,
      "name": "A4 Notebook",
      "variantName": null,
      "quantity": 3,
      "regularUnitPrice": 1000,
      "unitPrice": 900,
      "lineTotal": 2700,
      "dealType": "QUANTITY",
      "dealName": "Buy 3 save 10%",
      "dealEndsAt": "2026-04-16T00:00:00.000Z",
      "savingsPerUnit": 100,
      "nextTier": {
        "dealId": "qd_...", "dealName": "Buy 3 save 10%", "minQuantity": 6, "unitsToAdd": 3,
        "discountType": "PERCENTAGE", "value": 20, "unitPriceAtTier": 800
      },
      "giftWrap": false,
      "giftWrapFee": 0,
      "inStock": true,
      "availableQuantity": 100
    }
  ],
  "unavailable": [
    { "index": 1, "productId": "prod_...", "variantId": null, "reason": "PRODUCT_UNAVAILABLE", "message": "This product is no longer available" }
  ],
  "kits": [],
  "totals": {
    "subtotal": 2700,
    "discountAmount": 200,
    "discountSource": "SPEND_AND_SAVE",
    "shippingCost": 0,
    "giftWrapTotal": 0,
    "total": 2500
  },
  "itemSavings": { "amount": 300, "name": "Buy 3 save 10%" },
  "spend": {
    "applied": { "dealId": "sd_...", "dealName": "Rs. 200 off over Rs. 3,000", "minimum": 3000, "saving": 200, "dealEndsAt": null },
    "hint": { "dealId": "sd_...", "dealName": "...", "minimum": 5000, "remaining": 2300, "savingAtMinimum": 500 }
  },
  "promo": { "status": "none" },
  "shipping": { "methodId": "ship_...", "cost": 0 }
}
```

- `unavailable[].reason`: `PRODUCT_UNAVAILABLE` (gone or switched off), `OPTION_UNAVAILABLE` (that size or colour is gone),
  `OPTION_REQUIRED` (the product has options and none was chosen). These lines are left out of `lines` and the
  totals; `index` is the position in the request. A short stock is **not** an error: the line is priced and
  `inStock` is false (the order itself still refuses).
- `totals.total` = `subtotal + shippingCost − discountAmount + giftWrapTotal`. **This is the order's `expectedTotal`.**
  `discountSource` is `PROMO`, `SPEND_AND_SAVE` or `null`.
- Free delivery uses `subtotal` (goods after item prices, before spend and save and the code), as it always did for
  promo codes. Gift wrap stays outside the discount and the threshold.
- `promo.status`:
  - `none`: no code sent.
  - `applied`: `{ code, discountType, discountValue, discountAmount }`.
  - `invalid`: `{ message }`: unknown, inactive, expired, used up, per-user limit, minimum not met, or
    `"This promo code does not apply to sale items"` when no line is full price. A minimum missed only because sale
    items do not count says so ("… (counting only items that are not on sale)").
  - `beaten`: `{ code, wouldSave, message }`: the code is fine but spend and save saves at least as much, so it is
    not used. The order goes through at the bigger deal and the code's usage count is untouched.
- `nextTier` is the nearest quantity tier that would lower this line's price (null when none, or when a sale is
  already as cheap). `spend.hint` is the nearest unreached spend-and-save deal whose saving beats the current one.

### `POST /admin/orders/quote`

Same body and answer, for the manual order screen. Staff only (401 without a token, 403 for a customer). Staff may price
a product or option the shop has switched off. Rate limited like the public quote (no promo-guess limit: staff
quotes carry no code in practice).

### Web orders (`POST /orders`)

The order is priced when it is placed, from the server's own state; `expectedTotal` is only a check. Stored:

- Each line: `unitPrice`, `totalPrice` (the truth for the line), `regularUnitPrice`, `dealType` (`SALE` or `QUANTITY`),
  `dealName`. A quantity deal counts units across lines of the same product (all options), so lines are priced together.
- `autoDiscountAmount` / `autoDiscountName`: what sales and quantity deals already took off (inside `subtotal`;
  informational, **not** subtracted again).
- `discountAmount`: the promo code's saving **or** spend and save's, never both. New `spendDealName` (nullable) names
  the deal when it is spend and save's; `promoCodeId` is set only when the code won.
- A code that loses to spend and save is not stored and **not counted as used**; the order is not refused.
- Refusals: an unknown or unusable code still answers 400 with the same message as before; a code on an order with
  no full-price item answers 400 `"This promo code does not apply to sale items"`; a total that no longer matches
  (for example the shopper saw the code applied and spend and save has since beaten it) answers the usual
  `"Price mismatch detected…"`.

### Account cart (`GET /cart`, and every answer that returns the cart)

Each line now carries `effectivePrice` (today's unit price), `regularPrice`, `dealType`, `dealName`, `dealEndsAt`,
`nextTier`, and `itemTotal` is the deal-priced line total. `summary` has `subtotal` (goods after item prices),
`itemSavings`, and `spend: { applied, hint }`. Spend and save is shown beside the subtotal, not taken off it; the
quote (with a delivery method and code) gives the full total. With every switch off `effectivePrice` equals the
catalogue price and the new fields are null.

### Wishlist (`GET /me/wishlist`)

Items carry the same four sale fields as product cards (`regularPrice`, `salePrice`, `saleEndsAt`, `dealName`) and
`variantOptions.fromSalePrice` once a sale lowers an option. Quantity deals and spend and save need a cart and are
not shown here.

### Saved checkout on resume (`GET /orders/draft/:token`)

`revalidated.items[]` now carry `regularUnitPrice`, `dealType`, `dealName`, `dealEndsAt`, and every price is today's.
`revalidated` has `discountAmount` (the code's or spend and save's) and `spendDealName`. `changes[]` gets a
`promo` entry when the saved code is no longer valid, no longer applies to sale items, or lost to spend and save
(with the reason in `message`). Before this phase a resumed checkout ignored sales entirely.

### Manual orders (`POST /admin/orders`)

- Lines staff did not price by hand are prefilled with the live item deals (sale or quantity), through the same
  engine, and store `regularUnitPrice`, `dealType`, `dealName`; the order stores `autoDiscountAmount` / `autoDiscountName`.
- A line with an admin `unitPrice` keeps that price, takes **no part** in the deals (it neither counts toward a
  quantity minimum nor toward spend and save) and stores `listUnitPrice` = what the system would have charged it
  (staff-only, as before).
- Spend and save applies by itself (a moderator needs no permission: it is not an override), **unless** an admin enters
  a bigger manual discount. Only the bigger applies; a tie goes to spend and save. When spend and save wins,
  `discountAmount` is its saving, `spendDealName` is set and `discountReason` becomes `"Spend and save: <name>"`
  (any smaller manual reason is replaced, since that discount was not used). When the manual discount wins it is
  stored as before.
- The 409 for a wrong `expectedTotal` still carries the recalculated total; `POST /admin/orders/quote` gives it up front.

### Public reads

- **Product page** (`GET /products/:id`, `GET /products/slug/:slug`): new `quantityDeals`, `[]` when the switch is
  off or no live deal reaches the product. Each entry: `{ id, name, scope, endsAt, tiers: [{ minQuantity, type,
  value, unitPrice, variantUnitPrices? }] }`. `unitPrice` is the price at that tier on the product's own price (null
  where the tier would take it to zero); `variantUnitPrices` (by option id) is present for products with options.
  Decided on every read, never stored in a cached answer.
- **`GET /spend-deals`**: the live spend-and-save terms, smallest minimum first: `{ spendDeals: [{ id, name,
  minimum, discountType, value, maximum, endsAt }] }`. Empty while the switch is off. Public, cached with the
  public-response cache (cleared on any admin write and at every deal boundary).

### Signing lists

`/spend-deals` is a public read like `/campaigns` and `/sales`: none of them is in `SERVICE_GET_PREFIXES` yet. When
the storefront starts reading them as a service (FE 3 / FE 4) add them to the list in **both** repos, in the same order
(`internal-signature.middleware.ts` here, `ibd-frontend/lib/internal-signing.ts` there). `POST /orders/quote` needs
the normal visitor signature like any other order call.

### Migration

`20261202180000_order_spend_deal_name`: `orders.spend_deal_name TEXT`, nullable, additive. Apply before deploying the
code (the order insert writes the column).


## BE 4a — kits: admin API, availability, public reads (added 2026-12-02)

A **kit** is a fixed set of products sold at one set price. Switch: **Admin → Features → Kits** (`kits`, default off).
Live rule (§3): the Kits switch AND the kit's own switch AND not archived AND inside its window (both ends optional;
start included, end excluded) AND its campaign live.

### Part rules (checked on every save)

| Product | Part must be |
|---|---|
| no options | a plain part: no `variantId`, no `shopperChoosesOption` |
| has active options | **fixed** to one active option of that product (`variantId`), or `shopperChoosesOption: true` (needs at least one active option); never both (422) |

A product appears once per kit (422). 1–20 parts, quantity 1–100 per part, price above 0, at most 5 https images.
Failures from the database are 400 (`Product … was not found`, `… has options: fix one option …`); body-shape failures are 422.

### Admin (staff with the admin role; customer 403, no token 401)

| Method and path | Body | Answer |
|---|---|---|
| `GET /admin/kits` | | `{ kits: AdminKit[] }`, newest first |
| `POST /admin/kits` | `{ name, slug, price, items[], description?, images?, startsAt?, endsAt?, isActive?, campaignId? }` | 201 `{ kit }` |
| `POST /admin/kits/preview` | same as create | 200 `{ preview }`: figures only, nothing saved; part problems come back as warnings |
| `GET /admin/kits/:id` | | `{ kit }` or 404 |
| `PUT /admin/kits/:id` | any create field; `items` replaces all parts | `{ kit }` |
| `PATCH /admin/kits/:id/switch` | `{ isActive }` | `{ kit }` |
| `DELETE /admin/kits/:id` | | archives (off + `archivedAt`), never deletes |
| `POST /admin/kits/:id/copy` | `{ name, slug }` | 201 `{ kit }`: switched off, no campaign, parts and images copied |

A used kit is archived, never deleted. A slug already taken is **409** on create, edit and copy. A window outside the
campaign's, or an unknown campaign, is 400.

`AdminKit` carries the stored fields plus the figures below.

| Field | Meaning |
|---|---|
| `parts[]` | each: `productId`, `productName`, `quantity`, `shopperChoosesOption`, `variantId`/`variantName` (fixed), `options[]` (chosen parts), `regularUnitPrice`, `bestUnitPrice`, `stock`, `available`, `optionsDiffer` |
| `regularTotal` | parts at regular price × quantity |
| `singleUnitTotal` | parts at today's best single-unit price (a live sale applied, quantity deals not; the cheapest active option for a chosen part) |
| `saving` | `singleUnitTotal` − kit price, **only above 0**, otherwise `null` |
| `availableQuantity` | whole kits the stock allows: the tightest part (a chosen part counts its best option); 0 when a product is switched off |
| `available` | every part active and holding at least one kit's worth |
| `warnings[]` | saving at or below zero, options at different prices, a product off or out of stock, the Kits switch off |

### Public (cached; nothing while the Kits switch is off)

| Method and path | Answer |
|---|---|
| `GET /kits` | `{ kits: PublicKit[] }` live kits only |
| `GET /kits/slug/:slug` | `{ kit: PublicKit }`, 404 when not live |

`PublicKit` has only: `id, name, slug, description, images, price, endsAt, available, availableQuantity, saving,
singleUnitTotal, parts[]`. `images` falls back to the first image of each part when the kit has none. A chosen part lists
`options[]` as `{ id, name, attributes, inStock }` (`inStock`: that option holds this kit's quantity of the part). No stock
numbers or regular prices of single parts are exposed.

### Other changes in 4a

- The boundary scheduler now includes kit starts and ends (an empty start or end is simply no boundary).
- Public campaigns (`GET /campaigns`, `GET /campaigns/slug/:slug`) answer while **any** of the four deal switches is on
  (before: only Timed sales).
- Migration `20261202220000_kits_cart_and_order_lines` (additive): `kits.images TEXT[]`, `order_items.kit_id / kit_name /
  kit_group_id` + index, table `cart_kits` (unique per cart, kit and choices).

## BE 4b — kits in the quote, cart, orders, saved checkouts, manual orders, emails (added 2026-12-02)

### The kit request

`{ kitId, quantity (1–10), choices? }`: `quantity` kits sharing one set of `choices`, an object of **part id → option id**
for each part the shopper chooses. To pick differently, send the kit again as another line. Part ids are in the kit
answers (`parts[].id`).

A kit is orderable when it is live (§3), every choice is made and valid, every part is active and the stock covers
`quantity` kits. Reasons (`issues[].reason`): `KIT_UNAVAILABLE`, `PRODUCT_UNAVAILABLE`, `OPTION_REQUIRED`,
`OPTION_UNAVAILABLE`, `OUT_OF_STOCK`.

### Pricing rules

- The kit price is fixed: the same for every choice. A kit line costs kit price × quantity.
- A kit is **never full price**: no sale, quantity deal, spend and save or promo code works on it, and its units never
  count toward a quantity deal. Its price **does** count in the goods total, so the free-delivery threshold sees it.
  A promo code with only kits in the cart answers `invalid` ("… does not apply to sale items or kits").
- Kits cannot be gift wrapped and cannot be hand-priced on a manual order.

### `POST /orders/quote` (and staff `POST /admin/orders/quote`)

`kits: [{ kitId, quantity, choices? }]` (max 20 lines; 422 for a bad shape). The answer's `kits[]` (same shape as the
cart's): `index, kitId, name, slug, quantity, kitPrice, lineTotal, regularTotal, saving, images, endsAt, available,
issues[], parts[]` (`partId, productId, variantId, name, variantName, quantity` across all kits, `inStock`).
A kit that cannot be resolved (gone, choice missing) is **left out of the totals** and reported; short stock is reported
but still priced, like an item. The quote still answers 200.

### Account cart

| Method and path | Body | Notes |
|---|---|---|
| `POST /cart/kits` | `{ kitId, quantity?, choices? }` | the same kit with the same choices is one line (quantity adds up, at most 10; 400 past it); the kit must be orderable; answers the cart |
| `PUT /cart/kits/:cartKitId` | `{ quantity }` | 1–10; stock checked; 404 for another customer's line |
| `DELETE /cart/kits/:cartKitId` | | works even when the kit has gone off sale |

`GET /cart` (and every answer returning the cart) now has `kits[]` (the quote's kit shape plus `id` and `choices`) and
`summary.kitsTotal`; `summary.totalItems` counts kits; `GET /cart/count` counts a kit line once; `DELETE /cart` clears
kits too. A kit that went off sale stays listed with its `issues`, left out of the total, so the shopper can remove it.

### Orders (`POST /orders`)

A guest sends `kits` in the body (alongside or instead of `items`); a signed-in customer's kits come from the cart. Any
kit that is not orderable refuses the whole order (400) and changes nothing (the cart is kept). In the order:

- **One line per part**, all sharing a `kitGroupId`; each carries `kitId`, `kitName`, `kitQuantity`, `dealType: "KIT"`,
  `dealName` (the kit name) and `regularUnitPrice`. `quantity` is the units across all kits.
- The kit price is split over the parts in proportion to their regular prices **to the paisa** (largest remainder), so the
  lines add up to the kit price exactly. For these lines **`totalPrice` is the truth**; `unitPrice` is the share per unit,
  rounded for display.
- Stock is taken per part (and per chosen option) with the same atomic check as any item; a failure rolls the whole order
  back. Cancelling or the abandoned-payment sweep restocks every part (the lines are ordinary lines).
- `kitId` / `kitName` are copies, not a link (a used kit is archived, never deleted).

### Saved checkout

`POST` of a draft accepts `kits` (a checkout needs at least one item **or** kit; 422 otherwise); a kit that is not on sale
is refused (400); choices and stock are checked again on resume. Resume returns `draftOrder.kits` and `revalidated.kits[]`,
prices them today, and reports a kit that has gone as `changes[]` of `type: "kit"` (with `kitId` and `message`). The
account "continue your checkout" count includes kits. The abandoned-checkout email (job and the guest "send me the link")
lists a kit as **one line at its set price** (`draftEmailItems`).

### Manual orders

`kits` on `POST /admin/orders` (moderators too: no price field exists for a kit). Kits add to the goods total and are left
out of spend and save; a manual discount works as before. A kit that is gone or short of stock is 400.

### Emails

Every order email that lists items (customer receipt, admin notice, bank-transfer pending, manual-order notices) shows a
kit **once**: the kit name, how many kits, the parts as the second line ("Notebook × 2, Bag (Red) × 1"), and the kit price.
One helper (`collapseKitLines`, `kit-email.ts`) does this for all of them; admin order screens still get the real part
lines from the order API.

### Migration

`20261202230000_kit_quantity_and_draft_kits` (additive): `order_items.kit_quantity INTEGER`, `draft_orders.kits JSONB`.
Apply both new migrations before deploying the code.


---

## FE 3 additions: campaign page reads and hero upload (2026-12-02)

Spec: frontend `054-timed-discounts-and-campaigns.md` (FE 3). All three public reads are empty or 404 while **all four** deal switches are off (a campaign page can carry any deal type), and the first two are on the storefront's service list (`SERVICE_GET_PREFIXES` has `/campaigns`).

### Changed: `GET /campaigns/slug/:slug`

Now also answers for an **ended** campaign (switched on, not archived, started, end passed), so its page can stay up. Every public campaign now carries `"status": "live" | "ended"`. A campaign that has not started, is switched off or archived is still `404`. The slug is matched in lower case. `GET /campaigns` (the homepage banner list) is unchanged: live campaigns only, each with `status: "live"`.

### `GET /campaigns/slugs`

Every address the storefront may serve, live and ended: `{ "campaigns": [ { "slug": "back-to-school", "status": "live", "endsAt": "2026-04-16T00:00:00.000Z" } ] }`, ordered by slug. Two small columns; cached with the public cache. The storefront checks an address against it before asking for anything else, so unknown URLs cost no campaign or product call.

### `GET /campaigns/slug/:slug/products?page=&limit=&sortBy=`

The products a **live** campaign puts on sale, priced like every other list (`regularPrice`, `salePrice`, `saleEndsAt`, `dealName`, option "From" price). Set = the targets of the campaign's live sales (products, categories with their subcategories, brands; an inactive brand does not count). `limit` 1–48 (default 24), `sortBy` `price_asc` | `price_desc` | `newest` (anything else is ignored). Returns `{ products, pagination }`; an **ended** campaign or one with no live sale returns an empty page (`200`), an unknown, future, off or archived one `404`. The product list is the same cached query as `GET /products` with the set added to its cache key, and sale pricing is added fresh on every read.

### `POST /admin/campaigns/hero-image` (admin only)

Multipart, one file in the field `image` (JPEG, PNG or WebP, up to 10 MB). Uploads to Cloudinary (folder `ibd/campaigns`, longest side kept up to 2400 px, no AI analysis) and returns `201 { "url", "width", "height" }`. Nothing is saved on a campaign: the form stores the address in `heroImage` like a typed one. `400` for no file or a wrong type, `401` signed out, `403` not an admin.

Code: `listCampaignSlugsPublic`, `getCampaignProductScope` and `getCampaignBySlug` in `campaign.service.ts`; `getProductsOptimized(query, scope?)` takes the extra product filter (not a public query parameter).

## FE 4c additions: guest tracking answer (2026-12-03)

`POST /orders/track` (email + order number) used to return only goods subtotal, gift wrap and total, so a tracked order with paid delivery or a discount did not add up on screen. It now also returns (all additive; a customer never receives staff-only fields such as `discountReason` or `listUnitPrice`):

| Field | Meaning |
|---|---|
| `shippingCost`, `tax` | stored delivery cost and tax (`total = subtotal + shippingCost + tax − discountAmount + giftWrapTotal`) |
| `discountAmount` | promo code, spend and save, or a staff discount |
| `autoDiscountAmount`, `autoDiscountName` | what sales and quantity deals took off: **inside** `subtotal`, information only |
| `spendDealName` | set when `discountAmount` is a spend and save deal's saving |
| per line: `regularUnitPrice`, `dealType`, `dealName` | the deal behind the line's price |
| per line: `kitName`, `kitGroupId`, `kitQuantity` | kit parts share a `kitGroupId`; `totalPrice` is the truth for a part |

Test: `tests/unit/order-tracking.test.ts` ("carries the price parts, so the lines add up to the total"). The account's order list and detail answers already carried all of these.

## FE 5a addition: kit picture upload (2026-12-03)

Spec: frontend `054-timed-discounts-and-campaigns.md` (FE 5a). BE decision 1 says a kit has its own pictures "uploaded like the campaign hero", but only the campaign hero had an upload call. This adds the matching one.

### `POST /admin/kits/image` (admin only)

Multipart, one file in the field `image` (JPEG, PNG or WebP, up to 10 MB). Uploads to Cloudinary (folder `ibd/kits`, longest side kept up to 1200 px, no AI analysis) and returns `201 { "url", "width", "height" }`. Nothing is saved on a kit: the form puts the address in the kit's `images` list (up to 5 `https://` addresses, checked on create and edit). `400` for no file or a wrong type, `401` signed out, `403` not an admin. Declared before `/kits/:id` so `image` is never read as an id.

Code: `uploadKitImage` in `kit.controller.ts`; route in `admin.routes.ts`. Tests: `tests/integration/kit-image-upload.db.test.ts` (Cloudinary replaced by a fake: admin gets the address and the service is called with folder `kits`, no file, wrong type, shopper and signed-out refused) and the route inventory in `tests/unit/route-access.test.ts`.

## FE 5b additions: kit shopping (2026-12-03)

Spec: frontend `054-timed-discounts-and-campaigns.md` (FE 5b).

- **`/kits` is a signed service read.** `SERVICE_GET_PREFIXES` (this repo's `internal-signature.middleware.ts` and the storefront's `lib/internal-signing.ts`, same order) now ends `…, "/campaigns", "/kits"`. The storefront reads `GET /kits` as `service:web` with a static signature, cached with its catalogue tag. Tests: `tests/unit/internal-signature.test.ts` (`/api/v1/kits`, `/api/v1/kits/slug/study-starter`); the storefront's list is pinned in `tests/unit/internal-signing.test.ts`.
- **A kit line's `images` fall back to the products' pictures.** In the quote's `kits[]` and the account cart's `kits[]` (both come from `resolveKits`), `images` was the kit's own list, so a kit with none had a blank picture in the cart, while `GET /kits` already fell back to the first picture of each product. `resolveKits` now reads each product's first picture (`displayOrder` ascending) and uses them, in part order, when the kit has no pictures of its own. A kit's own pictures still win. No new field, no schema change. Test: `tests/integration/kits-orders.db.test.ts` QK12.

## FE 5c addition: the campaign a kit belongs to (2026-12-03)

Spec: frontend `054-timed-discounts-and-campaigns.md` (FE 5c).

- **`campaignSlug` on the public kit.** `GET /kits` and `GET /kits/slug/:slug` now return `campaignSlug` (string, the address of the campaign page the kit belongs to, or `null` for a kit outside any campaign). The storefront uses it to show a campaign's kits on `/<slug>` from the one cached kit list instead of a second call per page. Nothing else about the public kit changed (still no stock figures); no schema change. Code: `LiveKitRow` and `toPublicKit` in `kit.service.ts` (the live read now also selects the campaign's `slug`). Tests: `kits-api.db.test.ts` KU4 (field list) and KU4b.
- **No change to `POST /admin/orders/quote` or to manual orders.** The manual-order screen now calls the staff quote (frontend FE 5c) with the item lines staff did not hand-price plus kits, and no delivery method. It works out delivery on all lines, hand-priced ones included, and sends `POST /admin/orders` with the staff discount only (never spend and save's saving, which the server applies itself and records with the deal name). Confirmed against the real endpoint with three local orders (deals + kit, hand-priced line + smaller staff discount, kit only): each accepted at the form's total.
