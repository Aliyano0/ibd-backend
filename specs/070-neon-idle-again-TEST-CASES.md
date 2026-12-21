# 070 — Test cases: the database must be able to sleep

✅ pass · ⬜ not run yet

| # | Case | Result |
|---|---|---|
| NI-1 | The three sweeps are registered on the 10- and 15-minute schedules | ✅ |
| NI-2 | One check after a start, then no query for the next 14 ticks without XPay work | ✅ (fails on the old wiring) |
| NI-3 | Still checks at 00:00, 06:00, 12:00 and 18:00 | ✅ (fails on the old wiring) |
| NI-4 | XPay work brings back every tick | ✅ |
| NI-5 | A price saved in the admin shows at once on `/products`, a category and the product page | ✅ in the browser, local database |
| NI-6 | Production: compute idle for most of an hour without visitors | ⬜ after the release |
