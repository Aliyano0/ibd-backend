# 062 — Test cases: email sending rework

Spec: [062-email-sending-rework.md](./062-email-sending-rework.md). Added to as each phase is built.

## Phase 1: the Brevo client (2026-12-05)

Automated: `tests/unit/brevo-client.test.ts`, `email-test-guard.test.ts`, `inquiry-email.test.ts`,
`brevo-webhook-payload.test.ts`. `fetch` is a stub: nothing was sent.

| # | Case | Result |
|---|---|---|
| 1 | The request carries the key, sender, recipient, subject, HTML, optional text, reply address, tag and a UUID idempotency key | ✅ |
| 2 | No `BREVO_API_KEY`: nothing is sent; the email is recorded as `FAILED` with the reason | ✅ |
| 3 | `429` or `503` with a short wait: one retry with the same idempotency key | ✅ |
| 4 | Second refusal: gives up. A wait over 5 s: no retry | ✅ |
| 5 | `duplicate_parameter` on the retry: counted as sent | ✅ |
| 6 | Timeout: no retry | ✅ |
| 7 | A refusal records status and code; Brevo's message is not logged | ✅ |
| 8 | Five server errors in a row stop calls for a minute; `4xx` refusals do not | ✅ |
| 9 | Customer emails carry the reply address, emails to the shop do not | ✅ |
| 10 | The webhook finds the email log whether the message id arrives with or without brackets | ✅ |
| 11 | A test that reaches `api.brevo.com` is refused and fails | ✅ (guard checked directly) |
| 12 | One real send to the shop inbox (owner's go-ahead, 2026-12-05 02:34 PKT): Brevo accepted HTML and plain text together, returned the message id in angle brackets, and reports it `delivered` | ✅ |
| 12a | The owner received it and Reply works; the live webhook processed its event, message id in angle brackets | ✅ (2026-12-05) |

## Phase 2: theme and helpers (2026-12-05)

Automated: `tests/unit/email-theme.test.ts` (22). Browser: the three sample emails from `npm run email:preview`.

| # | Case | Result |
|---|---|---|
| 14 | Every value is escaped, `<`, quotes and `{` included, in text, attributes, items, tracking and footer note | ✅ |
| 15 | Only web, mail and phone addresses become links; tracking links need https | ✅ |
| 16 | Samples have no `<style>` block and no `{{`, and are under 100 KB | ✅ |
| 17 | One image, the logo, over https with alt text; footer has hours, WhatsApp button and help links | ✅ |
| 18 | The plain-text version reads in order, keeps addresses of links, drops the preheader and the "button not working" line | ✅ |
| 19 | Text colours reach 4.5:1 on their backgrounds (14 pairs) | ✅ |
| 20 | Samples fit 320, 375 and 700 px wide with no sideways scrolling; logo loads (Chromium) | ✅ |
| 21 | The built (`dist`) email modules load the theme file and render | ✅ |
| 22 | The sample order confirmation sent to the shop inbox (owner's go-ahead, 2026-12-05, made-up order, marked as a sample): Brevo reports it delivered and opened; the owner: "looks good", then asked for the "Delivering in Karachi" bar to go | ✅ |
| 23 | Without the bar the email starts at the logo (samples at 320, 375 and 700 px, and the plain text) | ✅ |

Not tested: Gmail, iOS Mail and Outlook (phase 6, real sends).

## Phase 3: customer emails (2026-12-05)

Emails were produced by real actions on a local copy of the database (signup, orders, shipping, payment checks, saved
checkouts, scheduled jobs), with every Brevo call written to disk instead of sent. Links were followed in a headless
browser on a local production build of the storefront, outside requests blocked. Card payment emails were triggered
through the notification service, as online payment is switched off.

| # | Case | Status |
|---|---|---|
| 24 | Each of the 13 emails keeps its subject and details (old and new compared with the same data) | ✅ |
| 25 | 17 emails from real flows: totals rows equal the order in the database and add up, discount included; short order number everywhere, long reference nowhere; chosen option and its price; reply address set; plain text present | ✅ |
| 26 | Verification link verifies the account and the welcome email follows | ✅ |
| 27 | Password reset link accepts a new password, which then signs in | ✅ |
| 28 | Guest tracking links fill in the order number; with the email, the order shows the right status and the email's total | ✅ |
| 29 | A rejected website transfer's page offers a new receipt upload | ✅ |
| 30 | Account link asks a signed-out customer to log in, then shows the order | ✅ |
| 31 | Review link opens the form with the ordered products | ✅ |
| 32 | Both saved-checkout links restore the items; the page shows the email's total | ✅ |
| 33 | Home, products, tracking, shipping and Contact links open the right page; social, phone, email and WhatsApp match the website | ✅ |
| 34 | All 19 emails from real flows (account receipt and welcome included) fit 320, 375 and 700 px | ✅ |
| 35 | Unit: `email-templates.test.ts` (escaping, links, figures, wording, Karachi date), `abandoned-cart-greeting.test.ts` | ✅ |
| 36 | Database: `email-facts.db.test.ts` (saved checkout equals the resume page; delivered email's number) | ✅ |
| 37 | Gmail, iPhone and Outlook inboxes for the new customer emails | owner, phase 6 |
| 38 | Online payment retry on a real card order | when XPay goes live |

## Phase 4: staff and ops emails (2026-12-05)

Same method as phase 3: real actions on a local copy with Brevo trapped; links followed on a local production build of
the storefront. The amount-mismatch alert, report, alert and digest were triggered through their services and jobs
(online payment and monitoring are switched off).

| # | Case | Status |
|---|---|---|
| 39 | 11 internal emails produced: website cash order, receipt to check, verified transfer, three manual orders, bulk-order form, amount mismatch, reconciliation report, system alert, digest | ✅ |
| 40 | Order notices: rows equal the order in the database and add up; "collect" only on cash; gift message present; long reference never shown | ✅ |
| 41 | Customer-typed and provider text appears as text; no reply address; short internal footer | ✅ |
| 42 | An order link opens that order, also when older than the 100 the list loads; signed out it asks for login first; customers are refused, moderators allowed | ✅ |
| 43 | The old `/admin/orders/<id>` address redirects; `/admin/orders/new` does not; a path-like value is ignored; an unknown one finds nothing | ✅ |
| 44 | Payment verification and dashboard links open and fit 375 px | ✅ |
| 45 | All 11 fit 320, 375 and 700 px (the reconciliation report was too wide on a phone at first: long metric names; fixed) | ✅ |
| 46 | Unit: `email-staff.test.ts`, the Karachi date in `xpay-reconcile-report.test.ts` | ✅ |
| 47 | Real inboxes for the internal emails; the signed receipt picture from real Cloudinary | owner, phase 6 |

## Phase 5: clean-up (2026-12-05)

| # | Case | Status |
|---|---|---|
| 48 | The three packages are gone from `package.json`, the lockfile and `node_modules`; nothing else changed in the lockfile | ✅ |
| 49 | Format, typecheck, build, lint and the full test suite pass without them | ✅ 125 suites, 2,268 tests; `npm audit --audit-level=high` passes, with the same 20 moderate findings as before |
| 50 | Production Docker image: builds from the lockfile, starts with a local database, health check 200 | ✅ |
| 51 | In that image, registering sends nothing without a key and logs the verification email | ✅ |
| 52 | `tsc` memory and file count recorded before and after (spec §5) | ✅ |

## Phase 6: owner review (2026-12-05)

| # | Case | Status |
|---|---|---|
| 53 | 22 samples (14 customer, 8 shop, including the reconciliation report and the monitoring digest from their own builders): no page overflow at 320, 375 and 700 px before sending | ✅ |
| 54 | All 22 sent through Brevo to the shop inbox, each accepted with its own message id; plain text included, reply address on customer ones | ✅ |
| 55 | The owner's review in the inbox (Gmail web and phone, and other mail apps if used) | owner |
| 56 | After the deploy: one real order, a day of `email_logs` and webhook lines, then the settings in spec §5.1 deleted | 🔶 live guest order placed by the owner on 2026-12-05: the customer email works, the shop email arrived and "Open the order" led to `/admin/orders`. A day of watching and the deletion are still to do |

## Changes after the owner's review (2026-12-05)

| # | Case | Status |
|---|---|---|
| 57 | Header: navy band holding the existing logo; no sideways scroll at 375 px, light and Chromium's automatic dark mode | ✅ (simulation) |
| 58 | One real sample with this header sent to the shop inbox; the owner chose to keep this logo for now. Other mail apps in dark mode | ✅ sent and accepted by the owner; others not checked |
| 59 | Local rejected bank transfers: tracking says upload allowed for the website order and not for the shop-taken one; the source is not in the answer | ✅ |
| 60 | Upload call: accepted for the website order, refused (400) for the shop-taken one, whose status stays rejected | ✅ |
| 61 | Tracking page at 375, 768 and 1280 px: shop-taken order has no upload button, a WhatsApp link naming the order; website order still opens the upload window | ✅ |
| 62 | Unit: `receipt-reupload.test.ts`, `order-tracking.test.ts`, the header in `email-theme.test.ts` | ✅ |

## Still to run

| # | Case | Status |
|---|---|---|
| 13 | The webhook updates that email's `EmailLog` row (delivered, opened) | after deploy: needs Brevo to reach the backend |
