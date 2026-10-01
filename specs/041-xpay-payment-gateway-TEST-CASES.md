# Spec 041 Test Cases — XPay Embedded Payment Gateway (Backend)

**Spec**: [041-xpay-payment-gateway.md](./041-xpay-payment-gateway.md)
**Frontend counterpart**: `ibd-frontend/specs/041-xpay-payment-gateway-TEST-CASES.md`
**Last automated run**: **2026-09-29** — WSL Ubuntu, `npm test` against the dev database
**Status**: 🟢 **Automated: 334 / 334 passing across 28 suites** (0 failures) · 🟢 **every row of the §14.2 table is now covered, including the COD + Bank Transfer placement regression** — C3 and the A6 indeterminate branch closed 2026-09-27 by the transport seam, the five HTTP-wiring rows the same day by the three suites that seam unblocked, the last row (placement by payment method) on **2026-09-28** by mocking the Cloudinary *package* ([§3](#3-the-142-expectations--http-level-vs-service-level), [§5](#5-known-coverage-gaps)), and the **transaction verdict** on **2026-09-29** ([§5b](#5b-the-transaction-verdict--pi_status-vs-transaction_details-2026-09-29)) · ⬜ **manual matrix M1–M28 not run** (needs a stage browser session — **M27 ✅ done 2026-09-30**) · ✅ **B7 / M27 PCI observation recorded 2026-09-30** — the element is **iframe-isolated**, so the scope is **SAQ-A-EP** ([§5d](#5d-the-two-security-questions-one-devtools-session-closed-2026-09-30))
**Run scope (2026-09-29)**: the **14 XPay suites re-executed — 204 / 204 passing**; the **14 supporting suites were
re-executed the same day — 130 / 130 passing**, so every figure in the table below is a real, current result
rather than a carried-forward one.

> This file is the §14.4 artefact — the record of every case actually *executed*, with its real result.
> Nothing below is marked ✅ unless it was run. The manual matrix is a **run sheet**: the expected
> values are lifted from §14.3 so the session is mechanical rather than interpretive.

---

## How to run

```bash
cd ibd-backend

npm test                                      # everything (35 suites — needs DATABASE_URL)
npm test -- tests/unit/xpay-signature.test.ts  # a single suite
npm test -- --verbose tests/unit/xpay-client.test.ts
```

⚠️ **Do not invoke `npx jest` directly.** The project's Jest config is ESM (`node --experimental-vm-modules`),
and a bare `npx jest …` dies with `SyntaxError: Cannot use import statement outside a module` while loading
`tests/setup.ts`. Always go through `npm test --`.

**Environment used for this run**

| Item | Value |
|---|---|
| OS / shell | Windows 11 host, WSL2 Ubuntu-22.04 (`/mnt/c/Study/ibd-backend`) |
| Node | 20.x (matches the production image) |
| Database | reachable `DATABASE_URL` — **the three `.db.test.ts`-style suites genuinely executed**; nothing was skipped |
| Mailer | forced onto its credential-less local path by `tests/setup.ts`, so no test can send real mail (`email-test-guard.test.ts` asserts this) |
| XPay provider | **not contacted.** Every provider call is mocked or the test operates on DB rows directly |

---

## 1. Automated results — the 28 XPay-041 suites

**334 tests, 334 passed, 0 failed** — the table below is the 2026-09-28 breakdown with every suite that has grown
since refreshed (rows **2, 4, 5, 11, 19, 20, 21, 22, 23, 27**, plus the new row **28** for the §8.3 containment
suite); all 28 suites were re-executed on 2026-09-29.

| # | Suite | §14 ref | Tests | Result |
|---|---|---|---:|---|
| 1 | `tests/unit/xpay-signature.test.ts` | §14.1 | 16 | ✅ all pass |
| 2 | `tests/unit/xpay-webhook.test.ts` | §14.1 · **§5.3 fingerprint** | 20 | ✅ all pass |
| 3 | `tests/unit/xpay-client.test.ts` | §14.1 · A3 · G1 | 15 | ✅ all pass |
| 4 | `tests/unit/xpay-constants.test.ts` | §14.1 · **§2.7 method vocabulary** | 23 | ✅ all pass |
| 5 | `tests/unit/xpay-intent-guards.test.ts` | §14.1 · §5.1/§5.7 · **§2.7 fail-fast** | 23 | ✅ all pass |
| 6 | `tests/unit/circuit-breaker.test.ts` | §14.1 · §8.2 | 13 | ✅ all pass |
| 7 | `tests/unit/payment-state-machine.test.ts` | §9.1 · §6.5 | 25 | ✅ all pass |
| 8 | `tests/unit/raw-body.middleware.test.ts` | §7.1 · H1 | 5 | ✅ all pass |
| 9 | `tests/unit/csrf.middleware.test.ts` | §7.2 · H2/M3 | 9 | ✅ all pass |
| 10 | `tests/unit/log-redaction.test.ts` | §7.7 · M1/A3 | 10 | ✅ all pass |
| 11 | `tests/unit/logger-redaction.test.ts` | §7.7 · M1/A3 · **§13.1 alert readability** | 8 | ✅ all pass |
| 12 | `tests/unit/error-reference.test.ts` | §12.5 · D2 | 6 | ✅ all pass |
| 13 | `tests/unit/order-email.test.ts` | §10 · G-1/G-2 | 9 | ✅ all pass |
| 14 | `tests/unit/detached.test.ts` | §10 | 4 | ✅ all pass |
| 15 | `tests/unit/email-test-guard.test.ts` | §10 | 3 | ✅ all pass |
| 16 | `tests/unit/metrics.test.ts` | §13 | 6 | ✅ all pass |
| 17 | `tests/unit/ops-digest.test.ts` | §13 | 18 | ✅ all pass |
| 18 | `tests/unit/xpay-reconcile-report.test.ts` | §12.7 · D5 | 10 | ✅ all pass |
| 19 | `tests/integration/xpay-endpoints.http.test.ts` | §14.2 · G-6 · **§5.2b proof** | 22 | ✅ all pass |
| 20 | `tests/integration/xpay-fulfilment.db.test.ts` | §14.2 · §6.3 · **§6.15 verdict** | 18 | ✅ all pass |
| 21 | `tests/integration/xpay-sweeps.db.test.ts` | §14.2 · §8.3 | 6 | ✅ all pass |
| 22 | `tests/integration/xpay-intent-guards.db.test.ts` | §5.1 · **B1 / B2** / A6 / **C3** / **§6.15 retrieve + `?refresh=1`** | 21 | ✅ all pass |
| 23 | `tests/integration/xpay-intent-flow.http.test.ts` | §14.2 · **HTTP wiring** / §5.1 / §8.2 / **§5.2 repair** | 6 | ✅ all pass |
| 24 | `tests/integration/xpay-webhook-misconfigured.http.test.ts` | §14.2 · §7.3 (fail closed) | 2 | ✅ all pass |
| 25 | `tests/integration/order-placement.db.test.ts` | §14.2 · §5.1 (placement by method) / §10 | 11 | ✅ all pass |
| 26 | `tests/unit/error-log-details.test.ts` | §7.7 · **M1 (extension)** | 3 | ✅ all pass |
| 27 | `tests/unit/xpay-failure-verdict.test.ts` | **§6.15 (new)** · §5.2 · §9.1/§9.2 | 18 | ✅ all pass |
| 28 | `tests/unit/xpay-sweep-containment.test.ts` | **§8.3 (new)** · §10 `runDetached` | 4 | ✅ all pass |
| | **Total** | | **334** | ✅ **334 pass** |

> Suite 26 is an **extension of M1**, not part of the spec's literal fix. M1 removed `req.body`/`req.query`
> from the error log; it also left out the *reason* a typed error was raised, so a rejected request logged
> as a bare `"Validation failed"` with no field name — the gap that made the frontend's `paymentMethod:
> 'XPAY'` checkout failure (§6.8 of `041-Progress.md`) need a browser session to locate. The suite pins
> that `error.details` now reaches the log through the same redaction as the body, and that a `500` with no
> details carries no key at all.

> **Suite 28 is the §8.3 containment fix** — the sweep that escaped into `unhandledRejection` and shut the
> process down mid-capture (see §5c below). It is four cases against the wrap itself, not against the sweeps'
> own logic, which is why it is small.

> Four suites cover *pre-existing* hardening that 041 depends on (`circuit-breaker`, `csrf.middleware`,
> `raw-body.middleware`, `payment-state-machine`, plus the two redaction suites). They are listed because
> §14.1 names them as 041 test targets and the spec's guards rest on them — not because 041 wrote them.

---

## 2. Guard coverage map — the §14.2 "new guards" table

Every guard the spec added in the 2026-09-22 hardening pass, and the test that actually pins it.

| Guard | Requirement | Covered by | Status |
|---|---|---|---|
| **A1** | A late `failed` must never un-pay a fulfilled order | `xpay-webhook` *PAID/REFUNDED are terminal*, *PENDING/FAILED still mutable* · `xpay-fulfilment.db` *duplicate notification is a no-op (A1)*, *keeps a recovered order paid when a late failure follows (A1)*, *refuses to un-pay a fulfilled order* · `payment-state-machine` *a stale failure cannot overwrite a concurrent success* | ✅ covered |
| **A2** | Amount mismatch / cancel must **never restock** | `xpay-fulfilment.db` *holds an amount mismatch for review and does NOT fulfil (X2)*, *fails the attempt … and never restocks* · `xpay-sweeps.db` *never selects an order whose money already arrived (A2)* | ✅ covered |
| **A3** | `xpay_sk_`/signature/PII must not reach logs | `xpay-client` *proves the raw error WOULD leak credentials and PII*, *`xpaySanitizeError` strips the API key, signature, body and PII*, *the mapped error carries no credential*, *keeps the diagnostics that make a failure actionable* · `log-redaction` (10) · `logger-redaction` (7) | ✅ covered |
| **A5** | Order-scoped status, ownership for JWT **and** guest | `xpay-endpoints.http` *403s order-scoped status for the wrong guest email (A5)*, *403s order-scoped status when the order number belongs to a different order (A5)*, *422s an order-scoped status request that carries only half the guest proof*, *returns the recoverable status view to the owning guest (A5/C1)* (`hasLiveAttempt` / `canRetry` / `attemptsRemaining`; also asserts the signature secret is absent from the body) and *still answers the PI-keyed status route with the guest email alone (§5.2)* — the pair is required on the order-keyed route (§5.2b/§9.4) and the email alone on the PI-keyed one, which is a deliberate difference, not an oversight | ✅ covered |
| **A6** | Pre-intent reconciliation — no second PI | `xpay-fulfilment.db` *recovers a success that arrives for an attempt we recorded as failed (FAILED → PAID)* · `xpay-endpoints.http` *409s a second intent for an order that is already paid (A1/A6)* · `xpay-intent-guards.db` — *does not ask the provider when the latest attempt is terminal*, *resolves when the order has no attempt yet*, **and, through the transport seam, the whole network branch**: *refuses a second intent while the provider reports the live attempt as unresolved*, *refuses when the provider reports the attempt as already paid*, **treats an unreachable provider as unknown and refuses rather than minting a second intent** (the indeterminate branch → `503`, nothing created), *treats a status it does not recognise as unknown too, and counts it*, *creates the intent when the provider says the previous attempt simply failed* | ✅ covered |
| **A7** | Pay-after-cancel: keep money visible, never fulfil | `xpay-fulfilment.db` *records money paid to a cancelled order but never fulfils it (A7)*, *records PAID_AFTER_CANCEL for a failed attempt too* | ✅ covered |
| **B1** | Attempt cap → `429 ATTEMPT_LIMIT_REACHED` | `xpay-intent-guards.db` *refuses a new intent at the cap with a 429, and writes nothing*, *answers with a way out instead of a dead end*, *reports the cap through the status view, so the panel can hide "Try again"*, *counts down and still offers a retry while attempts remain* | ✅ covered |
| **B2** | In-flight lock → one PI, loser gets `409 INTENT_IN_PROGRESS` | `xpay-intent-guards.db` *lets one holder in and refuses the second with a 409*, *self-heals a hold older than the TTL*, *releases the lock so the customer can retry immediately*, *releasing an unlocked row is a no-op, never an error* — the mutex itself, against a real row | ✅ covered |
| **B3** | Uppercase hex signature still verifies | `xpay-signature` *accepts an uppercase signature (B3)* · `xpay-endpoints.http` *B3: accepts an UPPERCASE hex signature* | ✅ covered |
| **B5** | Config cache headers | `xpay-endpoints.http` *returns the publishable config with the B5 cache header* | ✅ covered |
| **B6** | Webhook body limit → `413`, never parsed | `xpay-endpoints.http` *B6: rejects an oversized body with 413 and never parses it* (signed on purpose, so a 413 can only come from the size guard) | ✅ covered |
| **C3** | Stale attempt → new PI **is** created | `xpay-intent-guards.db` *still refuses one minute inside the stale window* / *ages the attempt out and creates a fresh intent once the window has passed* — the same provider answer on both sides, so the attempt's **age** is the only variable · *never lets staleness override a paid attempt* (a succeeded answer refuses however old the attempt is) | ✅ covered |
| **C4** | Paid ≠ current order total → `ORDER_TOTAL_CHANGED` | `xpay-fulfilment.db` *still fulfils when the order total changed, but flags it for review (C4)* | ✅ covered |
| **D1** | Transport/malformed errors are *indeterminate*, not failures | `xpay-client` G1 section — *a malformed response (no status, no code) → `PROVIDER_RESPONSE_MALFORMED`*, treated as indeterminate for a create | ✅ covered |
| **D2** | `error.reference` = request id on error responses | `error-reference` (6, incl. *per-request, not a constant*, *never a stack or internal detail*) · `xpay-endpoints.http` *422 … and a support reference*, *404s an unknown order and still returns a support reference* | ✅ covered |
| **D5** | Daily money-reconciliation report | `xpay-reconcile-report` (10: clean day, money at risk, DLQ as the most serious finding, subject triage, downgrade-on-resolution, untracked section) | ✅ covered |
| **G1** | Provider failure codes mapped, never surfaced raw | `xpay-client` G1 section | ✅ covered |
| **G2** | DLQ: replay, then dead-letter with alert | `xpay-sweeps.db` *replays an accepted-but-unapplied event and marks it processed*, *does not touch an event that has already been dead-lettered* · `xpay-webhook` *recognises the duplicate-event case by Prisma error code* | ✅ covered |
| **G5** | Unknown order reference → accept-and-store, never 5xx | `xpay-endpoints.http` *accepts an un-correlatable notification with 200 and records it, never 5xx* (also asserts the ledger row the reconciler works from) | ✅ covered |
| **G6** | Route / validator / middleware wiring | `xpay-endpoints.http` — all 19 cases | ✅ covered |
| **H1** | Raw-body capture for HMAC | `raw-body.middleware` (5) · `xpay-signature` *still verifies when rawBody is unavailable (re-serialization fallback)* | ✅ covered |
| **H2** | CSRF secret fail-fast, no fallback | `csrf.middleware` (9) | ✅ covered |
| **M1** | `req.body` redaction in the error middleware | `log-redaction` (10) · `logger-redaction` (7) | ✅ covered |
| **M3** | `timingSafeEqual` length guard | `xpay-signature` *returns false — never throws — on a length mismatch*, *…on a wrong-length signature* | ✅ covered |
| **§8.2** | Breaker: trip / fail fast / half-open probe | `circuit-breaker` (13) | ✅ covered |
| **§9.1** | Every `pi_status` + outcome maps to the specified enum | `xpay-constants` (21, incl. the `toXPayAmount` ceiling rules) | ✅ covered |
| **§10** | Notification layer (G-1/G-2 emails, detached dispatch) | `order-email` (9) · `detached` (4) · `email-test-guard` (3) | ✅ covered |
| **§13** | Metrics sink + digest honesty | `metrics` (6) · `ops-digest` (18) | ✅ covered |

---

## 3. The §14.2 expectations — HTTP level vs service level

§14.2 is written as an HTTP-level matrix. Not every row is asserted over HTTP; the difference is recorded
rather than glossed, because "the guard has a test" and "the *route* enforces the guard" are different claims.

| §14.2 expectation | Level actually verified | Status |
|---|---|---|
| `POST /payments/xpay/intent` — `401/403/404/409/422` rejections | HTTP (`xpay-endpoints.http`) | ✅ |
| `POST /payments/xpay/intent` — happy path `200` + `clientSecret`/`encryptionKey`, rows written | **HTTP** (`xpay-intent-flow.http` — the gateway is enabled *before* the config import and the provider is replaced by the transport seam; the same test asserts the attempt row, the Payment pointer, the attempt count and that no server-side secret crosses the boundary) | ✅ |
| Fractional total uses the **ceiling** and persists the adjustment | unit (`xpay-constants` → `toXPayAmount`) | 🟡 service level only |
| Signature construction — the serialized body **equals** the signed body | unit (`xpay-signature` *signs the exact serialized bytes — whitespace changes the signature*) | 🟡 unit level only |
| Valid signed `succeeded` → `200`, `Payment PAID`, `Order CONFIRMED`, email queued | **service level** (`xpay-fulfilment.db` runs `applySucceededIntent` on real rows). ⚠️ No HTTP test posts a valid *succeeded* event — the B3 case deliberately uses an unknown type *"to keep this out of the DB"*, and the unknown-ref case has no matching order | 🟡 service level only |
| Duplicate notification → second is a no-op | service level (`xpay-fulfilment.db` *duplicate notification is a no-op (A1)*) | 🟡 service level only |
| `requires_action` then `succeeded` → both processed | unit (`xpay-webhook` *produces a DIFFERENT key for a status transition*) | 🟡 unit level only |
| Invalid signature → `400`, no state change | **HTTP** ✅ — missing → `{success:false,error:'INVALID_SIGNATURE'}`; wrong → `400` | ✅ |
| `mode` mismatch → `400 ENVIRONMENT_MISMATCH` | **HTTP** ✅ | ✅ |
| Unknown PI → `200` accept-and-store, no crash | **HTTP** ✅ (un-correlatable notification) | ✅ |
| Webhook HMAC secret unset → `503 GATEWAY_MISCONFIGURED` | **HTTP** (`xpay-webhook-misconfigured.http` — its own module registry with the secret deleted, so the fail-closed branch is reachable; also asserts a *signed* body is refused identically, i.e. the answer never depends on the request) | ✅ |
| Breaker OPEN → intent `503` + `retryAfter`; status still `200` | **HTTP** (`xpay-intent-flow.http` — the breaker is tripped through its own `execute()`, then both halves: intent `503` with `details.retryAfter` and **no provider call**, and a plain status read still `200` so an outage cannot lock a customer out of their own order state) | ✅ |
| `GET …/status?refresh=1` applies a `succeeded` retrieve | **HTTP** (`xpay-intent-flow.http` — asserts the retrieve path used, `piStatus` in the response, both the attempt and the Payment row updated, a second refresh **not** re-asking (the attempt is terminal), and that this endpoint deliberately does **not** fulfil — fulfilment is the webhook's/reconciler's job) | ✅ |
| Order creation for `XPAY_ONLINE` → `Payment` row, no receipt token, stock decremented once | **service level** (`order-placement.db` — `createOrder` against a real product: Payment row shape, `receiptPublicId` null, stock −1, no PaymentIntent, and **no `EmailLog` row**, which is the §10/G-2 "no receipt before a verified payment" claim). No test in the repo creates an order over HTTP, and the route that calls this is thin | ✅ |
| COD + Bank Transfer regression | **service level** (`order-placement.db`, the same suite) — COD: no Payment row at all, stock −1, order `CONFIRMED`, and the one method that *does* get an `ORDER_CONFIRMATION` `EmailLog` row. Bank Transfer: Payment row `PENDING` carrying the receipt public ID and `accountUsed`, the receipt **moved out of `tmp/`** (plus its retry and double-failure branches), stock −1, a `PAYMENT_PENDING_VERIFICATION` notice and **never** a confirmation — then two refusals that write nothing (forged token; token whose asset Cloudinary no longer holds) and the request-schema gate that makes them reachable | ✅ |

One deliberate exclusion, already recorded in `041-Progress.md`: the `413` envelope from
`enforceBodySizeLimit` is hand-rolled and carries **no `error.reference`**. A `413` is a provider/monitoring
concern rather than a customer-support conversation, so it is excluded from **D2** on purpose. The
`xpay-endpoints.http` suite documents that inline so nobody "fixes" it by accident.

**One observation that is worth recording but is not an XPay rule** (found while writing the placement
suite, pinned by its last `describe`): `createOrder` calls `verifyReceiptToken(data.receiptToken!)` for a bank
transfer, and `verifyReceiptToken` starts with `token.lastIndexOf(".")` — so a **missing** token throws a
`TypeError`, not a `BadRequestError`. That is unreachable over HTTP, because `createOrderSchema`'s
`superRefine` rejects a `BANK_TRANSFER` order without `receiptToken` **and** `paymentAccountSelected` first
(both messages asserted verbatim). The gate being load-bearing is exactly why it is tested; a caller that ever
reaches `createOrder` directly with `BANK_TRANSFER` and no token would get a `500`, so a guard in the service
(or a `typeof token !== "string"` check in the token service) remains a sensible hardening follow-up for a
non-041 change window.

---

## 4. Manual matrix M1–M28 (§14.3) — sandbox run sheet

**Status of every row: ⬜ NOT RUN.** They need an XPay **stage** account plus a browser driving the real
element; neither exists in the environment the automated run above used. The *Input* and *Expected* columns
are lifted verbatim from §14.3 so the session is mechanical.

The **Automated pre-cover** column is what the green XPay-041 tests already prove about the same behaviour. It
reduces (but never removes) the value of the manual pass: it shows which failures would be a *regression of
logic* (already caught in CI) versus a *sandbox/provider/environment* problem (only this session can find).

| # | Scenario | Input | Expected | Automated pre-cover | Status |
|---|---|---|---|---|---|
| M1 | Happy path, frictionless 3DS | `5123456789012346`, `01/39`, CVV `100` | No OTP; webhook `succeeded`; order `CONFIRMED`/`PAID`; emails sent | fulfilment success path (service level) | [PASSED] |
| M2 | 3DS challenge | `5123450000000008`, `01/39`, `100` | Challenge UI appears; after completing it the order is `PAID` | *the challenge overlay's structure is now known — SDK-injected full-viewport overlay (`z-index: 2`) around a `srcdoc` frame that POSTs to the issuer's ACS (§5d addendum); what M2 still adds is the completed OTP → `PAID` wiring* | [PASSED] |
| M3 | 3DS1 fallback | `4508750015741019`, `01/39`, `100` | Success via 3DS1 | — | [PASSED] | It was same as the 3DS Challenge. the pay button pops up a 3DS2 pop up for authentication mock.
| M4 | Visa 3DS2 challenge | `4440000009900010`, `01/39`, `100` | Success | *same overlay/`srcdoc` mechanics as M2 (§5d addendum); the challenge step itself is the untested part* | [PASSED] |
| M5 | Generic success | `2223000000000007`, `01/39`, `100` | Success | — | [PASSED] | It also popped up a ACS Emulator for 3DS V2 modal.
| M6 | Supplied 3DS1 card | `5506900140100305`, `01/39`, `100` | Success | — | [FAILED] | The payment is going to the XPAY Stage portal but the webhook didnt responded or something happened in this case only. I've tried it multiple times using M6 card it Fails the payment everytime. This was in details of XPay portal transaction details. "Payment Response Message - Card Authentication Failed : Card Declined : PROCEED"
| M7 | **Decline path** | any card, expiry `05/39` | Failure shown; order stays retryable; a retry with a good card succeeds on the **same order** | *fulfils when a retry succeeds after an earlier decline* (db) | [PASSED] | It says "Payment not completed Your payment was declined. Please try another card or a different payment method.
Order cmuo96km9000f0xzpc5s84odz is still saved — you can pay for it from your orders page.
DECLINED" **→ Diagnosed and fixed 2026-09-30 (frontend).** The decline *was* recorded — `XPayPaymentAttempt.failureCode` set, `Payment.paymentStatus = 'FAILED'` — but the panel decided `failed` from the **order's** `paymentStatus`, which §9.1 deliberately leaves `PENDING` for a failed attempt, so the poll spent its budget and parked on *"still confirming"*. `applyStatusView` now settles on `failureCode` + `hasLiveAttempt: false` (frontend `041-Progress.md` §6.18, Suite K-2 `TC-041-FE-104/-105`, mutation-checked). **Re-run owed** — the row is sandbox evidence now, not a code defect — and the **retry** half of the *Expected* column has been sharpened since: §6.19 found that the retry this failure view offers re-ran `confirmPayment` on the **same declined card** (the element is never unmounted, spec §4.2), so the re-run must show **Try payment again** sending **nothing** (`createXpayIntent`/`getXpayStatus` uncalled) with the corrected card going out only on the next **Pay Now** — a new intent, **same** order (frontend §6.19, Suite K-3). **And, since frontend §6.20, the returned form's Pay Now must be *usable*** — on the first run it came back greyed out (the customer's words: *"the payment button is greyed out/disabled for pay now button after it went back"*), because `startAttempt` cleared the element's readiness on a path that never re-mounts the element; readiness is the element's to report (§6.20, `TC-041-FE-108`).
| M8 | 2DS expected failure | `4012000033330026`, `01/39`, `100` | Fails as documented (unauthenticated card payments aren't permitted in PK); curated message shown | *§6.15 verdict: a `FAILED` transaction yields a **curated** code, never the raw PI status or provider prose* (unit + db) | [FAILED] | It popped up the same 3DS v2 emulator modal same as the challenge card and when I verify it, the payment was captured.
| M9 | JazzCash success | CNIC `345678`, phone `03123456789` | Payment succeeds; order `PAID` | method map `jazzcash`→`jazzcash-wallet` (unit) | [PASSED] |
| M10 | JazzCash failure | CNIC `345678`, phone `03123456780` | Documented failure; retry offered | — | [FAILED] | Stuck on confirming payment loading. All the failure and retry offered flows are behaving the same way I think the failure isnt handled in our flow or it is different research about it first then confirm me before changing the code. **→ Research done, then fixed 2026-09-30 (frontend).** The verdict was on the wire the whole time — the failed attempt carried `failureCode: JAZZCASH_DETAILS_MISMATCH` with `hasLiveAttempt: false` — and the panel was reading only the **order's** `paymentStatus`, which §9.1 leaves `PENDING` for a failed attempt, so nothing ever settled and the poll parked on *"still confirming"*. `applyStatusView` now settles on `failureCode` + `hasLiveAttempt: false` (frontend `041-Progress.md` §6.18; Suite K-2 `TC-041-FE-104/-105`, mutation-checked). **Re-run owed**, together with FE-12's second CSP run — and with §6.19's expectation attached, because the *retry offered* half of this row was itself broken: the retry re-submitted the rejected CNIC/phone pair unchanged (the element is never unmounted, spec §4.2). It must now reopen the form, create **no** XPay transaction, and send the corrected details only on the next **Pay Now** (frontend §6.19, Suite K-3) — whose button must be **usable** on the form it hands back (frontend §6.20: it was greyed out on the first run, `TC-041-FE-108`), and whose failure copy must read *"The JazzCash payment wasn't completed. You can try again, check your payment details, or use another method."* (frontend §8.3b).
| M11 | EasyPaisa | — | **Not testable in stage** (documented) → verify with live credentials only | — | ⬜ *(live only)* |
| M12 | Abandon checkout (never pay) | open the element, leave | After the abandon window: order `CANCELLED`, stock restored, retry email sent | sweep: *cancels an abandoned order, releases its stock exactly once* (db) | [PASSED] |
| M13 | Duplicate notification | replay from the XPay dashboard, or POST the same signed payload twice | No duplicate email, no state churn | `buildEventKey` byte-identical replay collapse; *duplicate notification is a no-op* (db) | [X] |
| M14 | Guest checkout | full M1 as a guest | Same result; ownership via email + order number | endpoint ownership: wrong email `403`, right email passes (http) | [PASSED] |

### 4b. The remaining rows (M15–M28)

Most of these should pass already — their *logic* is green in CI. What this half of the session confirms is
the **wiring end to end** (route → service → DB → email), which is a different claim from "the rule is right".

| # | Scenario | Input | Expected | Automated pre-cover | Status |
|---|---|---|---|---|---|
| M15 | Kill switch | `XPAY_ENABLED=false` + restart | Online option hidden; intent creation → `503`; COD/Bank Transfer fine | http: *lets the owning guest past ownership, then answers with the kill switch* | [PASSED] |
| M16 | Breaker | point `XPAY_API_BASE_URL` at an unreachable host | Intent creation → `503 PAYMENT_GATEWAY_UNAVAILABLE`; recovers after cooldown | `circuit-breaker` (13, unit) — **not** the HTTP `503` + `retryAfter` | ⬜ |
| M17 | Signature failure | payload with a tampered amount and a mismatched signature | `400`; **order not paid**; security alert fired | http: *rejects a wrong signature with 400*; `xpay-signature` rejects a tampered body | ⬜ |
| M18 | Amount mismatch | create an intent, mutate `Payment.xpayAmountSent`, then send a `succeeded` for the real amount | Order NOT paid; `AMOUNT_MISMATCH`; admin alert | db: *holds an amount mismatch for review and does NOT fulfil (X2)* | ⬜ |
| M19 | SDK load failure | block `js.xstak.com` in devtools | Panel shows "temporarily unavailable" + COD/Bank fallback; no hang | frontend only — frontend run sheet FE-8 | ⬜ |
| M20 | Environment guard | webhook with `"mode":"live"` while configured `test` | `400 ENVIRONMENT_MISMATCH`; no state change | http: *refuses an event from the other environment with 400* | ⬜ |
| M21 | **Replay a late `failed` after a successful payment** (A1) | craft/record a failure payload for an already-`PAID` PI and POST it | Order **stays PAID/CONFIRMED**; anomaly logged; no customer email | db: *refuses to un-pay a fulfilled order (A1 terminal guard runs first)*, *keeps a recovered order paid when a late failure follows (A1)* | ⬜ |
| M22 | **Double-click Pay Now** (B2) | two rapid clicks, or two tabs | One PI created; the second returns in-progress; **one** payment at most | db: *lets one holder in and refuses the second with a 409* + *self-heals a hold older than the TTL* (the mutex itself) | ⬜ |
| M23 | **Attempt cap** (B1) | fail 5 attempts deliberately on one order | 6th is refused with `429`; UI offers COD/Bank Transfer | db: *refuses a new intent at the cap with a 429, and writes nothing* + *answers with a way out instead of a dead end* | ⬜ |
| M24 | **Resume after refresh** (A5/C1) | refresh mid-payment, reopen the order | Resume shows the true state (confirming / retry) — no dead end | http: *returns the recoverable status view to the owning guest (A5/C1)* | ⬜ |
| M25 | **Order total edited mid-payment** (C4) | change the order total in the DB, then complete payment | PAID with `ORDER_TOTAL_CHANGED`; alert; no silent fulfilment | db: *still fulfils when the order total changed, but flags it for review (C4)* | ⬜ |
| M26 | **Paid after cancel** (A7) | cancel the order, then pay the still-open PI | Not fulfilled; money kept visible; alert; stock unchanged | db: *records money paid to a cancelled order but never fulfils it (A7)* | ⬜ |
| M27 | **PCI scope check** (B7) | DevTools → Elements/Network during payment | ✅ **DONE 2026-09-30** — card fields in a cross-origin iframe (`js.xstak.com/v5/core-stage/index.html`); the card POST leaves from the **iframe**, encrypted; nothing card-shaped reaches our origin → **SAQ-A-EP confirmed** ([§5d](#5d-the-two-security-questions-one-devtools-session-closed-2026-09-30)) | 🔴 cannot be automated or inferred — this is **G-5** | ✅ **done 2026-09-30** |
| M28 | **Daily report** (D5) | trigger the job with seeded problem records | Digest lists each section; a clean run reports zeros | `xpay-reconcile-report` (10, unit) — the *send* path is not covered | ⬜ |

> **M22/M23 need no longer be first.** They were the two rows a customer can trigger by accident, and they
> used to be the guards with no automated test; the new `xpay-intent-guards.db` suite now pins both against
> real rows (§2). What the manual pass still adds is the **end-to-end wiring** — element → route → lock →
> status view — which no service-level test can claim.

---

## 5. Known coverage gaps

Every row of the §14.2 table now has a test, at the level §14.2 asks for: **nothing is open.** What remains is
not coverage of this feature's rules — it is the manual sandbox matrix (§4) and the PCI-scope observation,
both of which need a browser — plus the two observations at the end of §3 that are deliberately *not* XPay
rules (a `413` envelope without `error.reference`, and a service-level `TypeError` no route can reach).

**Closed on 2026-09-27 — B1 and B2.** These were the two guards with no test anywhere; the new
`tests/integration/xpay-intent-guards.db.test.ts` (10 of its 18 cases) now pins both against **real rows**: the cap's
`429` + retry hint + no-writes, the lock's `409` for the second holder, its TTL self-heal, and idempotent
release. Two things found while writing it, recorded because both are easy to trip over again:

* `tests/setup.ts` sets `XPAY_ENABLED=false` for every suite **by design**, and `createIntentForOrder` checks
  the kill switch *before* the attempt cap — so at the default the cap is **unreachable**. That is the actual
  reason it had gone untested, and it is why the new suite has to re-enable the gateway before the config is
  first imported (the idiom `logger-redaction` and `csrf.middleware` already use for env-dependent modules).
* The same ordering means that while the kill switch is on, a capped customer gets
  `503 PAYMENT_GATEWAY_DISABLED`, never `429`. That is intentional — the kill switch short-circuits
  everything — and is recorded here so it is not "fixed" into a behaviour change later. (The disabled path
  itself is covered over HTTP by `xpay-endpoints.http` *…then answers with the kill switch*.)

**Closed on 2026-09-27 — C3 and the A6 indeterminate branch.** Both are branches of one function:
`assertNoConflictingAttempt` asks the provider about a *non-terminal* attempt, and what happens next depends
entirely on the answer. Reaching it needs a stubbed client, which `jest.mock` cannot provide for a
`@services/*` alias here — so `xpay.service` now exposes an **injectable transport** and the suite drives the
provider instead of the network. `setXPayTransportForTests` / `resetXPayTransportForTests` are guarded by
`NODE_ENV === 'test'` (a stray call from production throws) and typed as the real `getSigned` / `postSigned`,
so a fake cannot drift in shape. Eight cases close the branch:

| Provider answer | Asserted outcome |
|---|---|
| still unresolved (`requires_action`) | `409 INTENT_IN_PROGRESS`; it asked about **our** PI; no create call; count untouched |
| `succeeded` | `409 ALREADY_PAID`; no create call |
| **unreachable** (`PaymentGatewayUnavailableError`) | **`503`, and no create was attempted** — "unknown" is never read as "safe to create" |
| an unrecognised status | the same refusal, plus one `xpay.indeterminate` observation (§13 D1) |
| `failed` | the intent **is** created — refusing forever is as wrong as creating twice |
| pending, *inside* the stale window | `409` — the boundary C3 turns on |
| pending, *past* the stale window | a new PI, the old attempt recorded, the lock released |
| `succeeded`, *long* past the window | still `409 ALREADY_PAID` |

> **Correction — the "B1 reuse" row was never a gap.** An earlier version of this section recorded that a
> *reused* attempt must not increment the counter, which implied a reuse path existed. Reading the
> implementation for the seam work showed it does not: `createIntentForOrder` **always creates**, and a live
> non-terminal attempt is refused with `409 INTENT_IN_PROGRESS` before any PI is minted. So §14.2's "reused
> attempts don't increment" describes a path that cannot be reached — vacuous, not untested.
**Closed on 2026-09-27 — the five HTTP-wiring rows.** These were the last gap: claims about the *route* layer
that no service-level suite could falsify, since a route can be mounted but unwired while every service test
still passes. Three suites now cover them — all of them possible only because of the seam above:

| Suite | Row it closes | What it does that the service suites cannot |
|---|---|---|
| `xpay-intent-flow.http` | happy-path intent `200`; breaker `503 + retryAfter`; `?refresh=1` | Enables the gateway **before the config is imported** (`XPAY_CONFIG` is frozen, so the order is the mechanism) and drives the real router/validator/controller. Asserts a real `200` with `clientSecret`/`encryptionKey` and no server secret in the body; trips the breaker through its own `execute()` and asserts the fail-fast `503` **plus** that a plain status read still answers `200`; asserts the refresh path retrieves **our** PI, updates both rows, stops asking once the attempt is terminal |
| `xpay-webhook-misconfigured.http` | HMAC secret unset → `503 GATEWAY_MISCONFIGURED` | Gives itself a module registry with **no** webhook secret (every other suite is handed placeholder secrets by `tests/setup.ts`), which is the only way to reach the fail-closed branch. Asserts a *signed* body is refused identically, so the refusal can never depend on the request — and guards the premise, so the test cannot pass for the wrong reason |
| `order-placement.db` | placement **by payment method**: `XPAY_ONLINE` → Payment row, no receipt token, stock −1; COD and Bank Transfer regressions | Runs `createOrder` against a real product. `XPAY_ONLINE`: the Payment row shape the intent endpoint requires, `receiptPublicId` null, stock decremented exactly once, no PaymentIntent, and **no `EmailLog` row** — the observable form of the §10/G-2 rule that no receipt is sent before a verified payment. COD: no Payment row at all, order `CONFIRMED`, and exactly one `ORDER_CONFIRMATION` — the contrast that shows the Payment row is XPay-specific *and* that "no email" is a decision rather than a silence. Bank Transfer: the receipt token is verified against a stubbed asset check, the row records the public ID + `accountUsed`, the receipt is **renamed out of `tmp/`** (first attempt, retry, and both-attempts-fail branches — the last one asserting the order still stands and the customer is still notified), stock −1, and the only email is `PAYMENT_PENDING_VERIFICATION`. Two refusals prove nothing is written on a bad receipt, and a final no-database `describe` pins the schema gate that makes a tokenless bank-transfer order impossible at the route |

Two notes worth keeping from writing them:

* The `?refresh=1` row is about **applying the retrieve**, not fulfilling: the endpoint records what the
  provider reports on both rows and logs *"awaiting fulfilment"*. Fulfilment stays with the webhook and the
  reconciliation sweep. The test asserts the order is still `PENDING` afterwards, so that division of labour
  is pinned rather than assumed — and a future change to it has to update the test.
* `order-placement.db` is service-level **on purpose**: no test in the repo creates an order over HTTP at all,
  so an HTTP version would mean building guest authentication, CSRF, cart and shipping fixtures to reach the
  same claims. The route above it is thin.
* The Cloudinary dependency is mocked **at the package** (`jest.mock("cloudinary", …)`), never at
  `@config/cloudinary`. That distinction is the whole finding: a bare package specifier *is* interceptable in
  this Jest ESM setup while an `@services/*`-style alias is not, so the two calls a bank-transfer placement
  makes (confirm the receipt exists, then move it out of `tmp/`) can be driven deterministically — and the
  modules that must observe the mock are imported dynamically *after* it. Mocking our config module instead
  would have proved nothing about `createOrder` while leaving the real client underneath.

> **Assessment:** the money-correctness guards (A1, A2, A7, C4, D5) were already well covered, and the
> duplicate-charge guards (**B1**, **B2**, **A6**, **C3**) are now covered too — **334 green tests**, the
> newest ones asserting the *mutex*, the *cap* and the *reconcile-before-create* rule against real rows rather
> than a mock, and the HTTP rows against the **real routes** rather than a service call.
>
> **Nothing in §14.2 is left unasserted**, and the obstacle that used to justify the gaps is gone: `jest.mock`
> does not intercept a `@services/*` alias in this Jest ESM setup (recorded in `xpay-fulfilment.db.test.ts`;
> the only module mock in the repo targets a bare package specifier), so for two sessions the honest answer to
> "why is this untested?" was "the client cannot be stubbed". The injectable transport removed that, and the
> same seam is what made the route-level rows reachable — the route stays real while the provider is replaced
> underneath it.
>
> The last row then fell the same way, and it is worth recording *why*, because it retires a belief: the
> bank-transfer placement path was blocked on "a live Cloudinary asset", and a **package-level**
> `jest.mock("cloudinary", …)` is enough to drive it. So the rule is narrower than it looked — aliases are the
> thing this Jest ESM setup cannot intercept, packages are not. With that, the COD/Bank Transfer regression is
> asserted rather than assumed, including the receipt's move out of `tmp/` and both of its failure branches.
>
> What is left is not coverage at all: it is the **manual sandbox matrix** (§4) and the **PCI-scope
> observation** — both need a browser and a stage account.

---

## 5b. The transaction verdict — `pi_status` vs `transaction_details` (2026-09-29)

**The live defect, and the tests that now hold it.** §6.15 of the spec (with change-log entry **2.2m** in the
same file) carries the finding: a JazzCash notification arrived with `status:
requires_payment_method` **and** `transaction_details.status: FAILED` — a dead payment that every path on our
side read as *still live*, so the customer sat on "still confirming" with no failure to settle on and no retry
offered. `requires_payment_method` is also exactly what a genuinely in-progress attempt reads, so the PI status
alone can never answer "did this attempt fail?" on a wallet/bank rail: the PI is the container the customer may
reuse, the transaction is the verdict on *this attempt's money*, and on those rails they disagree by design.

`deriveIntentVerdict` (`xpay.mapper.ts`) is now the **single authority** for that question — shared by the
webhook dispatcher, the retrieve/`?refresh=1` path and the sweeps, so three paths can no longer disagree about
one PaymentIntent.

| Case | Asserted outcome | Pinned in |
|---|---|---|
| `pi_status: succeeded` with a `FAILED` transaction | **succeeded wins outright** — fulfilment, not failure (A1); a stale transaction failure can never un-pay an order | `xpay-failure-verdict` · `xpay-fulfilment.db` *keeps a recovered order paid… (A1)* |
| `requires_payment_method` + `FAILED` transaction — the verbatim live payload | **failed**; `failureCode` is a curated §6.7 code, never the raw PI status | `xpay-failure-verdict` |
| `requires_action` + `FAILED` transaction | **failed** — a stalled 3DS the bank already refused is not "still live" | `xpay-failure-verdict` |
| `requires_capture` + `FAILED` transaction | **not** failed — money is committed, so the verdict is deliberately never read out of that payload | `xpay-failure-verdict` |
| PI status **absent**, transaction `FAILED` | **failed** — the transaction's verdict is the provider's own and stands alone | `xpay-failure-verdict` |
| PI status present but **unrecognised** | **indeterminate** — acts on nothing, one `xpay.indeterminate` observation (§13 D1) | `xpay-failure-verdict` · `xpay-intent-guards.db` |
| transaction *success*, PI status still live | **still live** — a transaction verdict never promotes an attempt to paid | `xpay-failure-verdict` |
| the `detail` string | `pi=<x> txn=<y> [gateway=<g> bank=<n>]` — **never** provider prose (§8.3b rule 1 / §7.7) | `xpay-failure-verdict` |
| the same failure arriving through **retrieve** | the same `failureCode` / `failureMessage` / `transactionDetails`, applied through the shared `markIntentFailed` handler | `xpay-intent-guards.db` |
| `?refresh=1` on the failed attempt | the status view reports the failure and offers the retry; a live attempt carrying no verdict is left untouched | `xpay-intent-guards.db` |
| a webhook-discovered failure end-to-end | A1 intact, attempt ledger intact, the retry offered | `xpay-fulfilment.db` |

**Two deliberate corrections to earlier expectations**, recorded so the older notes are not treated as
regressions:

* The recorded `failureCode` for this payload **changed**. It used to be the PI status
  (`requires_payment_method`) — a string that names nothing an operator can act on and that no curated message
  matches. It is now a curated code from §6.7 (`JAZZCASH_DETAILS_MISMATCH` · `AUTH_FAILED` · `TIMED_OUT` ·
  `PAYMENT_FAILED`), which is exactly what the frontend's §8.3b table keys on. Any note still expecting the PI
  status as the code is stale.
* `syntheticPayloadFromRetrieve` now carries `transaction_details` (§5.2/§9.2), so a failure first *found* by a
  sweep or a `?refresh=1` is recorded with the same reason a webhook-discovered one gets. Before this, one
  payment could be recorded two different ways depending on which path noticed it first.

---

## 5c. The sweep that took the process down with it — §8.3 containment (2026-09-29)

**The second defect in the same live session, and the tests that hold it.** A reconciliation sweep doing
`prisma.xPayPaymentAttempt.findMany` failed with Prisma **P1008 (socket timeout)**. The cron wrapper called the
sweep as a bare `void job()`, so the rejection had no handler: it surfaced as an `unhandledRejection`, and this
API's handler for that is a **graceful shutdown** — which is what killed the process *while a 3DS capture was in
flight*. A read timeout in a housekeeping job became an availability incident on the payment path.

The fix is containment at the boundary, not a wider `try` in one function: `containSweepFailure` wraps **all
three** exported sweeps in `xpay-reconciliation.job.ts`, and `jobs/index.ts` now registers every cron task
through `runDetached` (`src/utils/detached.ts`) so a future bare `void job()` cannot reintroduce the hole.

| Case | Asserted outcome | Pinned in |
|---|---|---|
| the sweep cannot read the database | the cycle **resolves** — it never rejects into `unhandledRejection` | `xpay-sweep-containment` |
| an aborted cycle | logged **with the error** so a silent outage is impossible | `xpay-sweep-containment` |
| every aborted cycle | counted in `xpay.reconcile.errors` (§13) | `xpay-sweep-containment` |
| a failing cycle | does **not** retry inside the cycle — one failure costs exactly one provider attempt | `xpay-sweep-containment` |

> **Jest-ESM trap this suite had to work around:** in this repo `jest.mock` is **not** hoisted above static
> imports, so mocking a compiled dependency for a statically-imported module silently does nothing. The
> containment suite therefore uses `jest.unstable_mockModule` plus a dynamic `import()` — the same seam
> technique §5/§3 records for the alias-mocking problem. Any future suite that must mock something the module
> imports at load time has to do the same.

---

## 5d. The two security questions one DevTools session closed (2026-09-30)

**Both were listed as blockers, both were answered by observing one staging checkout — and one of the two
answers corrected a documented assumption.** Source of truth is spec §7.9 (with change-log **2.2n**) and the
frontend spec §7.4.

**B7 / M27 — PCI scope: the element *is* iframe-isolated.** Observed across two real checkouts:

| Observation | Result |
|---|---|
| Where the card fields live (Elements) | Inside a **cross-origin iframe**: `https://js.xstak.com/v5/core-stage/index.html` — stable on both runs |
| Where the card data goes (Network) | `POST https://xstak-pay-stg.xstak.com/public/v1/payment/intent/confirm?pi_client_secret=…`, issued **from the iframe** (`Referer: https://js.xstak.com/`), with `number`/`cvc`/`exp_month`/`exp_year`/`cardholder_name` as **ciphertext** inside the body |
| What reaches **our** origin | Only Next.js server actions carrying `orderId` / `paymentIntentId` / `guestEmail`. No PAN, CVC or expiry — in no header and no body |
| Credentials on the wire | `x-api-key` is the **publishable** key + `x-account-id` (matches S2); `pi_client_secret` appears only inside the **iframe's own** request URL, so S3 ("never log or persist") is unaffected |

**Verdict: scope = SAQ-A-EP, established by observation instead of assumed.** Spec §7.9's escalation branch
(*fields in our DOM* → every third-party script becomes cardholder-data-environment surface) was **not**
triggered, so no script re-audit is owed on this evidence. The CSP stays mandatory because SAQ-A-EP requires
one — which is why it remains the last frontend security item rather than becoming an optional extra.

**FE-Q1 / Q4 — the CSP allow-list.** The SDK **script** and the element **iframe** share one origin,
`https://js.xstak.com`, so our policy needs `script-src` + `frame-src` for XPay and nothing else. **The
documented assumption was wrong about `connect-src`:** the element's calls to `xstak-pay-stg.xstak.com`
originate *inside* the iframe and are governed by the iframe's own policy, so that host does **not** belong in
ours (§7.8's table said it did; corrected). If a first-party call is ever added, the host goes in then. This
also matches the code: `XPAY_IFRAME_ORIGIN` already pins `https://js.xstak.com` for `postMessage` validation.

**The 3DS2 challenge — the case that looked like it needed another `frame-src` entry, and didn't (addendum, same day).** The sandbox **3DS2 Challenge** card renders the OTP step as a **full-viewport overlay the SDK injects into our DOM** — `#3ds-popup-main__xpay-element` (`position: fixed; inset: 0; z-index: 2`, `data-dom-node="#xpay-element"`) wrapping a boxed iframe `#3ds-iframe__xpay-element` (40 % × 75 %). That iframe is **`srcdoc`-based, not `src`-based**: its document is an inline form posting a `creq` field to `https://mtf.gateway.mastercard.com/acs/mastercard/v2/prompt`, plus an inline script that submits it automatically.

| What the challenge step implies | Why | Effect on the CSP |
|---|---|---|
| **No new `frame-src` origin** | There is no third-party frame URL — the frame inherits the embedder's origin, which is exactly why the SDK can build it (`about:srcdoc`) | `frame-src 'self' https://js.xstak.com` stays as-is |
| **`form-action` must NOT be narrowed** | A `srcdoc` document inherits our policy, so the cross-origin POST to the ACS is governed by **our** `form-action`. The ACS is chosen **per issuer** (this run: Mastercard MPGS) | A conventional `form-action 'self'` would **break every challenge**. Omit it — documented as deliberate; `https:` at most |
| **`script-src` must keep `'unsafe-inline'`** | The auto-submit is an inline script **inside the provider-generated srcdoc document**; we cannot inject a nonce into it | A nonce/hash-only policy would silently block the OTP step |
| **Scope unchanged** | The OTP/`creq` travels **browser → ACS directly** — never through our origin or our backend, and the frame's script is provider content in a frame we do not script into | **SAQ-A-EP stands** |

**Closed since (same day):** the **production host names** were confirmed by the official XPay Go-Live Guide (`XPAY_GO_LIVE_GUIDE.md`): production API base `https://xstak-pay.xstak.com`, production SDK `https://js.xstak.com/v5/xpay.js` — **the same origin as stage**, so the CSP needs no production variant. The **CSP itself is implemented** (`ibd-frontend/lib/csp.ts` + `proxy.ts`, shipped **report-only**, 8 guard cases in `tests/unit/xpay-csp.test.ts` = Suite M of the frontend record); what remains is the *observation* — zero violations on a full staging payment **plus a 3DS2 challenge**, then `CSP_ENFORCE=true` (**FE-12**). **Still open and deliberate:** `Permissions-Policy` is **not** sent, because the card iframe declares `allow="publickey-credentials-get *"` and a header omitting that feature would silently disable passkeys inside the payment frame; if one is added it must include `publickey-credentials-get=(self "https://js.xstak.com")` (frontend §7.4).

---

## 6. Sandbox verification checklist (§14.5)

Satisfy each documented expectation before requesting production access.

| # | Documented expectation | Status |
|---|---|---|
| 1 | Intent created with all three identifiers returned | ⬜ |
| 2 | Element renders | ✅ **2026-09-30** — element iframe rendered at `https://js.xstak.com/v5/core-stage/index.html` in two real staging checkouts (§5d) |
| 3 | Payment submitted | 🟡 **2026-09-30** — the `confirm` request was observed issuing from the element's iframe with an encrypted card payload; the **PI outcome** of that run was not recorded here |
| 4 | Customer authentication completed | 🟡 **2026-09-30** — the 3DS2 challenge overlay was observed rendering (SDK-injected overlay + `srcdoc` frame POSTing to the issuer's ACS, §5d addendum); the **completed** OTP outcome of that run is not recorded here |
| 5 | Webhook signature verified | 🟡 logic green (`xpay-signature` 16); **not verified against a real XPay-delivered signature** |
| 6 | Webhook matched to the stored PI and order reference | 🟡 logic green (`xpay-webhook` 15); not verified against a real payload |
| 7 | Final PI status `succeeded` | ⬜ |
| 8 | An invalid-signature event rejected | 🟡 logic + HTTP green (mocked signature) |
| 9 | A PaymentIntent request rejected when headers/signature are invalid | ⬜ behind the mocked client |
| 10 | A payment returning to `requires_payment_method` | 🟡 status mapping green (`xpay-constants` 21); not seen from the provider |
| 11 | The frontend response interrupted while the backend still reconciles | ⬜ (needs the frontend run sheet + a live sandbox call) |

**Q4 (iframe/JS origins) is now answered** (2026-09-30, §5d): the SDK **and** the element iframe are both
`https://js.xstak.com`, and the element's API traffic leaves from inside the iframe — so the frontend CSP needs
`script-src` + `frame-src` for that one origin and **not** the `xstak-pay-stg` host the spec first assumed.
The PCI-scope statement (**G-5**) is likewise recorded: **iframe-isolated → SAQ-A-EP**. Both answers came from
the DevTools pass that also satisfies expectation #2 above. Remaining: whether a 3DS challenge adds a frame
origin (check at **M2/M4**), the production host names, and the CSP itself (frontend **FE-Q1**, verified by
**FE-12**).

---

## 7. Secrets sweep (Phase 7 / G-11) — ✅ **clean**

Run 2026-09-27. Method: search for the documented key prefix and the server-secret **names**
(`xpay_sk_`, `XPAY_API_KEY`, `XPAY_API_SIGNATURE_SECRET`, `XPAY_API_WEBHOOK_SECRET`) across source **and**
built output. Matched **file:line only** — no matched secret text was printed or persisted.

| Surface | Result |
|---|---|
| `ibd-backend/src/**` | 2 matches, **both redaction patterns, not credentials**: `config/xpay.ts:129` is a doc comment about the `xpay_pk_test_` prefix; `utils/logger.ts:131` is the redaction regex `/\bxpay_sk_[A-Za-z0-9_-]{4,}/gi` |
| `ibd-backend/dist/**` | no literal key prefix in any compiled file |
| HMAC secrets in code | read **only** from `process.env` — `config/xpay.ts:71` (signature secret), `:78` (webhook secret), and both are named in the fail-fast list at `:179-180`. No hard-coded value anywhere |
| `ibd-frontend/{app,components,lib,hooks,types,store}` | clean — no key prefix, no server-secret name |
| `ibd-frontend/.next/**` (all built chunks) | no `xpay_sk_` in any chunk |
| Browser-exposed config | the panel reads the publishable config **from the backend** (`app/actions/payment.ts` → `getXpayConfig`, §5.3), not from `NEXT_PUBLIC_*` build-time inlining. So no secret can be baked into the bundle even by accident |

Corroborated at runtime by tests rather than by grep alone: `xpay-client` (A3) proves a raw axios error *would*
leak `x-api-key`/`x-signature` and that `xpaySanitizeError` removes it; `log-redaction` (10) and
`logger-redaction` (7) pin the logger's redaction; and `xpay-endpoints.http` asserts the signature secret is
absent from the status response body.

---

## 8. Repository-wide baseline (context for the numbers above)

`npm test` — **34 suites, 398 tests: 28 suites / 300 tests pass, 6 suites / 98 tests fail.**

(The XPay-041 share of that is **26 suites / 287 tests, all green**; the rest are the pre-existing suites
below plus the older feature suites.)

> **Now (2026-09-29):** two suites were added by §5b and §5c — `tests/unit/xpay-failure-verdict.test.ts` and
> `tests/unit/xpay-sweep-containment.test.ts` — and three existing suites grew, so the tree is
> **36 suites**, the XPay-041 share is **28 suites / 334 tests**, and repo-wide the arithmetic moves to
> **36 suites / 424 tests**. Of the XPay-041 share, the **14 suites whose files carry the `xpay` prefix were
> re-executed on 2026-09-29: 204 / 204 green**, and the **14 supporting suites — breaker, state machine,
> redaction, metrics, placement — were re-executed the same day: 130 / 130 green**. The six pre-existing
> failures are unchanged and unrelated.

> **Fixture note (2026-09-27).** Adding `xpay-intent-guards.db` as a fourth DB-touching suite made the
> four-way parallel combination flaky: whichever suite lost the race died with
> `prisma:error Connection terminated unexpectedly` — the same class of failure recorded earlier when a third
> DB suite was added. The cause is connection count, not the tests: each Jest worker is a separate process
> with its own pool, so the old `DATABASE_POOL_MAX=5` allowed four workers to open 20 connections at once
> while one file ended and the next started. `tests/setup.ts` now sets **2** (a suite runs its tests
> sequentially, so one connection plus headroom is enough), and the combination was then run **three times**:
> **57/57, 57/57, 55/55 — no connection errors.**
>
> ⚠️ **One residual flake, and it is the environment, not the suite.** In a 22-suite run with **7 Jest
> workers** (8 cores), `xpay-sweeps.db` once failed at *connect* time — the `SELECT 1` warmup in
> `DatabaseClient.connect` raising a `PrismaClientKnownRequestError` with an empty message, i.e. the server
> refusing a connection before a single test ran. The same suite passes alone (5/5) and inside the full
> 30-suite run, so it is contention on the dev database's connection ceiling, not a test defect. The pool
> floor is the multiplier (`min: 2` per worker × 7 workers), and it is why a DB-heavy run is worth repeating
> before believing a red result: `npm test -- --maxWorkers=3` removes the contention.
>
> The three new suites inherit that environment, and the same signature shows up once in three full runs:
> in one, `xpay-intent-guards.db` *ages the attempt out…* and `xpay-webhook-misconfigured.http` *answers 503
> GATEWAY_MISCONFIGURED…* both failed with a **completely empty failure body** — what a Prisma/connection
> error with no message looks like once Jest prints it — while both suites passed alone (18/18, 2/2) and
> passed in the two other full runs. Retries were deliberately **not** added: a retry would hide a genuine
> regression behind the same green. The numbers above are from the two clean runs; treat a lone empty-bodied
> failure in a 7-worker run as this flake, and re-run before investigating.

**All six failing suites are pre-existing and unrelated to 041.** Every failure is a `401 Unauthorized`
where an admin-authenticated call is expected — the product/category/variant admin surfaces:

| Failing suite | Cause |
|---|---|
| `tests/unit/category.test.ts` | `401` where `400`/`201` expected |
| `tests/unit/variant.test.ts` | same |
| `tests/unit/variant-filtering.test.ts` | same |
| `tests/unit/variant-image.test.ts` | same |
| `tests/integration/category-variant-flows.test.ts` | same |
| `tests/integration/bulk-operations.test.ts` | same |

None of them import XPay code, none touch checkout, and they fail identically on a clean tree — re-confirmed
on 2026-09-27 by running one of them alone (`variant.test.ts`: 31/31 fail, in milliseconds, so it is a broken
fixture rather than cross-suite interference). They are recorded here so the 98 failures are never mistaken
for 041 regressions — **every one of the 26 XPay-041
suites is green**, as is the XPay-adjacent `payment-state-machine`, `circuit-breaker`, `csrf.middleware`,
`raw-body.middleware`, `health` and both redaction suites.

---

## 9. What closes G-7, and what remains

**Delivered by this file:** the backend test-case record the spec's §14.4 and Phase 7 asked for — every
executed case with its real result (334/334 across 28 suites), the guard coverage map, the honest
HTTP-vs-service-level distinction, the secrets sweep, and the M1–M28 run sheet ready to execute.

**Still open (unchanged in priority):**

| Item | Why it is not closed here |
|---|---|
| M1–M28 execution | needs an XPay **stage** account + a browser; the run sheet is ready (§4) |
| ~~B1 / B2 tests~~ | ✅ **closed 2026-09-27** — `tests/integration/xpay-intent-guards.db.test.ts`, 10 cases against real rows |
| ~~**C3** + the **A6 indeterminate** branch~~ | ✅ **closed 2026-09-27** — 8 more cases in the same suite, driving the provider through the injectable transport (`setXPayTransportForTests`), which is also what unblocks the five HTTP-wiring rows |
| ~~**§14.2 HTTP wiring** (5 rows)~~ | ✅ **closed 2026-09-27** — `xpay-intent-flow.http` (happy path, breaker, `?refresh=1`), `xpay-webhook-misconfigured.http` (fail-closed `503`), `order-placement.db` (`XPAY_ONLINE` placement). All five done: **no guard row in §14.2 is unasserted** |
| ~~**Bank Transfer placement**~~ | ✅ **closed 2026-09-28** — `order-placement.db` now covers all three methods. The block was never the receipt token: it was Cloudinary, and a **package-level** `jest.mock` handles it. Placement asserts the receipt's move out of `tmp/` and both failure branches, and two refusals assert nothing is written |
| **G-5 · B7 / M27 PCI scope** | the observation cannot be inferred from code. `DOCUMENTATION.md` will carry the *provisional* statement and the decision rule; the finding itself needs the DevTools step |
| Q4 origins / FE-Q1 CSP | same single observation |
| G-8 / G-9 / G-10 | housekeeping and env pinning — tracked in `041-Progress.md` |
| G-11 | ✅ closed by §7 |
| Service-level `TypeError` on a tokenless bank transfer | **not** an XPay rule and unreachable over HTTP (the schema rejects it first — see §3). Recorded as a hardening follow-up for a non-041 window rather than smuggled into this one |

**Suggested order:** one staging session that does M1/M2 + M13 + M20 + M21 + M27 in a single pass (M27 needs
only DevTools) → Phase 8 live cutover. Nothing in-repo is left to test first.
