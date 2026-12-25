# 072 — Test cases: review links made by staff

Run 2026-12-25 against a local throwaway Postgres: ✅ all, full suite 2,586/2,586 (146 suites). Storefront cases: FE 074.

`tests/integration/review-links.db.test.ts`
| # | Case |
|---|---|
| L1 | A moderator makes a 30-day link for a delivered order without an email; only the hash is stored; review verified and waiting |
| L2 | Refused: not delivered, refunded, nothing on sale, unknown order, everything reviewed |
| L3 | A new link ends the old one; reviews already sent stay closed |
| L4 | Three at once leave one working link and one row |
| L5 | A planned email is replaced and not sent |
| L6 | A refund ends the link, for looking and sending |
| Q1 | Quick link: stock, orders and rating unchanged until approval; review marked verified |
| Q2 | Wrong name, none, repeated, more than 20, hidden or unknown products |
| G1 | State through a link's life; never holds the link or its hash |
| G2 | A product reviewed from the account counts as reviewed |
| G3 | List: staff links only, newest first |
| N1 | Names never from the email; empty, one-letter and HTML names |
| C1 | Cancel: at once, twice is fine, a moderator not for quick links |
| C2 | Clean-up: only unused quick links ended over 90 days ago |
| A1 | No sign-in, customer, moderator and admin on all five routes |
| M1 | Source and maker in the approval list, not in public answers; a later link is not credited with an earlier review |

`tests/integration/review-link-email-race.db.test.ts`: the email fails while staff make a link (the link stays); it fails
without one (the row is free for another day).
Also: `route-access`, `public-cache` (review routes keep the cache). Emailed links: `review-invites.db`, `review-invite-api.db`
unchanged and passing.

After the release (owner): make a link for one real delivered order, open it on a phone, cancel it.
