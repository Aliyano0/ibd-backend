# 063: Test cases, delivery prices by region

Run 2026-12-14 on a local database. Files: `tests/unit/delivery-regions.test.ts`, `tests/integration/delivery-regions.db.test.ts`.

| # | Case | Result |
|---|---|---|
| R1 | 26 spellings of province and city, Karachi against the rest of Sindh, unreadable values | ✅ |
| R2 | Karachi keeps the method's own price: below, at and above its threshold, and with none | ✅ |
| R3 | Other regions: no free delivery until an amount is set, then below and at it | ✅ |
| R4 | Not offered (no rate, inactive rate, Karachi only, not in Karachi, inactive method): refused, never another price | ✅ |
| P1 | All eight regions: quote, web order, manual order and saved checkout give one charge; cash on delivery accepted; region stored | ✅ |
| P2 | Overnight works in Karachi and is refused in each other region on all four paths | ✅ |
| P3 | No readable province: quote and saved checkout carry no charge; web and manual orders are refused | ✅ |
| P4 | An admin's own fee on a manual order is kept, with the region's charge recorded beside it | ✅ |
| P5 | Switch off: the address plays no part; region stays empty | ✅ |
| A1 | Rates: customer and moderator 403, admin 200, new charge used at once | ✅ |
| A2 | Rates for a Karachi-only method, for Karachi, unknown or repeated regions, bad amounts: refused | ✅ |
| A3 | Switch on: removing a region's last method is refused and undone (rates and switching the method off) | ✅ |
| A4 | Public list: the switch, the new fields, active rates only | ✅ |
| W1 | Web-order pins: only the new fields differ | ✅ |
| L1 | Live: one quote per region after the owner's prices are in | ⬜ rollout |
