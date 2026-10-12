# Test cases — short order numbers (spec 046)

## Automated (Jest) — all passing
| # | Case | File |
|---|---|---|
| A1 | Generated codes match `IBD-[A-HJ-NP-Z]{2}\d{3}` (500 draws) | `order-number.test.ts` |
| A2 | Letters I and O never appear (2,000 draws); alphabet is 24 letters | same |
| A3 | Codes are random, not a counter (200 draws → >190 distinct) | same |
| A4 | `normalizeDisplayNumber` accepts `IBD-QK418`, `ibd-qk418`, `#qk418`, `QK 418`, `IBDQK418` | same |
| A5 | …rejects short/long/with I-O/with digit-in-letters/cuid/injection strings | same |
| A6 | Collision handling: redraws when taken (3 attempts); throws after the limit | same |
| A7 | `humanOrderNumber` prefers the short number, falls back to the old reference | same |
| T1 | Track: short number in 4 typed forms → lookup by `displayNumber` | `order-tracking.test.ts` |
| T2 | Track: long reference still works (legacy) | same |
| T3 | Track: email always required, case-insensitive, guest or account email | same |
| T4 | Track: miss → one identical error for number / email / garbage / legacy | same |
| T5 | Track: response has both numbers, no `adminNotes`/`payment` | same |
| L1 | Per-email limiter: 11th **failed** lookup → 429 (case-insensitive email); other emails unaffected | `order-tracking-limiter.test.ts` |
| L2 | Per-email limiter: 15 successful lookups never blocked | same |
| E1 | Delivered email subject shows `IBD-QK418`, not the long reference | `order-email-number.test.ts` |
| E2 | Payment-failed email subject shows the short number | same |
| E3 | Old order (no short number) falls back to the long reference | same |

## Manual / database (dev DB, 2026-10-11)
| # | Case | Result |
|---|---|---|
| M1 | Migration backfill: 59 existing orders → 59 distinct codes, all valid format | ✅ |
| M2 | Migration is re-runnable after a failure (rolled back cleanly, `migrate resolve --rolled-back`, redeploy) | ✅ |
| M3 | Track via the live API with an existing order: short number + email (any case) | ✅ (service call; the HTTP path hit the per-IP limiter during testing, which is the intended behaviour) |
| M4 | Place a guest COD order in the browser → success screen shows `IBD-…`; admin list shows it; Track Order finds it | see frontend test cases |
| M5 | Production: after `migrate deploy`, every old order has a code; an old email link still tracks | owner / go-live |
