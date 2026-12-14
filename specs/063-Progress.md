# 063: Progress, delivery prices by province and region

Spec: [063-delivery-prices-by-region.md](./063-delivery-prices-by-region.md)

| Phase | Scope | Status | Date | Notes |
|---|---|---|---|---|
| 0. Plan | Current state, design, phases, owner decisions | ✅ decisions complete | 2026-12-05 | All Pakistan; per-region charge and time edited in the dashboard; free delivery on Karachi's existing threshold, optional and empty elsewhere; Overnight Karachi only; COD everywhere; no blocking meanwhile. No open questions; waiting for "start" |
| 1. One price rule | Merge the copies, no change in behaviour | ✅ built | 2026-12-14 | `priceDelivery` (`delivery-pricing.ts`) replaces `resolveShippingCost`, the saved-checkout copy and the unused `calculateShippingCost` |
| 2. Regions and rates | Backend feature, switch off | ✅ built | 2026-12-14 | Migration `20261214120000_delivery_regions` (additive); API and test-case files written |
| 3. Storefront: admin | Rates screen | ✅ built | 2026-12-14 | See storefront 060-Progress |
| 4. Storefront: shoppers | Checkout, cart, saved checkout, addresses, manual orders | ✅ built | 2026-12-14 | Same |
| 5. Storefront: wording | Banner, FAQ, shipping page, product pages | ✅ built | 2026-12-14 | Same |
| 6. Rollout | Deploy, enter prices, switch on | 🟡 released, switch off | 2026-12-14 | Backend 0982506 (migration applied, Space running), storefront c2feec6. Left: steps 2-4 below, waiting for the owner's charges and times |

## Checks (2026-12-14)

- Full suite on the local test database: 2,473 tests. Three failed first, all in `web-order-pins.db`, because the stored
  order has the new fields (`shippingRegion`, `karachiOnly`, `offeredInKarachi`); the snapshots were updated and that suite
  passes. No existing value changed in them.
- Migration applied to two local databases, no drift from the schema. Type check, lint and format clean.
- Dev database: not migrated.

## Rollout (phase 6)

1. Release the backend (migration included), then the storefront. The switch is off, so prices do not change. The
   "Select province" prompt and the rural note show at once.
2. Owner: Admin -> Shipping -> "Delivery charges by region": enter charge and time for the seven regions, save.
3. Turn the switch on. It stays blocked, naming the missing regions, until every region has a method.
4. Check one quote per region at checkout, without placing orders.
