# 062 — Email sending rework: Brevo API and one shared email theme

**Status:** plan (2026-12-03); owner decisions taken 2026-12-05 (§7). Phases 1 and 2 built on branch
`feat/email-rework`, not deployed (see 062-Progress). Builds on the July 2026 email upgrade (`specs/email-upgrade/`),
which added the token security, rate limits, `EmailLog` and the Brevo webhook; all of that stays.

## 1. Goals

1. **Send through Brevo's API directly**: one `fetch` call instead of the Brevo SDK and the SMTP (Nodemailer) path.
2. **One shared email theme that matches the storefront**: the same colours, fonts, logo, buttons and footer details as
   the site, written once and used by every email.
3. **Safe by default**: every value placed in an email is escaped automatically, so a customer name or gift message
   can never inject markup.
4. Smaller and faster builds (spec 060 §4): the Brevo SDK is today the largest set of type files TypeScript loads.

Not in scope: new emails, marketing emails, changes to when emails are sent.

## 2. Today (measured 2026-12-03)

| Item | Today |
|---|---|
| Templates | `services/email.service.ts`, 2,731 lines, **19 send functions** (plus one alias), **17 complete HTML documents** each with its own `<head>`, styles, header and footer; 6 use a `<style>` block (some email apps drop it). Two more documents in `ops-alert.service.ts` and `jobs/ops-digest.job.ts` |
| Look | Arial, navy `#1a365d` (not the storefront's `#2d3473`), grey boxes, text "Iqbal Book Depot" instead of the logo. Different from the site, and slightly different from one email to the next |
| Escaping | By hand: `escapeHtml(...)` is called 23 times. Any value someone forgets to wrap is placed as raw HTML |
| Sending | `EMAIL_SERVICE` chooses Nodemailer (SMTP, the default) or Brevo. Brevo goes through `@getbrevo/brevo` (19 MB, 815 type files) for one call. `sendTransactionalEmail` and the `BREVO_TEMPLATE_*` settings (templates kept in the Brevo dashboard) are not used by any code |
| Tracking | `EmailLog` row per send; `POST /api/v1/webhooks/brevo` updates it by `messageId` (delivered, opened, clicked, bounced). Unchanged by this spec |
| Test guard | `tests/setup.ts` forces the credential-less path, and `tests/unit/email-test-guard.test.ts` pins it, after a test run once sent 21 real emails |

The 19 emails:

- **Customers (13):** verification, password reset, welcome, order receipt, order awaiting payment check, payment
  approved, payment rejected, order shipped, order delivered, review invite, abandoned cart, card payment failed, card
  payment expired.
- **Shop staff and operations (6, plus 2 documents elsewhere):** new web order, new manual order, payment receipt to
  check, card amount mismatch, XPay reconciliation report (also used as the ops alert), bulk-order inquiry; ops alert
  (`ops-alert.service.ts`) and daily ops digest (`ops-digest.job.ts`).
- Building blocks used inside those emails: gift-wrap line, courier tracking block, pending-verification text, shipped
  email body, kit lines (`kit-email.ts`).

## 3. React Email or plain templates?

Measured 2026-12-03 in a scratch project with `react-email` 6.11.18 (since version 6 the components, `render` and the CLI
are one package), `react` and `react-dom` 19.3.1:

| | React Email | Plain TypeScript templates |
|---|---|---|
| Added to the production image | **74 MB**, 91 packages (React, React DOM, Prettier, Babel, esbuild, Prism, Tailwind engine) | 0 |
| Extra files for TypeScript | about 30 (plus React's types) | 0 |
| Memory | +34 MB after the first render | none |
| Speed | 125 ms for the first email, then about 2 ms each | Plain string building (not measured; no startup cost) |
| Backend changes needed | JSX in `tsconfig.json`, `.tsx` in Jest, ESLint and the build; React as a runtime dependency of an API | none |
| What it gives | Ready components that handle Outlook quirks, a preview server, Tailwind classes in emails | We write about 10 small helpers once (§4.2); preview by a script (§4.4) |

**Verdict: React Email fits** (74 MB in a 2 GB server with 1.5 GB free is not a problem, and it rendered fine), **but
plain templates fit better here.** (Owner, 2026-12-05: take the lightweight approach.) About 20 emails with one look do not need a component framework. React Email would
put React and a bundler into a lean API to save writing about 10 helpers, and its Tailwind support would not read the
storefront's Tailwind 4 theme anyway (the colours would still be copied). Recommended: plain TypeScript templates.

## 4. Design

### 4.1 Sending: `services/email/brevo-client.ts`

- `POST https://api.brevo.com/v3/smtp/email` with the `api-key` header, `sender` (`EMAIL_FROM`, `EMAIL_FROM_NAME`),
  `to`, `subject`, `htmlContent`, optional `replyTo` (the shop address on customer emails, if §7 question 5 goes with A) and `tags` (the email type,
  for Brevo's reports and the webhook).
- Response `messageId` is stored in `EmailLog` as today, with its angle brackets. The live webhook sends it the same
  way (owner's Space log, 2026-12-05); the new code also accepts it without them, as some of Brevo's examples show.
- 10 s timeout (`AbortSignal.timeout`). **One** retry, only for `429` or `503`, only when the wait Brevo asks for is
  5 s or less; never after a timeout. Every email carries `headers.idempotencyKey` (a UUID, remembered by Brevo for
  30 minutes; corrected 2026-12-05, the plan had said Brevo has none), and the retry reuses it, so
  `duplicate_parameter` on the retry means it was already sent. The existing `utils/circuit-breaker.ts` stops calling
  Brevo for a minute after five server or network failures in a row.
- Brevo's error message is kept in `EmailLog` but not logged: it can quote the recipient's address.
- Never throws to the caller (as today: a failed email must not fail an order); it logs and records `FAILED`.
- No API key (development, tests): the email is logged, not sent, exactly like today's credential-less path. The test
  guard changes from "SMTP without a password" to "no Brevo key, and `fetch` to `api.brevo.com` fails the test".
- Plain-text part: both `htmlContent` and `textContent` are optional request fields, and the eventplanner sender
  (read 2026-12-05, reference only) sends both. The client takes an optional `text`; phase 2's templates give it. A real
  send on 2026-12-05 was accepted with both and reported delivered.

### 4.2 Theme and helpers: `services/email/theme.ts`, `services/email/components.ts`

**Theme, taken from the storefront** (`ibd-frontend/app/globals.css`, spec 043 D1–D3, `components/Footer.tsx`,
`lib/business.ts`):

| Token | Value | Used for |
|---|---|---|
| Navy | `#2d3473` | Headings, buttons, links |
| Ink | `#1a1a2e` | Body text |
| Cream | `#f9f8f5` | Page background around the card |
| Navy deep | `#1e2552` | Footer band (like the site footer) |
| Border | `#e5e7eb` | Card and table lines |
| Clay `#b4654a` / clay soft `#f6e9e4` / clay dark `#9c5238` | Sale prices, warnings |
| Sage `#4f7a62` / sage soft `#e6efe9` | Success (payment approved, delivered) |
| Amber `#9a6a26` | Waiting states (payment being checked) |
| Headings font | Fraunces, falling back to Georgia, serif |
| Body font | DM Sans, falling back to Helvetica Neue, Arial, sans-serif |
| Button | Navy background, white bold 14 px text, 12 px corners (the site's `rounded-xl`), 12 px × 20 px padding |
| Logo | `ibd-logo-main.png` (1415 × 367, white background), served from Cloudinary at 2× its email width; always on white (spec 043 D1) |
| Footer | Address, hours, phone and WhatsApp from `lib/business.ts`, as on the site |

**What "matches exactly" can mean in email:** colours, logo, spacing, buttons and wording can match exactly everywhere.
The fonts match in Apple Mail, iOS Mail and some Android apps; **Gmail and Outlook for Windows do not load web fonts**,
so there the fallbacks (Georgia, Arial) show. That is a limit of those email apps, not of the approach.

**Keeping the theme in step with the site:** the token values live in one JSON file, `email-theme.json`, copied
byte-for-byte into the storefront's tests (the same method as the signing vectors, spec 059 CT-2). A storefront test
checks that `globals.css` still has those values, so a colour change on the site fails a test until the email theme
follows. (That storefront test is a small storefront change; it will be recorded in a storefront spec when built.)

**Helpers** (each returns an HTML string; table-based layout for Outlook; every style inline):

`layout({ preheader, title, body })` (page, logo header, card, footer), `heading()`, `paragraph()`, `button({ href,
label })` (with the link written out underneath for clients that block buttons), `infoBox({ tone })` (sage, amber,
clay), `keyValueRows()`, `orderItemsTable()` (product, option, quantity, price, gift wrap, kit lines), `totals()`,
`divider()`, `trackingBlock()`.

**Escaping by default:** templates are written with a tagged template, `` html`<p>Hello ${name}</p>` ``, that escapes
every value automatically. Only output of the helpers themselves is passed through unescaped (a branded `SafeHtml`
type, so TypeScript refuses a plain string there). The escaper also turns `{{` into `&#123;&#123;`, so customer text
can never be read as a Brevo template placeholder.

**As built (phase 2, 2026-12-05):** `services/email/` holds `email-theme.json`, `theme.ts`, `html.ts` (escapes every
value, `{` included), `components.ts` and `plain-text.ts` (the text version of a laid-out email). The layout follows
the site (without its delivery bar, which the owner had removed on 2026-12-05): the logo on white, the message on a white card over cream, then the navy footer with
address, hours, phone, email, a WhatsApp button, help links and social links. Two differences from the table above:
the logo is the storefront's own file (`https://iqbalbookdepot.com/ibd-logo-main.png`, 36 KB; `EMAIL_LOGO_URL`
overrides it) rather than a Cloudinary copy, and "waiting" notices use a pale amber the site does not have. The
storefront's contract test is storefront spec 059. `npm run email:preview` renders sample emails (made-up data) to
`email-previews/`.

### 4.3 Templates: `services/email/templates/*.ts`

One file per email: a function from typed data to `{ subject, preheader, html }`. `email.service.ts` keeps its 19
exported send functions with the same names and arguments, so no caller changes; each becomes "build the data, render the
template, send". Wording is kept where a normal shopper understands it and improved where not (§7, question 4).

**As built (phase 3, 2026-12-05).** One file per email in `services/email/templates/`, with `shared.ts` for data shapes,
links, totals and addresses. A template returns `{ subject, html }` (the preview line is inside the page).
`email.service.ts` sends the plain-text version with every email. Subjects are unchanged.

Faults found in the old emails while checking each one against its callers, all fixed here:

| Email | Fault | Now |
|---|---|---|
| Order confirmation, payment pending, payment approved | A promo code, spend deal or manual discount was never shown, so the rows did not add up to the total | Discount row, named after the spend deal, "Promo code" or "Discount" |
| Delivered | The caller left out the short order number: the long internal reference was shown | `displayNumber` passed |
| Saved checkout (both senders) | Items listed at the product's base price, not the chosen option's; the total was the figure the browser had sent when saving | Priced by the same code as the page the link opens: option name and price, kits, deals, promo, delivery (left out, and said so, until a method is chosen), real end time in Karachi time |
| Saved checkout reminder | A guest was not greeted by name, unlike the "send me the link" email | Uses the name typed for delivery |
| Saved checkout | "Unsubscribe" linked to the home page and did nothing | Removed; a line says why the email came. There is no unsubscribe feature |
| Order confirmation, staff new-order notice | "Placed on" used the server's time zone (production containers run on UTC) | Karachi time |
| Online payment failed | "Try Payment Again" led to an order page with no way to pay | Asks the customer to reply or message on WhatsApp |
| Several | Customer names and rejection reasons were put into the page unescaped | Everything is escaped |
| Footer "Contact us" (and the website footer) | `/about#contact` had no such section | Section id added on the storefront (storefront spec 059) |

Wording changes for the owner to review (meaning kept unless listed above):

- "This is an automated email. Please do not reply" is gone; emails invite a reply or a WhatsApp message instead of
  giving the staff address.
- Welcome: the five ticked promises became four plain ones; "Write reviews" is gone (only the private invite allows it).
- Receipt: "Payment method: COD" reads "Cash on delivery"; the guest link fills in the order number; the account link
  opens the order list. An option's attribute is not repeated when its name already says it.
- Rejected payment: "Upload a new, clear photo or PDF of your receipt"; button "Upload a new receipt".
- Approved and delivered: the delivery address includes the phone number.
- Review invite: more than ten products now end with "and N more".

**As built (phase 4, 2026-12-05).** The shop's own emails use the same layout with a short footer ("internal email",
a link to the admin dashboard) instead of the address and social links: templates `staff-order.ts` (website and manual
orders), `staff-payment-receipt.ts`, `staff-amount-mismatch.ts`, `staff-inquiry.ts` and `staff-report.ts` (the system
alert, and the layout of the payment reconciliation report and the monitoring digest). Subjects are unchanged except
where noted. `email.service.ts` no longer contains any email markup.

Faults found in the old emails, all fixed here:

| Email | Fault | Now |
|---|---|---|
| New website order | A **cash on delivery order was marked "✓ CONFIRMED"** (the check compared against "Cash on Delivery", a value never sent), and every order, paid or not, said "TOTAL TO COLLECT" | Cash: "collect Rs. X" and "Total to collect"; verified transfer and online payment say so and ask for nothing |
| New order, manual order, amount mismatch | The "View & Manage Order" link opened a page that does not exist (404) | Opens the order in the admin list (`/admin/orders?order=`; storefront spec 059, which also redirects the old address) |
| New order | The discount was not shown | Discount row |
| New order after a bank transfer is verified | No delivery charge (the data was built separately, without it) | Built by the same function as every other order notice |
| Manual order | No gift message for whoever packs; the staff member shown as a database id; no discount | Gift wrap and message per item, staff name, discount with its reason |
| Reconciliation report, system alert | Provider error text and alert details were placed in the page unescaped | Everything is escaped |
| Reconciliation report | Sent at 03:00 Karachi but dated by the server (UTC): the day before | Karachi date and time |
| Payment receipt | Customer name unescaped | Escaped |

Wording and layout changes: payment methods read as words ("Cash on delivery"); the "Stock Check Required" box and
"This email was sent to" line are gone (stock is the first next step); the manual order's date now includes the time;
the receipt picture is also given as a link; the inquiry has a "Reply on WhatsApp" button.

### 4.4 Previewing

`npm run email:preview` renders every template with sample data into `email-previews/` (ignored by git) with an index
page, for a browser at phone and desktop width. Before go-live, the owner receives each template once through Brevo to
see it in Gmail (web and Android), iOS Mail and Outlook.

## 5. Phases

| # | Phase | Contents |
|---|---|---|
| 1 | Brevo client | `brevo-client.ts`, sending switched to it (the SMTP code, `brevo.service.ts` and the SMTP settings went with it, as they became dead), the test guard moved to it, one real test send to the owner's inbox |
| 2 | Theme and helpers | `email-theme.json`, `theme.ts`, `components.ts`, `html` tagged template, `npm run email:preview`, unit tests |
| 3 | Customer emails | The 13 customer emails moved to templates, one or two per commit, preview checked |
| 4 | Staff and ops emails | The 6 staff emails, ops alert and ops digest |
| 5 | Clean-up | Remove the `@getbrevo/brevo`, `nodemailer` and `@types/nodemailer` packages; remaining docs |
| 6 | Owner review and go-live | Real sends of every email to the owner; deploy; watch `EmailLog` and the Brevo webhook for a day |

About 3 to 4 days. It can run alongside spec 061; both avoid each other's files.

**As built (phase 5, 2026-12-05).** `@getbrevo/brevo`, `nodemailer` and `@types/nodemailer` are uninstalled; no other
package left or changed with them (the lockfile only lost their three entries). Code had stopped using them in phase 1.

| Measure | Production release (`e7c67de`) | This branch |
|---|---|---|
| Files TypeScript reads | 1,393 | 582 |
| `tsc` memory after garbage collection (3 runs) | 428 MB | 407 MB |
| `node_modules` on disk, before and after removing the three | 554 MB | 533 MB |

The drop in files came with phase 1, when the SDK stopped being imported. The memory gain is small (about 5%). Readings
without forced garbage collection vary from 469 to 576 MB for the same input and show no difference.

Checked: the production Docker image builds from the new lockfile (`npm ci`), contains neither package, starts against a
local database, answers the health check and registers an account; with no key the verification email is logged, not
sent.

Documents updated: `README.md`, `README_HF.md`, `DOCKER.md`, `Docker-implementation.md`, `HUGGINGFACE_DEPLOYMENT.md`,
`PRD.md`, `DOCUMENTATION.md`; older email specs marked superseded. The parked monitoring stack's own SMTP notes
(`monitoring/reference/`) are about Alertmanager, not the app, and are unchanged.

### 5.1 Go-live (phase 6)

**Before the deploy**

- The owner has reviewed the sample emails (22 sent to the shop inbox on 2026-12-05, subjects `[SAMPLE nn/22]`).
- On the Space, `FRONTEND_URL` is the shop's public address: every link in the new emails is built from it.
- No database migration and no new required setting come with this spec.

**Deploy, storefront first this time.** Every new email shows a logo picture that the storefront serves (§10.1), and
nothing in the storefront change needs the new backend: until it arrives, the tracking page behaves as before.

1. Storefront: merge `feat/email-rework` into `main` and push (Vercel deploys it).
2. Check that `https://iqbalbookdepot.com/ibd-logo-email.png` opens. Then one sample can be sent to look at the new
   header on a phone in dark mode.
3. Backend: merge `feat/email-rework` into `main`, push, wait for CI to pass, then run the "Deploy production" workflow
   on `main` and type `deploy`.

**After the deploy**

- Place one real order and check that both the customer's email and the shop's notice arrive.
- For a day, watch the `email_logs` table (failed sends) and the Brevo webhook lines in the Space log.

**Then delete these from the Space** (Settings → Variables and secrets), those of them that are there. The new code
reads none of them.

| Delete | What it was for |
|---|---|
| `EMAIL_SERVICE` | Chose between SMTP and Brevo |
| `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_SECURE` | SMTP server |
| `EMAIL_USER`, `EMAIL_PASSWORD` | SMTP login |
| `BREVO_TEMPLATE_VERIFICATION`, `BREVO_TEMPLATE_PASSWORD_RESET`, `BREVO_TEMPLATE_WELCOME`, `BREVO_TEMPLATE_ORDER_CONFIRMATION` | Templates kept in the Brevo dashboard, never used |

**Delete them only after the new release has run for a day.** The release before it (`e7c67de`) sends by SMTP unless
`EMAIL_SERVICE=brevo`, so if you roll back after deleting, add `EMAIL_SERVICE=brevo` again first. Expect the Space to
restart when its settings change.

| Keep | |
|---|---|
| `BREVO_API_KEY`, `BREVO_WEBHOOK_SECRET` | Sending, and Brevo's delivery reports |
| `EMAIL_FROM`, `EMAIL_FROM_NAME` | Sender, on the domain verified in Brevo |
| `ADMIN_EMAIL` | Where order notices and alerts go |
| `FRONTEND_URL` | Links in emails; also used for CORS and Google sign-in |

Optional and new: `EMAIL_REPLY_TO` (unset means `info@iqbalbookdepot.com`) and `EMAIL_LOGO_URL` (unset means
`ibd-logo-email.png` on the live storefront). No setting changes on Vercel.

## 6. Planned checks (test-case file written as each phase is built)

- Each template: renders with sample data; every dynamic value is escaped (a name like `<b>"x"</b> {{params.x}}`
  appears as text); no `<style>` block; no `{{`; total size under 100 KB (Gmail cuts longer emails with "Message
  clipped"); all images have `alt`; the logo is an absolute HTTPS URL; text contrast at least 4.5:1 (the storefront
  tokens already pass, spec 043 D3).
- Brevo client: request shape, `messageId` stored, `429` retried once, timeout not retried, no key = logged only,
  circuit breaker opens; the test guard fails if anything reaches `api.brevo.com`.
- The webhook still updates `EmailLog` for messages sent by the new client (local, with a signed sample event).
- Theme contract: `email-theme.json` identical in both repositories; storefront `globals.css` matches it.
- Full suite, typecheck, lint, build; `tsc` memory recorded before and after (spec 060 §3).
- Owner review of every email in real inboxes (phase 6).

## 7. Owner decisions (2026-12-05)

| # | Question | Decision |
|---|---|---|
| 1 | What sends production email? | Brevo (`EMAIL_SERVICE=brevo`); SMTP was used only in the early days. The sender domain is verified in Brevo and the Brevo webhook is configured (owner's statement, not re-checked) |
| 2 | Keep SMTP as a fallback? | No: remove it. Sending is the Brevo API only, with one shared template that matches the storefront's theme **and layout** |
| 3 | WhatsApp button and store hours in the customer email footer? | Yes, both |
| 4 | Wording | Keep it where a normal shopper understands it; improve it where not. Changed wording is listed for the owner's review (phase 6) |
| 5 | Reply address | `info@iqbalbookdepot.com` (`EMAIL_REPLY_TO`). The owner: every `@iqbalbookdepot.com` address is forwarded to the shop's Gmail. "Do not reply" lines go (phase 3) |

So phase 6 needs no switch of provider; after the deploy the SMTP settings can be deleted from the Space.

### Question 5: where does a customer's reply go?

Before this spec no email set a reply address, so a reply went to the sender (`EMAIL_FROM`), while the wording both
forbade replies (verification, password reset, welcome, order receipt) and invited them (delivered, abandoned cart,
payment rejected, card payment failed or expired). Because the whole domain is forwarded to the shop's Gmail, those
replies still arrived. Customer emails now carry the reply address; emails to the shop carry none.

## 8. Carried in Phase 0: the storefront shows an old page once after a price change (2026-12-04)

Not part of the email work. The owner asked on 2026-12-04 for it to be recorded here, in phase 0; the release goes out
without the fix. Storefront follow-up F9; full results in storefront `specs/055-lint-cleanup-TEST-CASES.md` §15.

**What happens.** An admin saves a price. Before anyone opens that product, an order is placed, for any product. The
next view of the changed product page, and of the product list, still shows the old price; the view after it is right.
Cart and checkout always use the server's price. An order placed *before* the price change does no harm.

**Cause** (storefront `lib/cache.ts`, same order rule on the live branch). The admin save expires the `catalog` tag at
once. The order then calls `revalidateTag("catalog", "max")`; in Next's local tag record a tag holds one expiry time,
so this moves it far into the future and an older cached page counts as only stale.

**Tested** (local production builds, 2026-12-04): reproduced 3 of 3 on a throwaway app and 3 of 3 on the real
storefront and backend with a local database. **Not tested on Vercel**, which has its own cache.

**Fix, tried and then removed** (`lib/cache.ts` only): a new `stock` tag; `cachedFetch` adds it to every `catalog`
read; the order rules (`/orders`, cancel, admin order status and payment status, manual order) refresh `stock` in the
background instead of `catalog`. With it the new price showed at once (3 of 3), and an order still refreshed cached
pages (3 of 3). The other fix tried (an order clears the catalogue at once) also works, but makes the next visitor
after every order wait for a fresh page.

**When it is built:** unit tests for the tag rules; repeat the cases above on a production build; check on Vercel;
record it in a storefront spec. A timed sale starting or ending clears the same `catalog` tag, so it is likely affected
the same way (from the code; not tested).

## 9. For discussion: the "Download Invoice" button (2026-12-05)

The owner asked on 2026-12-05 for this to be discussed here. Nothing is built and the button is unchanged.

### 9.1 Today (from the code and the PRD)

- Storefront account page → an order → **Download Invoice** shows on every order, whatever its status. Pressing it
  only shows a browser `alert`: "Invoice download will be implemented soon".
- The backend has no invoice route and neither repository has a PDF library. The storefront has an unused
  `downloadInvoice` action (`app/actions/orders.ts`) that builds a link to `/orders/:id/invoice`, which does not exist.
- `PRD.md` §3.6.4 asks for it: a PDF invoice for each order (FR-ORDER-021) with order details, items, prices, tax,
  total, business and customer information (022), downloadable from order history (023), and admins can make it
  again (024).
- The order already stores the amounts: subtotal, delivery, discounts, gift wrap, tax and total, and the short number
  (`IBD-QK418`). The web checkout stores tax as 0 (`services/order.service.ts`).

### 9.2 Options

| | A. Printable invoice page | B. PDF made by the backend | C. B, and the PDF attached to an order email |
|---|---|---|---|
| Customer gets | A page laid out for paper; "Print" or "Save as PDF" in the browser | A PDF file | The file in their inbox as well |
| Where | Storefront only; uses the order the account page already loads | New signed-in route (owner of the order or staff) and a PDF generator | B plus the Brevo client (§4.1) |
| New dependency | none | A PDF library, to be chosen and its size and memory measured as in §3 | as B |
| FR-ORDER-021 (a PDF per order) | Only through the browser's "Save as PDF" | Yes | Yes |
| Rough size (estimate) | about 1 day | 2–3 days | B plus about half a day |

- **Email:** Brevo's `POST /v3/smtp/email` takes an `attachment` list, each with base64 `content` and a `name`, or an
  absolute `url`, and PDF is an accepted type (Brevo API reference, read 2026-12-05; size limit not checked). So C fits
  the planned `fetch` client without the SDK.
- **Look:** an invoice should use the same theme as the emails (§4.2); its item table and totals show the same data.
- **Storefront rule:** API calls go through Server Actions. A file download for B would have to come back through an
  action or through a route handler; to be agreed before building.

### 9.3 Recommendation

Hide the button now, since it promises something that does not happen. Build **A** as its own small storefront spec
when wanted; it needs no part of the email rework. Take up **C** only after phase 3, if customers ask for the file by
email.

### 9.4 Questions for the owner

1. A, B or C?
2. Until it is built, hide the button (recommended) or leave it?
3. Which orders get an invoice: all, only paid or delivered ones, and what about cancelled ones?
4. Do guests need one? They have no account page, so it would need a signed link, like the review links.
5. Tax: orders store 0 today. Should the invoice show a tax line, and are any registration numbers required on it?
6. Is the admin side (FR-ORDER-024) wanted at the same time?

## 10. Changes after the owner's review of the samples (2026-12-05)

### 10.1 The header behind the logo

The owner: on phones in dark mode the white logo looked wrong. The logo file has a white background, and dark mode
repaints the white around it but not the picture, leaving a bare white box on black. A white header therefore cannot
work.

Now: a navy band (`#2d3473`) holding `ibd-logo-email.png`, the same logo on a white rounded plate with clear corners
(696 × 216, shown 232 wide, in the storefront's `public/`). The plate is part of the picture, so no mail app can repaint
it. The band's colour is also set as a gradient, which most apps leave alone; if one darkens it anyway, the white badge
still reads as intended. If pictures are blocked, the shop's name shows in white.

Tried and dropped: a white plate drawn by the page code. A browser's forced dark mode darkened it, framing the white
logo file in black.

Checked with Chromium's automatic dark mode, an approximation: the old header reproduces the owner's complaint; the new
one looks the same in light and dark. **Not yet seen in a real mail app**; Gmail, iOS Mail and Outlook each have their
own rules.

### 10.2 No receipt upload for orders the shop took

A rejected bank transfer on a shop-taken (manual) order offered "Upload New Receipt" on the tracking page, although the
rejection email says nothing of the kind (spec 054 §4.4).

- `POST /api/v1/orders/track` now returns `receiptUploadAllowed` (boolean; `false` for a manual order). The order's
  source itself stays staff-only (spec 054 §4.6).
- `POST /api/v1/orders/:orderId/receipt` refuses a manual order: `400`, "This order was taken by our team. Please
  contact us about its payment." Before this, the upload was accepted from anyone who knew the order and its email.
- The tracking page shows a WhatsApp button naming the order instead (storefront spec 059). The account pages never
  list manual orders (they belong to no account).

Also fixed on the account page, found while checking this: "Contact Support" on a rejected payment wrote to
`support@ibd.com`, which is not the shop's address.

### 10.3 Unsubscribe for saved-checkout reminders: not built

Asked for, then withdrawn by the owner: the shop does not send the reminder repeatedly. As the code stands, one
automatic reminder per saved checkout, at most one per address in 24 hours; saving the checkout again makes it eligible
again. The footer says why the email came.

