# 041 - XPay Payment Gateway Integration (Backend)

> **Revision 2.2 (current) — rewritten against the official XPay (XStak) documentation and the merchant credentials supplied by XPay support, then hardened and reconciled with the reviewed architecture plan.** Revision 1.0 was written against public/third-party material describing a Stripe-style *hosted checkout*. The official developer guide, the OpenAPI specification, XPay support's `XPAY_INFO.md`, and XPay's own WooCommerce plugin prove that **XPay Pakistan is an embedded (onsite) element product with no hosted redirect page**. §3 documents this correction and its consequences.
>
> **What changed since 2.0:** revision **2.1** added the A/B/C/D security & reliability guard set (§5.1, §6, §7, §9, §12), and revision **2.2** adopted the external architecture review — granular provider error classes (**G1**), a ledger-as-DLQ model (**G2**), the method registry (**G3**), verification items **Q15–Q18** (**G4**), five new tests (**G5**), formal state-machine/mapper modules (**G7**), the consolidated go-live checklist (**G8**), and an explicit record of where we deliberately diverge from the reviewed plan (**§3.5**). See the Change Log for the full audit.

## Overview

Integration of **XPay** (PostEX's payment gateway, built on **XStak Pay**) for online payments in the Iqbal Book Depot storefront. Customers enter card/wallet details into **XPay Element** — XPay-hosted payment fields rendered inside our checkout — while our backend creates the PaymentIntent, verifies the webhook, and reconciles the result from XPay's API. XPay is PCI-DSS compliant and no raw card data ever reaches our servers or our code.

**Status**: Specification — awaiting approval (no code written yet)
**Priority**: High
**Estimated Effort**: 4–6 days (MVP: cards + wallets, embedded)
**Dependencies**: No code dependencies. The key decisions are settled (§17.1 + §17.2); the remaining items in §17.1 are verification tasks that do not block development.
**Supersedes**: `021-payfast-integration.md` (PayFast was never implemented)
**Related**: `023-online-transfer-payment-api.md`, `014-guest-checkout-backend.md`, `040-account-area-api.md`

> **Branching rule:** implementation runs on branch **`041-xpay-payment-gateway`** in both repos (matching this repo's `<spec-number>-<feature>` convention — e.g. `023-online-transfer-payment-api`, `039-online-transfer-payment`), cut from the current HEAD. Frontend counterpart: `041-xpay-payment-gateway` in `ibd-frontend`.

### Verified integration facts at a glance

| Fact | Value |
|---|---|
| Integration model | **Embedded element inside our checkout (onsite)** — explicitly *not* a redirect to a third-party payment page |
| Stage API base | `https://xstak-pay-stg.xstak.com` (paths under `/public/v1/...`) |
| Live API base | `https://xstak-pay.xstak.com` |
| Stage XAP portal | `https://xpay-app-stage.postexglobal.com/auth/login` |
| Stage account ID | `8b388311d2757009` (email `iqbalbookdepot06@gmail.com`) |
| Server auth headers | `x-api-key`, `x-account-id`, `x-signature` (HMAC-SHA256 over the serialized JSON body) |
| Webhook signature | header `x-signature`, HMAC-SHA256 over `JSON.stringify(payload)`, using a **separate webhook HMAC secret** |
| Single payment event | `PAYMENT_INTENT_NOTIFICATION` |
| PaymentIntent statuses | `requires_payment_method`, `requires_action`, `requires_capture`, `succeeded` |
| Web SDK | **v5** — `https://js.xstak.com/v5/xpay-stage.js` (test) / `https://js.xstak.com/v5/xpay.js` (live) |
| npm packages | `@xstak/xpay-element-stage-v5` / `@xstak/xpay-element-live-v5` |
| Currency | PKR |

---

## Table of Contents

1. [Scope & Goals](#1-scope--goals)
2. [Gateway Reference — XPay (XStak)](#2-gateway-reference--xpay-xstak)
3. [Architecture — Embedded Element (onsite)](#3-architecture--embedded-element-onsite)
4. [Database Changes](#4-database-changes)
5. [API Endpoints](#5-api-endpoints)
6. [Service Layer Design](#6-service-layer-design)
7. [Security Requirements (audit + XPay-specific)](#7-security-requirements-audit--xpay-specific)
8. [Reliability — Timeouts, Circuit Breaker, Reconciliation, Redis](#8-reliability--timeouts-circuit-breaker-reconciliation-redis)
9. [Order Lifecycle & State Machine](#9-order-lifecycle--state-machine)
10. [Emails & Notifications](#10-emails--notifications)
11. [Environment Configuration](#11-environment-configuration)
12. [Error Handling & Error Catalogue](#12-error-handling--error-catalogue)
13. [Monitoring, Metrics & Alerts](#13-monitoring-metrics--alerts)
14. [Testing Strategy](#14-testing-strategy)
15. [Implementation Phases](#15-implementation-phases)
16. [Rollback Plan](#16-rollback-plan)
17. [Open Questions & Decision Log](#17-open-questions--decision-log)
18. [References](#18-references)

---

## 1. Scope & Goals

### 1.1 In Scope (MVP)

| ID | Requirement |
|----|-------------|
| FR-XPAY-01 | A third checkout payment option — **"Pay Online (Card / Wallet)"** — alongside COD and Bank Transfer |
| FR-XPAY-02 | The backend creates the XPay **PaymentIntent** server-side and returns **only** `pi_client_secret` + `encryptionKey` to the checkout |
| FR-XPAY-03 | XPay Element renders inside our checkout step; the customer pays **without leaving the site** (no redirect) |
| FR-XPAY-04 | Payment confirmation is authoritative **only** from a **signature-verified `PAYMENT_INTENT_NOTIFICATION` webhook**, corroborated by XPay's Retrieve PaymentIntent API |
| FR-XPAY-05 | An order is marked `PAID` / `CONFIRMED` only when the verified webhook reports `status: succeeded` **and** the webhook amount matches our order total |
| FR-XPAY-06 | Failed attempts leave a **retryable** order (same order, no duplicate order/promo usage) |
| FR-XPAY-07 | Guest checkout works end-to-end |
| FR-XPAY-08 | COD and Bank Transfer flows are completely unaffected |
| FR-XPAY-09 | Full test-mode support with the official XPay test cards/credentials; switching to live is a credentials + URL change only |
| FR-XPAY-10 | **MVP scope: Card and JazzCash.** Raast (RTP/DQR) and EasyPaisa follow once payment testing is cleared — EasyPaisa is additionally untestable in stage |

### 1.2 Out of Scope (Deferred)

| Item | Target |
|---|---|
| Tokenization / saved cards / 1-click repeat purchase | Phase 2 (webhook delivers `token.id`; schema-ready) |
| Admin refund UI | Phase 2 — API call spec'd in §5.5, schema-ready now |
| Manual capture (`capture_method: manual`) | Not used — XPay auto-captures by default, which is what we want |
| Google Pay, Raast (RTP/DQR), JazzCash | Later phases; §2.7 records the values so they are additive |
| Multi-currency (PKR only) | Not planned |
| Redis / job queues | Deferred with rationale (§8.4) |
| XPay "Payment Links" (no-code) | Not applicable to our checkout |
| **BIN discounts** (`apply_bin_discount`, `tax_info`, `applied_bin`, `binDiscount`/`onBinDiscount`, `GET /public/v1/bin/config/{bin}`) | **Not implemented — future/additional feature.** We never send `apply_bin_discount`/`tax_info` and never pass `piClientSecret` to the element (§2.3). Documented in §2.9 purely as a later-phase option |
| Payment routing (`metadata.rule_attribute`, `gateway_instance_id`) | Not used in MVP — a single default gateway; recorded for a later phase |

### 1.3 Success Criteria

- A test-mode card payment completes with **no page navigation away from our checkout**, and the order becomes `PAID`/`CONFIRMED` from the verified webhook.
- A declined card (expiry `05/39`) leaves the order retryable with a curated message and no state corruption.
- Duplicate/replayed webhook deliveries never double-fulfil, double-restock or double-email.
- No `x-api-key`, API signature secret, or webhook HMAC secret appears in the frontend bundle, in logs, or in any API response.
- If XPay is unreachable, checkout degrades gracefully (online option disabled; COD/Bank Transfer unaffected) and nothing hangs.

---

## 1.4 Additional features (backlog) — XPay capabilities deliberately excluded

These are documented XPay capabilities we are **not** implementing in this spec. Each entry records its building blocks so a later phase is **additive rather than a research project**.

| Capability | XPay building blocks (for the later phase) | Why deferred |
|---|---|---|
| **BIN discounts / card-brand offers** | `apply_bin_discount: true`, `tax_info: { rate, type }`, `applied_bin` (merchant-applied BIN), `piClientSecret` at element init, `binDiscount`/`onBinDiscount` events, `GET /public/v1/bin/config/{bin}` | **Product-owner decision (2026-09-22): NOT implemented.** It requires merchant-side BIN/discount configuration in XPay and introduces an order-summary mutation path we do not need for launch. We never send these fields (§2.3) |
| Payment routing | `metadata.rule_attribute`, `gateway_instance_id`, `GET /public/v1/payment/routing/rules/gateway` | A single default gateway is sufficient; routing is a multi-acquirer optimisation |
| Tokenization / saved cards / 1-click repeat purchase | `metadata.reason: "token"` on the PI, `token.id` from the verified webhook, saved-token management endpoints, saved-card 3DS | Phase 2 — needs customer records and a saved-cards UI |
| Google Pay · BaadMay BNPL · Raast (RTP/DQR) · JazzCash BNPL · EasyPaisa | `payment_method_types` / `paymentMethods` values per §2.7 | Owner-scoped: **Card + JazzCash first**; Raast and EasyPaisa immediately after clearance (EasyPaisa is untestable in stage) |
| Subscriptions / XPay Billing | Billing plans, meters, proration, subscription webhooks | No recurring products today |
| Payment links (no-code) | Dashboard-created shortened URLs | Our checkout is in-app |
| B2B hosted payment page | B2B Payments API (redirects the customer to an XPay-hosted page) | Not a B2C checkout path |
| Refunds | `POST /public/v1/refund` (+ the EasyPaisa refund public key registration) | Phase 2, after payment-test clearance (§1.2, §5.5) |

> **Rule:** nothing in this backlog leaks into the MVP implementation. If an implementer finds themselves adding `apply_bin_discount`, `tax_info`, `piClientSecret` or `gateway_instance_id` to a request, that is out of scope — stop and raise it.

---

## 2. Gateway Reference — XPay (XStak)

Sources: official developer guide (`docs.postexglobal.com/guide`), the XPay OpenAPI specification (`docs.postexglobal.com/openapi.yaml`), the PostEx docs LLM export (`/llms.txt` → `/api/page`), the sample repo `XStakCommerce/xpay-element-public-demo`, the production reference integration `XStakCommerce/XPay-Woocommerce-Plugin` (branch `develop`), and **`XPAY_INFO.md` — the stage credentials supplied by XPay support**. Each fact below is traceable to one of these; anything unconfirmed is marked ❓ and tracked in §17.1.

### 2.1 Environments & credentials

| Environment | API base URL | Web SDK | npm package |
|---|---|---|---|
| **Stage** | `https://xstak-pay-stg.xstak.com` | `https://js.xstak.com/v5/xpay-stage.js` | `@xstak/xpay-element-stage-v5` |
| **Live** | `https://xstak-pay.xstak.com` | `https://js.xstak.com/v5/xpay.js` | `@xstak/xpay-element-live-v5` |

All API paths hang off `/public` (e.g. `/public/v1/payment/intent`).

| Credential | Used by | Where it lives | Notes |
|---|---|---|---|
| **API key** (`x-api-key`) | Backend → XPay API | `XPAY_API_KEY` (server env) | Format observed in the reference plugin: `xpay_sk_test_…`. Generate in **XAP → Store Settings → Keys** |
| **Account ID** (`x-account-id`) | Backend → XPay API | `XPAY_ACCOUNT_ID` (server env) | Stage value supplied: `8b388311d2757009` |
| **API signature secret** (HMAC key) | Backend signing | `XPAY_API_SIGNATURE_SECRET` (server env) | 64-hex. **Server-only — never a client credential** |
| **Publishable key** | Frontend SDK init | `NEXT_PUBLIC_XPAY_PUBLISHABLE_KEY` | Format `xpay_pk_test_…`. Safe to publish |
| **Webhook HMAC secret** | Backend webhook verification | `XPAY_WEBHOOK_HMAC_SECRET` (server env) | **Separate secret** from the API signature secret. Copy from XAP → Store Info → Keys Details when configuring the webhook endpoint |
| **XAP portal (stage)** | Merchant admin | `https://xpay-app-stage.postexglobal.com/auth/login` | Account email `iqbalbookdepot06@gmail.com`; API keys are generated here |

**Environment integrity rule (from the docs):** the gateway, SDK artifact, API credentials and provider credentials must all belong to the **same** environment. Mixing stage credentials with the live script (or vice versa) is a documented cause of `Invalid credentials` failures — and XPay support's own message supplies the **live** SDK URL while giving us a **stage** account, which is exactly this trap. ❓ Tracked as Q2.

### 2.2 Server authentication — `x-signature`

XPay authenticates requests with three headers, and the signature is an **HMAC-SHA256 over the serialized JSON request body**:

```js
// Exactly as documented in "Authenticate XPay API requests"
const serializedPayload = JSON.stringify(payload);           // compact, no whitespace
const signature = crypto
  .createHmac('sha256', process.env.XPAY_API_SIGNATURE_SECRET) // API signature secret (NOT the API key)
  .update(serializedPayload)
  .digest('hex');                                              // lowercase hex

await fetch(`${baseUrl}/public/v1/payment/intent`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-api-key': process.env.XPAY_API_KEY,
    'x-account-id': process.env.XPAY_ACCOUNT_ID,
    'x-signature': signature,
  },
  body: serializedPayload,                                     // send THE SAME bytes you signed
});
```

**Hard requirements (documented failure modes):**
- Sign **the exact serialized body you send**. Do not mutate a field after signing, and do not re-serialize between signing and sending.
- Use the **API signature secret** as the HMAC key, not the API key.
- **Never** generate this signature in browser or mobile code.

> **Implementation consequence for us:** we must build the payload object once, `JSON.stringify` it once, sign that exact string, and use that same string as the request body. Our client wrapper will therefore accept a *pre-serialized* body rather than letting axios re-serialize (§6.1). The reference PHP plugin does the same (`hash_hmac('sha256', json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), …)`).
>
> ❓ Q3: PHP uses `JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE` flags, while the JS docs use plain `JSON.stringify`. These differ for strings containing `/` or non-ASCII. Our data (names, addresses) can contain both. We will implement plain `JSON.stringify` (documented for JS), avoid `/` in metadata values, and treat a `401`/signature rejection in testing as the signal to align flags with XPay's backend.

### 2.3 Create a PaymentIntent (the only request that starts a payment)

```
POST {XPAY_API_BASE_URL}/public/v1/payment/intent      (also at …/payment/intent/ in some examples)
Headers: Content-Type: application/json
         x-api-key: <XPAY_API_KEY>
         x-account-id: <XPAY_ACCOUNT_ID>
         x-signature: <HMAC-SHA256 of the exact serialized body>
```

**Minimum body used by the card flow (documented verbatim):**

```jsonc
{
  "amount": 500,                      // PKR 500  ← see the units note below
  "currency": "PKR",
  "payment_method_types": "card",
  "customer": {
    "name": "Ayesha Khan",            // required
    "email": "ayesha@example.com",    // required
    "phone": "+923001234567"          // required
  },
  "metadata": {
    "order_reference": "order-1001"   // our orderId / orderNumber — used to reconcile the webhook
  }
}
```

**Additional documented body fields:**

| Field | Purpose |
|---|---|
| `shipping` | `{ address1, city, country, province, zip }` — all marked **required** in the sample demo's payload |
| `capture_method: "manual"` | Authorize now, capture later (`requires_capture` → capture API). **We do not use this** (auto-capture is correct for a retail checkout) |
| `tax_info: { rate, type }` | ❌ **Not used** — BIN-discount/tax handling is a future/additional feature (§1.2). Our orders carry `taxAmount: 0`, so no tax fields are sent |
| `apply_bin_discount: true` | ❌ **Not used** — BIN discounts are deferred (§1.2). **Never send this** |
| `metadata.reason: "token"` | Tokenization flow — webhook then carries `token.id` |

**Response (the fields the next step needs):**

```jsonc
{
  "success": true,
  "responseStatus": "OK",
  "message": "Request processed successfully.",
  "data": {
    "_id": "xpay_pi_…",                 // PaymentIntent ID → store this; it reconciles the webhook
    "pi_client_secret": "xpay_pi_…_cs_…", // → return to the frontend
    "pi_status": "requires_payment_method",
    "encryptionKey": "…"                // → return to the frontend
  }
}
```

Documented merchant-backend obligations after creation:
1. **Store `data._id`** against `metadata.order_reference`.
2. Keep the complete API response **out of frontend logs**.
3. Return **only** `pi_client_secret` and `encryptionKey` to the trusted checkout frontend.
4. Use the PaymentIntent ID later to **reconcile webhook notifications**.

#### ✅ `amount` units — RESOLVED (product-owner decision, 2026-09-22)

**Decision: `amount` is PKR in major units, and any fractional total is rounded UP to the ceiling (whole rupees).**

Every official example treats `amount` as PKR in major units; the guide's hedge ("confirm the applicable unit, precision") is now closed by the product owner, who confirmed that **paisa amounts are not used in PKR** in this storefront. Where a decimal total does occur (e.g. `1499.50`), we send `1500` — never a truncated or rounded-down value, so the customer is never under-charged relative to the order total.

| Evidence | Value |
|---|---|
| Quickstart headline button + payload | `Pay PKR 500` alongside `"amount": 500` |
| Authenticate-XPay guide example | `"amount": 500, "currency": "PKR"` |
| Capture example | `{ "amount": 10 }` — "only add an amount if you need to capture partial amount" |
| Refund example | `{ "refunded_amount": 200 }` |
| Tokenization amount range | "**PKR 300 – PKR 3,000**" (a PKR range compared directly to the field) |
| BIN-discount tax worked example | PKR 1,000 order → discount 100 / tax 72 / total 972 — all whole PKR |

**The rule (implementation contract):**

```
amount sent to XPay = Math.ceil(order.total)      // PKR, whole rupees
roundingAdjustment  = amountSent - order.total    // persisted on the Payment row
```

- The rounding adjustment is **persisted** (`Payment.xpayRoundingAdjustment`) and logged whenever non-zero, so an auditor can always reconcile the order total against the amount charged.
- The **webhook amount check (§7.5)** compares `payload.amount` against `attempt.amountSent` (what we actually transmitted) — not against `order.total`. That keeps the check exact even when rounding was applied, and any unit mistake (e.g. a 100× paisa error) still surfaces immediately as a mismatch.
- The customer-visible total shown in the payment panel must be **the amount actually sent** (`amountSent`), so what they see is what is charged. If rounding changed the figure, the panel shows the rounded amount and the order summary notes it.
- `AMOUNT_PRECISION_UNSUPPORTED` is **removed** from the error catalogue (§12.1) — fractional totals are no longer an error path.

| Evidence | Value |
|---|---|
| Quickstart headline button + payload | `Pay PKR 500` alongside `"amount": 500` |
| Authenticate-XPay guide example | `"amount": 500, "currency": "PKR"` |
| Capture example | `{ "amount": 10 }` — "only add an amount if you need to capture partial amount" |
| Refund example | `{ "refunded_amount": 200 }` |
| Tokenization amount range | "**PKR 300 – PKR 3,000**" (a PKR range compared directly to the field) |
| BIN-discount tax worked example | PKR 1,000 order → discount 100 / tax 72 / total 972 — all whole PKR |

Against that, the guide hedges: *"The amount is expressed in the unit required by the XPay API. Confirm the applicable unit, precision, and optional fields…"*, and XPay's refund/capture pages repeat the same hedge. So this is **inferred, not contractually stated**.

**Our order data is `Order.total Decimal(10,2)`** (rupees + paisa), so the conversion is a real decision:

- **Primary rule:** send `amount` in PKR major units as a whole number, exactly as the examples do.
- **Fractional policy (confirmed):** round **up** to the ceiling. `1499.50 → 1500`. Persist and log the adjustment, and display the rounded figure to the customer.
- **Why ceiling and not fail-closed:** the owner confirmed paisa is not used in PKR pricing today, so this case is rare and a ceiling round is the safest of the cheap options — it never under-charges, and it never blocks a sale over a half-rupee.
- **Verification:** the webhook amount check (§7.5) compares against the transmitted `amountSent`, so any unit mistake remains unmissable in test mode.

### 2.4 Retrieve a PaymentIntent (server-side verification & reconciliation)

```
GET {XPAY_API_BASE_URL}/public/v1/payment/intent/details/{pi_id}
Headers: x-api-key, x-account-id          (the reference plugin sends NO x-signature on this GET)
```

This is our **out-of-band source of truth**. It matters because the docs are explicit that webhook *retry timing and event-order guarantees are not defined*, and they instruct merchants to *"retrieve the current XPay resource before making a permanent decision after an ambiguous or apparently stale notification."* It also powers the "check again" path when a customer's webhook hasn't landed yet.

The reference plugin wraps exactly this pair of calls (`create_intent` + `get_intent`) in its API class — i.e. this is the vendor-sanctioned server surface for a production integration.

### 2.5 Webhook — `PAYMENT_INTENT_NOTIFICATION`

**Endpoint configuration** (XAP → **Store Info** → **Keys Details** → webhook configuration): a public HTTPS URL on our backend, **no browser-user authentication in front of it**, then **copy the Webhook HMAC secret** and store it server-side.

**One payment event, case-sensitive:** `PAYMENT_INTENT_NOTIFICATION`

The docs state XPay sends it **regardless of whether the payment succeeds or fails**. For a standard 3DS payment it fires after the customer completes the 3DS step and the flow finishes.

**Representative (shortened) payload:**

```jsonc
{
  "type": "PAYMENT_INTENT_NOTIFICATION",
  "payment_intent_id": "xpay_pi_example",
  "refund_id": null,
  "amount": 500,                       // ← the amount we verify against our order total (§7.5)
  "currency": "PKR",
  "status": "succeeded",               // succeeded | (failure states)
  "customer": { "name": "…", "email": "…", "phone": "…" },
  "payment_method_types": "card",
  "transaction_details": {
    "status": "CAPTURED",
    "activity": []                     // contents vary by result
  },
  "metadata": { "order_reference": "order-1001" },   // ← our correlation key
  "mode": "test",                      // test | live — must match our configured environment
  "account_id": "{{account_id}}",
  "token": { "id": "…" }               // present ONLY for tokenization flows
}
```

**Conditional fields** (per the docs): `transaction_details.activity` varies with the outcome; `token` appears only when a reusable token is created; `metadata` appears only when supplied. **We must not require a conditional field before accepting and storing the core notification.**

**Verification — `x-signature`, HMAC-SHA256 over `JSON.stringify(payload)` with the Webhook HMAC secret** (documented Node recipe):

```js
const expectedSignature = crypto
  .createHmac('sha256', webhookSecret)
  .update(JSON.stringify(payload))
  .digest('hex');

const received = Buffer.from(receivedSignature, 'utf8');
const expected = Buffer.from(expectedSignature, 'utf8');
// length guard first — timingSafeEqual throws on length mismatch
return received.length === expected.length && crypto.timingSafeEqual(received, expected);
```

Steps: read payload + `x-signature` → compute expected → timing-safe compare → **reject on failure** → process only after verification.

> **Important nuance vs. revision 1.0:** XPay signs a **re-serializable JSON payload**, *not* raw bytes. The documented recipe and the reference plugin both re-serialize the parsed payload. This means a raw-body parser is **not** strictly required for the HTTP signature to verify — but we will still capture the raw body (§7.1) and verify against the raw bytes **first**, falling back to `JSON.stringify(parsed)`. That covers both the documented scheme and any future change to raw-body signing, and it costs one buffer reference.

**Merchant obligations for processing (documented):**
- Store the event identifier when provided.
- **Prevent a repeated notification from repeating the same business action** (idempotency).
- Correlate through the PaymentIntent / refund identifiers.
- **Retrieve the current XPay resource before making a permanent decision** after an ambiguous or apparently stale notification.
- Return a successful HTTP response **after the event has been accepted** for processing.
- Keep credentials, signatures and reusable payment tokens **out of logs**.
- ⚠️ *"Retry timing and event-order guarantees are not defined in this guide."* → duplicate and out-of-order deliveries are both possible; see §7.4 and §8.3.

### 2.6 PaymentIntent lifecycle & statuses

`pi_status` is the field to read for the next merchant action:

| Status | Meaning | Our action |
|---|---|---|
| `requires_payment_method` | No usable payment method yet. **Initial status**, and the status a PaymentIntent **returns to after a failed attempt**. | Let the customer retry — the same PaymentIntent is reusable |
| `requires_action` | Customer must complete authentication (3DS). | Stay in the flow; **the XPay Element/SDK handles it** — we do not intervene |
| `requires_capture` | Authorized, awaiting capture (`capture_method: manual`). | Not used by us |
| `succeeded` | Payment captured successfully. | **Reconcile + fulfil** (only via verified webhook) |

Automatic-capture path (ours): `requires_payment_method` → `requires_action` (when 3DS is required) → `succeeded`, and a failed attempt loops back to `requires_payment_method`.

> The docs stress reading the **exact** `pi_status` value XPay returns. We store it verbatim on the Payment row rather than translating it, and derive our own `PaymentStatus`/`OrderStatus` from it per §9.1.

### 2.7 Payment methods — **three** vocabularies, not two ⚠️ (corrected 2026-09-29)

A documented trap, and revision 2.2 fell into it: **`payment_method_types` (Payments API) and `paymentMethods` (Web SDK) are not interchangeable — and there is a *third* vocabulary.** The hosted-checkout list (`payment_methods` on the B2B API and payment links: `card | easypaisa | jazzcash | googlepay | dqr`) is **not** accepted by `POST /public/v1/payment/intent`. Revision 2.2 sourced the API value from that list, and that single mistake is what broke JazzCash in stage (§6.14).

A value-by-value probe of the sandbox endpoint (`scripts/probe-xpay-methods.ts`, kept in the repo: re-run it before adding a method) established the Payments API enum exactly:

| `payment_method_types` sent | Endpoint answer |
|---|---|
| `card` · `bank` · `token` | accepted |
| `wallet` · `jazzcash` · `jazzcash-wallet` · `easypaisa` · `easypaisa-wallet` | **400** — `"payment_method_types" must be one of [card, bank, token]` |

So there are exactly **three** values, and a wallet payment is an intent of type **`bank`**: *which* wallet the customer then sees is the element's decision (`paymentMethods: ['jazzcash']`), never the intent's.

| Method | PaymentIntent `payment_method_types` | Web SDK `paymentMethods` value | Platform support |
|---|---|---|---|
| Card | `card` (verified) | `card` | Web, RN, Android, Flutter, Swift |
| JazzCash | `bank` (verified — a wallet rail on a bank-type intent) | `jazzcash` | Web, RN, Android, Flutter, Swift |
| EasyPaisa | **not established** — untestable in stage, so the method stays `enabled: false` | `easypaisa` | Web, RN, Android, Flutter, Swift |
| Google Pay | **not established** — method disabled | `googlepay` | Web, Flutter only |
| BaadMay | **not established** — method disabled | `bnpl` | Web, Flutter only |
| Raast Request to Pay | **not established** — method disabled | `rtp` | Web, Flutter only |
| Raast Dynamic QR | **not established** — method disabled | `dqr` | Web, Flutter only |
| JazzCash BNPL | **not established** — method disabled (not embedded) | — | **server-to-server wallet session + redirect flow** |
| Saved token | `token` (accepted by the endpoint; flow not built) | — | Tokenization |

Hosted-checkout vocabulary (`payment_methods`, B2B API / payment links **only** — never sent as `payment_method_types`): `card`, `easypaisa`, `jazzcash`, `googlepay`, `dqr`, plus `bank`, `wallet`, `raast`, `bnpl`, `jazzcash-bnpl`.

**Rules:**
- Only methods **configured for our merchant account** can be displayed and processed (configured in XAP → **Gateways**, and JazzCash requires our JazzCash credentials there).
- Omitting `paymentMethods` shows **all** configured methods (including Raast flows).
- Card details must stay **inside** XPay Element — the docs explicitly forbid adding our own card number/expiry/CVV fields around the element.
- JazzCash is the one method that may require our credentials to be added in the XPay dashboard before it appears at checkout (per `XPAY_INFO.md`).
- **EasyPaisa does not work in the XPay test environment** — it can only be verified against live credentials.

**MVP decision:** create the PaymentIntent with the method the customer chose, and restrict the element to that method via `paymentMethods`. Start with `card` + `jazzcash` (+ `easypaisa` once live credentials exist). Wallets/BNPL/Raast are additive later (§1.2).

> ### G3 — Model the methods as a **registry**, not if/else branches (adopted from the reviewed plan §30–31)
>
> `src/services/xpay.constants.ts` holds exactly one entry per method, and every call site reads from it — no method-specific branching in controllers or components:
>
> ```ts
> type XPayPaymentMethodConfig = {
>   /**
>    * Value sent as `payment_method_types` on the PaymentIntent (API).
>    *
>    * Must be one of `XPAY_INTENT_METHOD_TYPES` (`card` | `bank` | `token`) — or `null` when
>    * the correct value has NOT been established with the provider. `null` is deliberate:
>    * `resolveCheckoutMethod` refuses to send it, so a guessed value can never reach XPay
>    * and come back as a customer-visible "method unavailable" (§6.14).
>    */
>   apiValue: XPayIntentMethodType | null;
>   /** Value passed to the SDK element's `paymentMethods` option (UI) */
>   sdkValue: string;
>   /**
>    * How the customer completes this method. NOT all XPay methods are embedded —
>    * JazzCash BNPL is server-to-server + redirect today, and future methods may
>    * introduce saved-token flows. Recording the mode here prevents a later
>    * "assume it's an element" mistake that would break the checkout silently.
>    */
>   integrationMode: 'embedded' | 'redirect' | 'server-to-server' | 'saved-token';
>   /** Merchant-account availability; flipped after XAP gateway configuration */
>   enabled: boolean;
> };
>
> export const XPAY_METHODS: Record<string, XPayPaymentMethodConfig> = {
>   // `bank`, not the hosted-checkout spelling `jazzcash-wallet` — and verified, not inferred.
>   card:          { apiValue: 'card',  sdkValue: 'card',      integrationMode: 'embedded', enabled: true  },
>   jazzcash:      { apiValue: 'bank',  sdkValue: 'jazzcash',  integrationMode: 'embedded', enabled: true  },
>   easypaisa:     { apiValue: null,    sdkValue: 'easypaisa', integrationMode: 'embedded', enabled: false },
>   googlepay:     { apiValue: null,    sdkValue: 'googlepay', integrationMode: 'embedded', enabled: false },
>   bnpl:          { apiValue: null,    sdkValue: 'bnpl',      integrationMode: 'embedded', enabled: false },
>   raast_rtp:     { apiValue: null,    sdkValue: 'rtp',       integrationMode: 'embedded', enabled: false },
>   raast_dqr:     { apiValue: null,    sdkValue: 'dqr',       integrationMode: 'embedded', enabled: false },
>   jazzcash_bnpl: { apiValue: null,    sdkValue: 'n/a',       integrationMode: 'server-to-server', enabled: false },
> };
> ```
>
> **Rules:** only `enabled && integrationMode === 'embedded'` methods may be offered in the MVP checkout; an `apiValue` of `null` is a **hard block** on creating an intent for that method (never a fallback to a guess), and `enabled` is driven by the same config the `/payments/xpay/config` endpoint exposes. Enabling a non-embedded method later is a **new integration**, not a config toggle (the registry records that explicitly), and enabling a disabled one requires **first** establishing its `payment_method_types` value against the provider (§2.7).

### 2.8 Test data (official, from XPay support + the docs)

| Card number | Expiry | CVV | Expected behaviour |
|---|---|---|---|
| `5123456789012346` | `01/39` | `100` | 3DS frictionless — **no OTP screen** |
| `5123450000000008` | `01/39` | `100` | 3DS **challenge** — a dropdown selects the auth step; no fixed OTP |
| `5506900140100305` | `01/39` | `100` | 3DS1 (supplied by support) |
| `4440000009900010` | `01/39` | `100` | Successful Visa 3DS2 challenge |
| `4508750015741019` | `01/39` | `100` | Success — not enrolled in 3DS2, falls back to 3DS1 |
| `2223000000000007` | `01/39` | `100` | Successful card payment |
| `4012000033330026` | `01/39` | `100` | **Expected to FAIL** — 2DS performs no authentication, which is not permitted for this flow in Pakistan |

- **Decline path:** use expiry **`05/39`** (documented: "use expiry `05/39` to test a transaction that fails because of the supplied expiry scenario"). Support confirms `01/39` = success, `05/39` = decline.
- **CVV:** `100`.
- **JazzCash:** CNIC `345678` + phone `03123456789` → success; phone `03123456780` → failure.
- **EasyPaisa:** unsupported in test mode.
- **Default test gateway:** a test **MPGS / Bank Alfalah** integration ships with the XPay test account, so the cards above work without extra setup.
- **Required identifiers to store per test order** (documented): merchant order reference, PaymentIntent ID, XPay customer ID, refund ID, webhook event identifier. **Never** store card values, API secrets, webhook secrets or full tokens in logs.

### 2.9 Other documented server APIs (for later phases / support tooling)

| Operation | Endpoint | Body |
|---|---|---|
| **Refund** (all or part) | `POST {base}/public/v1/refund` | `{ "payment_intent_id": "xpay_pi_…", "refunded_amount": 200, "reason": "Customer returned one item", "metadata": { "order_id": "order-1001" } }` |
| Capture (manual flow only) | `POST {base}/public/v1/payment/intent/capture?pi_client_secret=…` | `{ "amount": 10 }` (partial only) |
| Retrieve PaymentIntent | `GET {base}/public/v1/payment/intent/details/{pi_id}` | — |

Refund guidance: store the XPay refund identifier, associate it with the original PaymentIntent and our order, record the requested amount and reason, process the verified webhook notification, and **update customer-facing state only from accepted XPay results**. The docs also require the **EasyPaisa refund public key** to be registered in the EasyPaisa portal before EasyPaisa refunds are possible (recorded for completeness).

---

## 3. Architecture — Embedded Element (onsite)

### 3.1 ⚠️ Correction to revision 1.0: there is no hosted redirect

Revision 1.0 recommended "Hosted Checkout (redirect)" based on public material describing a Stripe-style Checkout Session product (`docs.xpay.app`, `checkout.xpay.app`, `cs_*` sessions). The **official XPay Pakistan developer documentation and OpenAPI specification** describe something different, and the XPay **OpenAPI tag description states it outright**:

> *"XPay Fusion is a PCI DSS-compliant payment solution to collect payments from your customers on your webapp **without them having to redirect to a third-party payment page**."*

Reinforcing evidence:

| Source | Evidence that the model is embedded, not hosted |
|---|---|
| OpenAPI `XPay Fusion` tag | The sentence above, plus the step-by-step flow: element rendered in a **secure iframe**, secrets created server-side, webhook reconciliation |
| XPay Web SDK guide | "Use XPay Web SDK v5 to render XPay Element and confirm a PaymentIntent" — the payment UI is **ours to host** |
| Create a PaymentIntent | Returns `pi_client_secret` + `encryptionKey` **to our frontend** — a hosted redirect would never need these |
| Marketing site (`xpay.postexglobal.com`) | "Onsite Checkout", "No redirects—just a smarter Payment Gateway checkout", testimonials about eliminating the redirect |
| Reference WooCommerce plugin | Mounts `<div id="wc_xpay_widget">` on the checkout page and calls `confirmPayment(...)` — **no redirect** |
| Support's `XPAY_INFO.md` | Supplies a **publishable key** and SDK URL for client-side element rendering |

**Consequences we accept:**

1. **PCI scope rises from SAQ-A to SAQ-A-EP** (e-commerce with an embedded, iframe-isolated payment page). Card data still never touches our servers or our JS — XPay's iframe collects it — but our page now *hosts* a payment surface, so CSP/iframe hardening is **required for MVP**, not deferred (audit finding M2 moves from "Phase 2 prerequisite" to "MVP requirement").
2. **`pi_client_secret` and `encryptionKey` must reach the browser.** They are session-scoped, single-PaymentIntent credentials (not account credentials), returned by our own server action. They must never be logged, cached, persisted client-side, or reused across PaymentIntents.
3. **Frontend F1 and F3 fixes are now prerequisites**, not hygiene: with third-party payment JS on the checkout page, the `dangerouslyAllowSVG` and CSRF-in-`sessionStorage` exposures both matter more (frontend spec §6).
4. **No "return page" and no redirect-based polling** — the customer never leaves checkout, so the flow is: pay in the element → get the synchronous SDK result for UX → the **webhook** decides fulfilment. A "check status" affordance calls our status endpoint, which can consult XPay's Retrieve PaymentIntent API.

**The only redirect-based XPay options** (documented, and *not* recommended for us):

| Option | Why not |
|---|---|
| **Payment Links** (no-code) | Created by the merchant in the dashboard; unsuitable for a dynamic cart with per-order amounts, stock holds and promo codes |
| **JazzCash BNPL** | Uses a server-to-server wallet session + redirect flow — a separate integration, and one more payment method than we need for MVP |

> **Decision:** implement the **embedded XPay Element** as the MVP (and only) pattern. This is not a preference — it is the product XPay Pakistan actually ships to merchants with our credentials.

### 3.2 End-to-end flow (embedded, auto-capture)

```mermaid
sequenceDiagram
    autonumber
    participant C as Customer (Browser · our checkout)
    participant F as Next.js Frontend (server actions)
    participant B as Express Backend
    participant X as XPay (API + Element iframe)

    C->>F: Chooses "Pay Online (Card/Wallet)" → address → Place Order
    F->>B: POST /api/v1/orders (paymentMethod: XPAY_ONLINE)
    B-->>F: order { id, orderNumber, total, status: PENDING }
    Note over B: Payment row created (PENDING)
    F->>C: Payment panel opens
    F->>C: Lazy-load SDK v5 → mount XPay Element (iframe)
    Note over F,X: NO PaymentIntent exists yet — a CDN failure here costs nothing
    C->>X: Card/wallet details entered inside XPay Element
    C->>F: Clicks "Pay Now" (PI is created HERE, not on mount or page load)
    F->>B: POST /api/v1/payments/xpay/intent { orderId, paymentMethod: 'card' }
    B->>B: ownership + preconditions + ceiling-rounded amount
    B->>X: POST /public/v1/payment/intent (x-api-key, x-account-id, x-signature)
    X-->>B: { _id, pi_client_secret, pi_status, encryptionKey }
    B->>B: persist xpayPaymentIntentId, pi_status, amount sent
    B-->>F: { paymentIntentId, clientSecret, encryptionKey, amount, currency }
    C->>X: xpay.confirmPayment({ paymentMethodType, clientSecret, customer, encryptionKey })
    X-->>C: 3DS inside the element, then synchronous result { error, message } → UI only
    par Webhook (AUTHORITATIVE)
        X->>B: POST /api/v1/webhooks/xpay (PAYMENT_INTENT_NOTIFICATION, x-signature)
        B->>B: verify signature → dedupe → amount check → Payment PAID, Order CONFIRMED
        B->>B: (after 2xx) confirmation + admin notification emails
    and Status check (UX only, optional)
        F->>B: GET /api/v1/payments/xpay/:piId/status
        B->>B: read our DB; ?refresh=1 → GET /payment/intent/details/:piId
        B-->>F: { paymentStatus, orderStatus, failureCode? }
    end
```

**Timing rules:**

- The **element is mounted as soon as the SDK is ready** — it does **not** need the PaymentIntent. `pi_client_secret` and `encryptionKey` are only consumed as inputs to `confirmPayment()`, so the PaymentIntent is created on the **Pay Now click, after the element has mounted** (this is also exactly what the documented quickstart does). Consequence: a `js.xstak.com` CDN failure happens *before* any XPay API call, so a CDN outage costs **zero gateway calls and zero orphaned PaymentIntents** (§8.5).
- The submit button stays **disabled until the SDK readiness callback** reports a complete, valid form. The readiness callback is explicitly *not* a payment result — `confirmPayment()` must still be called and the outcome reconciled via the webhook.

### 3.3 Why order-first still holds (and now matters more)

The order is created **before** the payment attempt, and the PaymentIntent is attached to it via `metadata.order_reference`. Benefits, unchanged from revision 1.0 and now more valuable because the PI is created per-click rather than per-redirect:

- Reuses the entire existing order pipeline (guest checkout, stock validation/decrement, promo codes, shipping, draft orders).
- **One order can host several PaymentIntents** (one per pay attempt) — which matches XPay's `requires_payment_method` "retry" loop cleanly: the same order is retried, no duplicate order, no double promo usage.
- `metadata.order_reference` is our reconciliation key, exactly as the docs prescribe ("Store `data._id` against `metadata.order_reference`").

### 3.4 Component map (files)

**New (backend):**

| File | Responsibility |
|---|---|
| `src/config/xpay.ts` | Fail-fast env parsing + validation (mirrors `src/config/jwt.ts`); environment/mode detection; derived values |
| `src/services/xpay.constants.ts` | API↔SDK method maps, PI status map, failure-code map, currency — the single place all PKR/unit decisions live |
| `src/services/xpay.client.ts` | Signed HTTP client: `x-api-key`/`x-account-id`/`x-signature`, **pre-serialized body** sending, timeouts, retry, circuit breaker |
| `src/services/xpay-signature.service.ts` | `signXPayPayload` (server→XPay) and `verifyXPayWebhookSignature` (XPay→server), both timing-safe |
| `src/services/xpay.mapper.ts` | **G7** — the *only* file that knows XPay's vocabulary: provider status → internal status, provider error → catalogue code (§12) |
| `src/services/payment.state-machine.ts` | **G7** — legal-transition table + `assertTransition()`; the single enforcement point for A1, shared by the webhook, reconcile job and admin paths |
| `src/services/xpay.service.ts` | Orchestration: `createIntentForOrder`, `getIntentForOrder`, `handleXPayWebhookEvent`, `applySucceededIntent`, `createRefund` (Phase 2) |
| `src/controllers/xpay.controller.ts` | HTTP layer: create intent, status, webhook acceptance |
| `src/utils/circuit-breaker.ts` | Generic in-memory breaker (§8.2) |
| `src/jobs/xpay-reconciliation.job.ts` | Status reconciliation + stale-intent sweep (§8.3), registered in `src/jobs/index.ts` |

**Modified (backend):**

| File | Change |
|---|---|
| `src/app.ts` | **H1** raw-body capture (`express.json({ verify })`) + `Request.rawBody` typing |
| `src/routes/webhook.routes.ts` | Add `POST /xpay` (public, signature-verified) |
| `src/routes/payment.routes.ts` | Add XPay intent + status routes with rate limiters |
| `src/controllers/webhook.controller.ts` | **H3** make the Brevo secret check fail-closed |
| `src/middleware/csrf.middleware.ts` | **H2** remove the hard-coded secret fallback; **M3** length guard before `timingSafeEqual` |
| `src/validators/order.validator.ts` | `paymentMethod` enum gains `XPAY_ONLINE` |
| `src/validators/payment.validator.ts` | `xpayCreateIntentSchema`, `xpayIntentIdParamSchema`, `xpayRefundSchema` (Phase 2) |
| `src/services/order.service.ts` | Create a PENDING `Payment` row for `XPAY_ONLINE` (mirrors the BANK_TRANSFER branch) |
| `src/middleware/rateLimiter.ts` | `xpayIntentLimiter`, `xpayStatusLimiter`, `xpayWebhookLimiter` |
| `src/middleware/error.middleware.ts` | **M1** redact `req.body` in error logs |
| `.env.example` | Add `CSRF_SECRET`, `JWT_REFRESH_SECRET`, `JOBS_ENABLED` + the XPay block (§11) |
| `DOCUMENTATION.md` | Sync after implementation |

**Frontend (fully detailed in `ibd-frontend/specs/041-xpay-payment-gateway.md`):** the payment step's third option, an XPay element host component, the SDK loader, client wrapper, updated server actions, and type changes.

### 3.5 Architectural divergences from the reviewed plan (`xpay_postex_payment_architecture_v2.md`)

The reviewed architecture plan and this spec agree on the substance (embedded-only, Card + JazzCash MVP, backend owns truth, verified webhook fulfilment, attempt ledger, terminal states cannot regress, ambiguity → UNKNOWN). Four places where we deliberately differ are recorded here so the two documents don't read as contradictory — each states *why*, and *what would change our mind*.

| # | Reviewed plan | This spec | Why we differ, and the trigger to revisit |
|---|---|---|---|
| **D-A** | **Queue + worker + DLQ** (§2, §13, §16, §33): webhook → enqueue → worker → retry → dead-letter | Webhook → verify → ledger → **apply inline** → ack → async emails; the ledger **is** the DLQ (G2) | Our post-webhook work is one DB transaction plus ASYNC emails, so inline application is faster end-to-end than a round-trip through a queue, and it needs no new infrastructure. The reviewed plan's *outcomes* (nothing silently lost, bounded retries, alertable dead letters) are preserved via `attempts`/`lastError`/`processedAt = null` + `XPAY_WEBHOOK_MAX_ATTEMPTS`. **Revisit when:** fulfilment grows to 3+ downstream steps (shipment booking, ERP/invoice push), email/fan-out volume needs isolation from the request path, or we run multiple API instances wanting shared retry visibility. Same trigger as §8.4's Redis decision |
| **D-B** | **Inventory reservation → consume on verified success** (§26) | Existing codebase **decrements stock at order creation**, restocks on failure | Changing the inventory model is a change to the *existing* order pipeline that COD and Bank Transfer share — out of scope for a payment-gateway feature, and it would ripple into admin, reporting and the abandoned-draft flow. Consequences are handled explicitly instead: the **never-restock list** (A2) exists precisely because "decrement" means "consume" here, and the abandoned sweep bounds the hold. **Revisit when:** oversells from failed payments become measurable, or stock depth on popular titles makes a 6 h hold unacceptable — then introduce a real reservation record |
| **D-C** | Optional short-lived **`PaymentIntentSession`** holding `clientSecret`/`encryptionKey` (§7) | **Never persist** payment-session secrets; attempt reuse was **dropped as unimplementable** (§5.1) | Reuse assumed the retrieve API returns a client secret — unverified (Q15). Reuse is also unnecessary because the element mounts *before* the PI exists, so the in-flight lock + UI state machine already yield exactly one active PI per click. If reuse is ever required (e.g. a redirect-based method), adopt the reviewed plan's session record with an explicit TTL/cleanup policy |
| **D-D** | Explicit `PaymentWebhookEvent` uniqueness on the provider event id, *only if XPay guarantees it is stable/non-null* (§15) | `eventKey` = provider event id **when present**, otherwise a deterministic composed hash | We cannot rely on an identifier we have not seen (Q6/Q18), and an unknown-status event must still be deduped. The composed key is safe either way: identical replays collapse, while a genuine **status transition** produces a different key (so `requires_action → succeeded` still applies) |

**Also adopted from the reviewed plan** (listed so the debt is visible as *done*, not overlooked):
state-machine + provider-mapper modules (G7) · granular provider error classes (G1) · ledger `attempts`/`lastError`/`signatureVerified` (G2) · method registry with `integrationMode` (G3) · verification items Q15–Q18 (G4) · malformed-response / currency / reference / worker-crash tests (G5) · an explicit customer-action UI state (G6) · this consolidated go-live checklist (G8).

---

## 4. Database Changes

### 4.1 Enum change — `PAYFAST_ONLINE` → `XPAY_ONLINE`

`PAYFAST_ONLINE` was reserved by spec 021 but **never used**. Replace it rather than leaving a dead value.

```prisma
enum PaymentMethod {
  COD
  BANK_TRANSFER
  XPAY_ONLINE   // renamed from PAYFAST_ONLINE (never used in production)
}
```

Prisma cannot express enum-value renames, so the migration is created empty and edited by hand:

```bash
# Step 0 — prove the old value is unused (expect 0)
psql "$DIRECT_URL" -c "SELECT COUNT(*) FROM orders WHERE payment_method = 'PAYFAST_ONLINE';"

# Step 1 — create without applying
npx prisma migrate dev --create-only --name rename_payment_method_xpay
```

```sql
-- Step 2 — replace the generated DROP/CREATE with an in-place rename
ALTER TYPE "PaymentMethod" RENAME VALUE 'PAYFAST_ONLINE' TO 'XPAY_ONLINE';
```

```bash
# Step 3 — apply (Neon migrations use DIRECT_URL)
npx prisma migrate dev
npx prisma generate
```

> A `DROP VALUE`-free rename avoids Postgres type-recreation locks. Stray `PAYFAST_ONLINE` rows would be caught by the integrity checks in §4.4.

### 4.2 `Payment` model additions

Extend the existing one-row-per-order `Payment` record. Spec 023's bank-transfer fields stay untouched and remain `null` for XPay orders.

```prisma
model Payment {
  id              String        @id @default(cuid())
  orderId         String        @unique
  paymentMethod   PaymentMethod
  paymentStatus   PaymentStatus @default(PENDING)
  amount          Decimal       @db.Decimal(10, 2)

  // ── Existing (spec 023 — bank transfer) ──────────────────────────────
  transactionId   String?
  accountUsed     String?
  receiptPublicId String?
  verifiedAt      DateTime?
  verifiedBy      String?
  rejectedReason  String?   @db.Text
  paidAt          DateTime?

  // ── New (spec 041 — XPay) ───────────────────────────────────────────
  /// XPay PaymentIntent id (xpay_pi_...). The CURRENT (latest) attempt.
  xpayPaymentIntentId String?
  /// pi_status exactly as XPay returns it: requires_payment_method |
  /// requires_action | requires_capture | succeeded. Never translated.
  xpayPiStatus        String?
  /// The payment_method_types value we sent ('card' | 'bank' | 'token' per §2.7 — 'bank'
  /// for a wallet such as JazzCash, which is why this is never the customer-facing name)
  xpayPaymentMethod   String?
  /// Amount we sent as `amount` in the PaymentIntent request (PKR, per §2.3 rule).
  /// Stored explicitly so the webhook amount check is an exact integer comparison
  /// and any unit/rounding decision is auditable.
  xpayAmountSent      Int?
  /// Rounding adjustment retained when a fractional order total was rounded (if
  /// the whole-rupee policy is confirmed). Null when the total was exact.
  xpayRoundingAdjustment Decimal? @db.Decimal(10, 2)
  /// XPay transaction id from the verified webhook (transaction_details._id)
  xpayTransactionId   String?
  /// transaction_details.status from the webhook (e.g. CAPTURED)
  xpayTransactionStatus String?
  /// Failure code/message surfaced by the webhook or the retrieve API
  xpayFailureCode     String?
  xpayFailureMessage  String?   @db.Text
  /// XPay customer id when the response/webhook provides one
  xpayCustomerId      String?
  /// Number of payment attempts on this order (PI is recreated per attempt)
  xpayAttemptCount    Int       @default(0)
  /// B2 — short-TTL in-flight lock so a double-click / retry / second tab cannot
  /// create a second PaymentIntent. Server-side mutex; no Redis needed.
  xpayIntentLockedAt  DateTime?
  /// Review flags set by the fulfilment guards, surfaced to admins:
  /// 'AMOUNT_MISMATCH' | 'PAID_AFTER_CANCEL' | 'ORDER_TOTAL_CHANGED'
  xpayReviewFlag      String?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  order Order @relation(fields: [orderId], references: [id], onDelete: Cascade)

  @@index([orderId])
  @@index([paymentStatus])
  @@index([xpayPaymentIntentId])
  @@map("payments")
}
```

**Design notes:**

- **`xpayPaymentIntentId` is deliberately NOT `@unique`.** Unlike a hosted-checkout session, the embedded flow creates a **new PaymentIntent for every pay attempt**, and `requires_payment_method` explicitly returns a PI to a retryable state. The column therefore holds the *latest* attempt while the full history lives in the audit table (§4.3). Attempt history is what makes duplicate/mismatched webhooks diagnosable.
- **`xpayAmountSent` is the source of truth for the webhook amount check.** Comparing the webhook's `amount` to a value we *actually transmitted* (rather than recomputing from the order at webhook time) removes any chance of a race with order edits and makes unit mistakes immediately visible.
- **`xpayPiStatus` stores XPay's raw value** because the docs insist on using the exact returned string; our own `PaymentStatus`/`OrderStatus` are derived from it in §9.1.
- **`xpayRoundingAdjustment`** exists only if Q1 comes back saying whole-rupee only; see §2.3 for the policy.
- Partial refunds (Phase 2) get their own `Refund` table — one order can have several partial refunds and the audit trail matters. **Not created now**, to keep the MVP migration minimal.

### 4.3 New model — `XPayPaymentAttempt` (attempt history + webhook audit trail)

The embedded flow produces **multiple PaymentIntents per order** and XPay's docs warn that webhook *retry timing and event-order guarantees are not defined*. A per-attempt ledger is what makes both facts tractable.

```prisma
/// One row per XPay PaymentIntent created for an order (spec 041).
/// Gives us: attempt history for retries, the amount sent per attempt, and the
/// raw webhook payload for audit/replay when notifications arrive out of order.
model XPayPaymentAttempt {
  id                 String   @id @default(cuid())
  orderId            String
  paymentId          String
  /// xpay_pi_... — unique per attempt; the key the webhook correlates on
  xpayPaymentIntentId String  @unique
  /// payment_method_types sent for this attempt
  paymentMethod      String
  /// Amount sent (PKR per the §2.3 rule) and the currency used
  amountSent         Int
  currency           String   @default("PKR")
  /// pi_status from the create response, updated by webhook/retrieve reconciliation
  piStatus           String
  /// Latest verified webhook payload for this attempt (raw, for support/audit)
  lastWebhookPayload Json?
  lastWebhookAt      DateTime?
  /// transaction_details.status / ids captured from the webhook
  transactionId      String?
  transactionStatus  String?
  failureCode        String?
  failureMessage     String?  @db.Text
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt

  order   Order   @relation(fields: [orderId], references: [id], onDelete: Cascade)
  payment Payment @relation(fields: [paymentId], references: [id], onDelete: Cascade)

  @@index([orderId])
  @@index([paymentId])
  @@index([piStatus])
  @@map("xpay_payment_attempts")
}
```

> `Payment` and `Order` therefore gain a `xpayAttempts XPayPaymentAttempt[]` relation. `Order` already has `payment Payment?`; add the attempts relation alongside it.

**Webhook correlation order:** `payment_intent_id` → attempt row → `orderId` → `Payment`/`Order`. If the PI is unknown (e.g. an attempt created by an older deployment, or a PI from another system on the same account), fall back to `metadata.order_reference`, and if that also fails, **accept-and-store with a warning** rather than 5xx-ing (§12.3).

### 4.4 New model — `ProcessedWebhookEvent` (idempotency ledger)

The docs require it verbatim: *"Prevent a repeated notification from repeating the same business action."* That needs durable state, not in-memory flags.

```prisma
/// Provider-agnostic webhook idempotency ledger (spec 041).
/// XPay's retry timing and event ordering are explicitly undefined, so a duplicate
/// PAYMENT_INTENT_NOTIFICATION must never re-fulfil, re-restock or re-email an order.
model ProcessedWebhookEvent {
  id          String   @id @default(cuid())
  /// Dedupe key. XPay may omit an event id, so the key is composed when absent:
  /// the provider's event id when present, otherwise a deterministic hash of
  /// (type + payment_intent_id + status + refund_id + transaction id).
  eventKey    String   @unique
  /// The provider-supplied event id, when one is provided
  providerEventId String?
  provider    String   @default("XPAY")
  /// e.g. 'PAYMENT_INTENT_NOTIFICATION'
  eventType   String
  /// test | live (from payload.mode) — must match our configured environment
  mode        String?
  /// PaymentIntent id the event refers to
  xpayPaymentIntentId String?
  orderId     String?
  /// Raw payload for audit/replay. Retained 90 days (cleanup job, §8.3).
  payload     Json?
  receivedAt  DateTime @default(now())
  /// Set when handling completed successfully; null = accepted but not yet applied
  processedAt DateTime?

  // ── G2 (adopted from the reviewed plan §15) — DLQ-equivalent visibility ─────
  /// Always true in practice (an unverified event is rejected before insert).
  /// Stored so an audit can prove every ledger row passed verification.
  signatureVerified Boolean @default(true)
  /// How many times the reconciler has attempted to apply this event.
  /// attempts > 0 with processedAt = null IS our dead-letter queue.
  attempts          Int     @default(0)
  lastAttemptAt     DateTime?
  /// Why the last application attempt failed — the thing that makes a stuck
  /// row diagnosable and alertable instead of silent.
  lastError         String?  @db.Text

  @@index([provider, receivedAt])
  @@index([eventType])
  @@index([orderId])
  @@index([xpayPaymentIntentId])
  /// Powers the "stuck events" alert and the DLQ view in the daily report (D5)
  @@index([processedAt, attempts])
  @@map("processed_webhook_events")
}
```

**Two-phase write-then-process pattern (race-safe across PM2 cluster workers):**

1. `INSERT` the ledger row. If Prisma throws `P2002` (unique violation) the event was already accepted → **return 200 immediately** (idempotent no-op).
2. Handle the event; on success set `processedAt`.
3. If handling throws, the row remains with `processedAt = null` → the reconciliation job (§8.3) replays logical application later.

> Because XPay's docs say to *"return a successful HTTP response after the event has been accepted for processing"*, the handler acknowledges first and does slow work (emails, notifications) afterwards. The ledger — not in-memory state — is what guarantees exactly-once *effects* across retries, restarts and multiple workers.
>
> **G2 — our "DLQ" is the ledger itself.** The reviewed plan proposes a queue with retry counts and a dead-letter queue (§16, §33). We deliberately do not run a queue (§8.4), so the equivalent must be *observable* rather than implicit:
>
> | Reviewed plan | Ours |
> |---|---|
> | `attempts` / `lastError` / `lastAttemptTime` on the event record | the **same three columns** (G2) |
> | Retry on transient error | the reconcile job replays `processedAt = null` rows, incrementing `attempts` |
> | **Dead-letter queue** after max retries | `processedAt = null` **and** `attempts >= XPAY_WEBHOOK_MAX_ATTEMPTS` → alert + surfaced in the daily report (D5) instead of retrying forever |
> | DLQ alerts | new metric `xpay.webhook.dead_letter` — **any** value > 0 alerts |
>
> This gives the same operational outcome — nothing is silently lost, and a stuck event is visible and alertable — without a queue, a worker tier or new infrastructure. The trigger for revisiting is the same as §8.4's.

### 4.5 Migration summary & integrity checks

| Step | Statement | Notes |
|---|---|---|
| 1 | `ALTER TYPE "PaymentMethod" RENAME VALUE 'PAYFAST_ONLINE' TO 'XPAY_ONLINE'` | Hand-edited (§4.1) |
| 2 | `ALTER TABLE payments ADD COLUMN ...` × 12 | All nullable/defaulted → **no table rewrite, no downtime** |
| 3 | `CREATE INDEX payments_paymentStatus_idx`, `payments_xpayPaymentIntentId_idx` | Prisma-generated |
| 4 | `CREATE TABLE xpay_payment_attempts` + unique index on `xpayPaymentIntentId` + 3 indexes | Prisma-generated |
| 5 | `CREATE TABLE processed_webhook_events` + unique index on `eventKey` + 4 indexes | Prisma-generated |

**Reversible:** the enum rename can be reversed, and all new columns/tables are additive — no existing data is modified.

**Post-apply integrity checks (Neon SQL editor):**

```sql
-- No XPay order may exist without a Payment row
SELECT o.id FROM orders o
LEFT JOIN payments p ON p."orderId" = o.id
WHERE o.payment_method = 'XPAY_ONLINE' AND p.id IS NULL;                  -- expect 0 rows

-- A PAID XPay payment must carry the PI id and the amount we actually sent
SELECT id FROM payments
WHERE payment_method = 'XPAY_ONLINE' AND payment_status = 'PAID'
  AND ("xpayPaymentIntentId" IS NULL OR "xpayAmountSent" IS NULL);        -- expect 0 rows

-- Every attempt must point at a real order and payment
SELECT a.id FROM xpay_payment_attempts a
LEFT JOIN orders o ON o.id = a."orderId"
LEFT JOIN payments p ON p.id = a."paymentId"
WHERE o.id IS NULL OR p.id IS NULL;                                       -- expect 0 rows

-- Ledger should not accumulate unprocessed events
SELECT COUNT(*) FROM processed_webhook_events WHERE "processedAt" IS NULL; -- investigate if > 0
```

---

## 5. API Endpoints

All endpoints live under the existing `/api/v1` prefix. Registration follows `src/app.ts` conventions (payment routes mounted at the API root; webhooks under `/webhooks`).

### 5.1 `POST /api/v1/payments/xpay/intent` — create a PaymentIntent for an order

Called when the customer clicks **Pay Now** (never on page load).

**Middleware chain** (mirrors `payment.routes.ts` conventions — `optionalAuthenticate` must run before the limiter so `skip` can see `req.user`):

```
optionalCsrfProtection → optionalAuthenticate → xpayIntentLimiter → validateBody(xpayCreateIntentSchema) → controller
```

**Request**

```jsonc
{
  "orderId": "clx...",                       // required
  "paymentMethod": "card",                   // 'card' | 'jazzcash' | 'easypaisa' | ... (SDK-side naming)
  "guestEmail": "a@b.com",                   // required for guests (ownership proof)
  "orderNumber": "IBD-2026-0001",            // required for guests (ownership proof)
  "_honeypot": ""                            // bot trap (existing convention)
}
```

**Auth / ownership** (identical trust model to receipt re-upload and track-order):

| Caller | Proof required |
|---|---|
| Authenticated | JWT `req.user.id` === `order.userId` |
| Guest | `order.guestEmail` (case-insensitive) **and** `order.orderNumber` |

**Preconditions (all enforced server-side):**

| Check | Failure |
|---|---|
| Order exists | `404 ORDER_NOT_FOUND` |
| Order belongs to caller | `403 FORBIDDEN` |
| `order.paymentMethod === 'XPAY_ONLINE'` | `400 INVALID_PAYMENT_METHOD` |
| `order.paymentStatus !== 'PAID'` | `409 ALREADY_PAID` |
| Order not `CANCELLED`/`REFUNDED` | `409 ORDER_NOT_PAYABLE` |
| `XPAY_ENABLED=true` and breaker CLOSED | `503 PAYMENT_GATEWAY_UNAVAILABLE` |
| `paymentMethod` is one we support and has an **API value mapping** (§2.7) | `400 UNSUPPORTED_PAYMENT_METHOD` |
| `order.total` ≥ 1 PKR after ceiling rounding (zero/negative totals are invalid orders) | `409 ORDER_NOT_PAYABLE` |
| **Attempt cap not exceeded** (B1) — `xpayAttemptCount < XPAY_MAX_ATTEMPTS_PER_ORDER` (default 5) | `429 ATTEMPT_LIMIT_REACHED` (+ `retryAfter` semantics, and the UI offers COD/Bank Transfer) |
| **No in-flight intent request for this order** (B2) | `409 INTENT_IN_PROGRESS` — the client treats it as "already preparing" and keeps waiting, rather than erroring |

> ### 🔒 A6 / C2 — Pre-intent reconciliation (closes the double-charge window)
>
> **The race:** the `ALREADY_PAID` check only trips **once the webhook has landed**. In the window between "customer paid" and "webhook processed", the order is still `PENDING` — so a second Pay Now click would create a **second PaymentIntent**, and **both could be paid**. The customer is charged twice.
>
> **Rule:** before creating a new PaymentIntent, if the order has an existing **non-terminal** attempt, **retrieve its real status from XPay first** (`GET /payment/intent/details/{pi_id}`):
>
> ```
> 1. Load the order's latest attempt.
> 2. If it exists and is non-terminal:
>      → GET /public/v1/payment/intent/details/{pi_id}   (breaker-guarded, timeout-bounded)
>        ├─ succeeded          → run applySucceededIntent (fulfil) → return 409 ALREADY_PAID
>        ├─ still non-terminal → apply the staleness rule below (C3)
>        └─ failed/expired     → safe to create a new PI
> 3. If retrieval fails (gateway down/timeout): DO NOT create a new PI.
>      → return 503 PAYMENT_GATEWAY_UNAVAILABLE, so we never create a duplicate while
>        an existing attempt's outcome is unknown.
> ```
>
> Step 3 is the important one: **an indeterminate outcome must never produce a second intent.** It is cheaper to ask the customer to retry in a minute than to double-charge them.

**Staleness rule (C3):**

- If the latest attempt is non-terminal but **older than `XPAY_INTENT_STALE_MINUTES`** (default 15) → treat as **stale** and create a new PI (the order total, promo, or stock may have changed since; §6.5 step 7 catches the total-changed case).
- Otherwise (terminal, or no attempt) → create a new PI.

> ### ⚠️ Corrected 2026-09-22 — attempt **reuse** was removed as unimplementable
>
> An earlier revision tried to reuse a recent non-terminal PI by *"fetching the intent from XPay and returning a fresh client secret"*. **That rests on an unverified assumption:** the docs show `pi_client_secret` returned by **create**; there is **no evidence the retrieve endpoint returns it**. If it doesn't, reuse cannot hand the client a usable credential — and the only alternative would be persisting a payment-session secret.
>
> **Reuse is also unnecessary**, because of our own ordering (§3.2): the element mounts **before** the PI exists, so the client does not need a secret until it calls `confirmPayment()`:
>
> ```
> double-click → request A creates the PI (lock held)
>             → request B gets 409 INTENT_IN_PROGRESS
>             → the UI is already awaiting request A, so it ignores B
>             → exactly one PI, one secret, one possible payment
> ```
>
> The **in-flight lock (B2)** plus the deterministic UI state machine already guarantee one active PI per click. So: **no reuse, no stored payment-session secret.**
>
> If reuse is ever wanted (e.g. a hosted/redirect method later), adopt the reviewed plan's short-lived **`PaymentIntentSession`** record (`clientSecret`/`encryptionKey` + cleanup policy) rather than making it up. Verification item **Q15** covers whether the retrieve API returns a client secret and whether secrets are reusable / time-limited.

> **Why client-side guarding is not enough:** a double-click, a retried request after a network timeout, two open tabs, or a scripted client all bypass a disabled button. This must be enforced server-side. XPay documents **no** `Idempotency-Key` for the intent API, so the guard is: **the DB attempt ledger + a short per-order in-flight lock** (a `xpayIntentLockedAt` timestamp with a TTL, or a conditional `updateMany` on the Payment row acting as a mutex) — no Redis, no distributed lock.

**Attempt cap & carding defence (B1):**

- `xpayAttemptCount` is incremented on every PI creation. At `XPAY_MAX_ATTEMPTS_PER_ORDER` (default **5**) the endpoint refuses with `429 ATTEMPT_LIMIT_REACHED` and the panel pushes the customer to COD/Bank Transfer.
- Rationale: our checkout must not become a **card-validity oracle**. An attacker could otherwise create an order and then try stolen card after stolen card against XPay Element, using our site as the testing harness. The cap — together with the per-IP `xpayIntentLimiter`, the existing guest-order limiter, and the velocity metric in §13 — makes that economically pointless. **XShield protects XPay; this protects our MID from being flagged as the source of the fraud.**
- Escalation path if abuse is observed (not enabled by default, because a challenge costs conversions): add a **Turnstile/reCAPTCHA challenge** (we already have both — spec 034 Turnstile, spec 017 reCAPTCHA) **before** intent creation, on the payment step only. Documented as the pre-planned response so it is a config change, not a redesign.
- Only **actual PI creations** count. A request that never created a PI — a validation failure, breaker open, `INTENT_IN_PROGRESS`, `ATTEMPT_LIMIT_REACHED` itself, or an outbound failure that never reached XPay — must **not** increment the counter, or a customer hitting a transient gateway error could burn the cap without ever reaching a card form.

**Outbound XPay request** (signed; body serialized once and sent verbatim):

```jsonc
POST {XPAY_API_BASE_URL}/public/v1/payment/intent
x-api-key: <XPAY_API_KEY>
x-account-id: <XPAY_ACCOUNT_ID>
x-signature: <HMAC-SHA256(apiSignatureSecret, serializedBody)>
Content-Type: application/json

{
  "amount": 1649,                        // PKR major units (§2.3)
  "currency": "PKR",
  "payment_method_types": "card",        // API value for the chosen method (§2.7)
  "customer": {
    "name": "<order customer name>",
    "email": "<order user or guestEmail>",
    "phone": "<order phone, +92…>"
  },
  "shipping": {                          // from order.shippingAddress JSON
    "address1": "<addressLine1>",
    "city": "<city>",
    "country": "Pakistan",
    "province": "<state>",
    "zip": "<postalCode>"
  },
  "metadata": {
    "order_reference": "<order.orderNumber>",   // our reconciliation key (docs-prescribed)
    "order_id": "<order.id>",
    "attempt": "<attemptCount+1>"
  }
}
```

**Inbound response (our API → frontend) — the only client credentials that may cross to the browser:**

```jsonc
{
  "success": true,
  "data": {
    "paymentIntentId": "xpay_pi_…",
    "clientSecret": "xpay_pi_…_cs_…",     // session-scoped, single-PI
    "encryptionKey": "…",                 // session-scoped, single-PI
    "paymentMethod": "card",
    "amount": 1649,
    "currency": "PKR",
    "piStatus": "requires_payment_method",
    "publishableKey": "xpay_pk_test_…",   // safe: publishable by design
    "accountId": "8b388311d2757009"        // safe: needed by the element
  }
}
```

> **Never returned to the client:** `XPAY_API_KEY`, `XPAY_API_SIGNATURE_SECRET`, `XPAY_WEBHOOK_HMAC_SECRET`, or the raw XPay response body. `clientSecret`/`encryptionKey` are scoped to one PaymentIntent and must not be logged, persisted or reused.

**Persistence side-effects (one transaction):**

1. `Payment.update` → `xpayPaymentIntentId`, `xpayPiStatus`, `xpayPaymentMethod`, `xpayAmountSent`, `xpayAttemptCount + 1`
2. `XPayPaymentAttempt.create` (attempt row with `amountSent`, `currency`, `piStatus`)
3. `Order` stays `PENDING` / `paymentStatus PENDING`
4. Log `orderId`, `paymentIntentId`, `amount`, `mode` — **never** the signature, keys, or the raw response

### 5.2 `GET /api/v1/payments/xpay/:paymentIntentId/status` — status for the UI

**Middleware:** `optionalAuthenticate → xpayStatusLimiter → validateParams(xpayIntentIdParamSchema) → validateQuery(xpayStatusQuerySchema)`

**Auth:** resolved through `XPayPaymentAttempt.xpayPaymentIntentId → orderId → Order`. Authenticated callers must own the order; guests pass `?guestEmail=` (the convention already used by the receipt-thumbnail endpoint) — the email is the proof **on this route only**, because the PI id it is addressed by never leaves the tab that created it (A5), which makes it a capability in its own right. §5.2b, addressed by an id that *does* travel, therefore demands the full pair.

**Response**

```jsonc
{
  "success": true,
  "data": {
    "orderId": "clx...",
    "orderNumber": "IBD-2026-0001",
    "orderStatus": "CONFIRMED",         // PENDING | CONFIRMED | CANCELLED | PAYMENT_REJECTED
    "paymentStatus": "PAID",            // PENDING | PAID | FAILED | REFUNDED
    "piStatus": "succeeded",            // XPay's raw value, when known
    "paidAt": "2026-09-22T12:04:11.000Z",
    "failureCode": null,
    "failureMessage": null,
    "attempts": 1
  }
}
```

**Behaviour:**

- Default: **reads our database only** — no gateway call. The webhook (or reconciliation) writes state; the UI only reads it. Cheap, rate-limit-safe, immune to gateway outages.
  - **One write, and it is a repair rather than a decision.** If our own ledger records the latest attempt as `succeeded` while its `Payment` is still non-terminal — a *verified* success whose fulfilment never completed, which is exactly what a lost, misrouted or unregisterable notification leaves behind — the read re-applies it through the same `applySucceededIntent` handler **before** the response is built (`repairStrandedSuccess(…, 'status_read')`). Serving that shape untouched is not neutral: a terminal status is not a *live* attempt and attempts remain, so the view reports `canRetry: true` and the panel invites a customer who has **already paid** to pay again. With the repair, the next read settles the order — with or without `?refresh=1` — which is what makes this endpoint self-healing when no notification can arrive. Provider-free by design (the status being re-applied was verified by the provider when it was recorded, and a repair must not require a reachable gateway), idempotent by A1, and still subject to the currency, X2, A7 and C4 guards.
- `?refresh=1`: performs a server-side `GET /public/v1/payment/intent/details/{pi_id}` and applies the **same handler** used by webhooks (§6.5) — **including fulfilment**: a `succeeded` answer marks the order `PAID`/`CONFIRMED` through `applySucceededIntent`, exactly as the webhook would (§14.2). This is the sanctioned *"retrieve the current XPay resource… after an ambiguous or apparently stale notification"* path, gives the UI a way to self-heal when a notification is slow **or never arrives** (a webhook URL the gateway cannot reach, a lost delivery), and is **breaker-guarded**.
  - Because it can fulfil, the response is read back **after** applying the result, so the customer's own poll cannot be told "still confirming" about the payment it just made — and the frontend (which settles on `paymentStatus === 'PAID'`) stops polling a settled order.
  - Idempotent by construction: the applied result is the same guarded transition the webhook uses, so the attempt is terminal afterwards and later polls become pure database reads (no further provider calls).
  - If the retrieve itself fails (outage / breaker OPEN), the endpoint **degrades to the stored state** and still answers `200`. An outage must not hand the customer a `5xx` — which the UI can only render as a failed payment plus a support reference — for a payment that may well have succeeded.
- Used by the frontend after `confirmPayment()` returns and by the "Check payment status" affordance.

> ### ⚠️ A5 — The PI-keyed endpoint alone is insufficient
>
> The frontend holds `paymentIntentId` **in memory only** (§7.6 forbids persisting it). A page refresh, a back-navigation, a reopened tab or a crash therefore loses the id — and with it any way to ask "did my payment go through?". That is exactly the moment a customer needs the answer most, and the alternative is a support ticket or a duplicate attempt.
>
> **Fix:** an **order-scoped status endpoint** that the frontend can always call because it knows the `orderId` (persisted with the checkout state).

### 5.2b `GET /api/v1/payments/xpay/order/:orderId/status` — status by order (recovery path) 🆕

**Middleware:** `optionalAuthenticate → xpayStatusLimiter → validateParams(xpayOrderIdParamSchema) → validateQuery(xpayOrderStatusQuerySchema)`

**Auth:** identical ownership proof to §5.1 (JWT owner, or guest `guestEmail` **and** `orderNumber` — both required, matching the intent endpoint). The pair is enforced in two places on purpose: the query schema rejects a *half*-proof with `422` at the edge (mirroring `xpayCreateIntentSchema`, so a client bug is visible instead of reading as a failed ownership check), and the service then compares **both values** against the order and answers a single `403` for either mismatch — the guest is never told which half was wrong.

**Behaviour:** resolves the order's **latest** `XPayPaymentAttempt` and returns the same shape as §5.2, plus recovery hints:

```jsonc
{
  "success": true,
  "data": {
    "orderId": "clx...",
    "orderNumber": "IBD-2026-0001",
    "orderStatus": "PENDING",
    "paymentStatus": "PENDING",
    "piStatus": "requires_action",
    "paidAt": null,
    "failureCode": null,
    "failureMessage": null,
    "attempts": 2,
    "hasLiveAttempt": true,      // a non-terminal attempt exists → "resume" is possible
    "canRetry": true,            // order is retryable (not PAID/CANCELLED/REFUNDED, attempts below the cap)
    "attemptsRemaining": 3,      // cap − attempts (B1)
    "lastAttemptAt": "2026-09-22T11:58:00.000Z"
  }
}
```

- `?refresh=1` performs the same breaker-guarded XPay retrieve as §5.2 and re-applies the shared handler.
- It also inherits §5.2's **recorded-success repair**: a `succeeded` attempt on a still-unpaid order is fulfilled before the view is built, so a customer who reloaded the page (and therefore no longer holds the `paymentIntentId` — A5) can settle an order whose notification never arrived.
- **No** `clientSecret`/`encryptionKey` is ever returned here — they were only ever in memory. A resume therefore **creates a new PI** (§6.3) and re-mounts the element.
- Drives the frontend's **Resume payment** affordance (frontend spec §2.2/C1): *"Your payment is still being confirmed"* / *"Try payment again"*.

### 5.3 `POST /api/v1/webhooks/xpay` — XPay notification receiver (authoritative)

**Middleware chain:**

```
presence check (raw body must exist)  →  xpayWebhookLimiter (generous)  →  controller
```

- **No** `authenticate` and **no** CSRF — XPay is a third party and the signature *is* the auth. The docs require: *"Do not place browser-user authentication in front of it."*
- **No** `validateBody(zod)` on this path; the payload is parsed after signature verification.
- Registered in `webhook.routes.ts` as `POST /xpay`; the webhook router is already mounted **before** the auth routes in `app.ts`.
- **B6 — route-scoped body limit:** mount this route with a much smaller JSON limit than the global 10 MB (e.g. `express.json({ limit: '64kb', verify })` applied for `/webhooks/xpay` only, or a `Content-Length` guard middleware). The documented payload is well under 4 KB, so 64 KB is generous — and it stops a public, unauthenticated endpoint from being used to feed us megabytes of JSON. Unknown/extra fields are **ignored**, never persisted or echoed.

**Flow:**

```
1. Read the raw body (req.rawBody — H1 capture) and the x-signature header
2. Verify:
      preferred : HMAC-SHA256(webhookSecret, rawBody.toString('utf8'))
      fallback  : HMAC-SHA256(webhookSecret, JSON.stringify(JSON.parse(rawBody)))
   (XPay's documented scheme is the JSON.stringify form; supporting both is one extra
    line and removes any doubt about which form their sender uses.)
   → missing/malformed/mismatch → 400 + security log + ops alert **carrying a request
     fingerprint** (below), because "failed" is not a diagnosis
3. JSON.parse the body
4. Validate the minimal envelope: type === 'PAYMENT_INTENT_NOTIFICATION'
   → unknown type → record + 200 (forward-compatible)
5. Environment guard: payload.mode must equal our configured mode ('test'/'live')
   → mismatch → 400 + alert (prevents stage events mutating live orders)
6. Build the dedupe key and INSERT ProcessedWebhookEvent
   → P2002 → return 200 (duplicate, no-op)
7. Dispatch to the handler (§6.5) → set processedAt
8. Return 200 (slow work — emails, notifications — runs after the response)
```

**Responses**

| Status | Meaning | XPay behaviour |
|---|---|---|
| `200 { received: true }` | Verified and accepted (or safely deduped) | Success |
| `400 { error: 'INVALID_SIGNATURE' }` | Signature/malformed failure | Treated as failed delivery; alerts us |
| `400 { error: 'ENVIRONMENT_MISMATCH' }` | `payload.mode` differs from our config | Misconfiguration — alerts us loudly |
| `500` | Unexpected internal failure | Retry is desirable |
| `503 { error: 'GATEWAY_MISCONFIGURED' }` | `XPAY_WEBHOOK_HMAC_SECRET` missing (fail-closed, §7.3) | Retries + ops alert |

**A rejection must name its cause (added 2026-09-29).** `xpay.webhook.invalid_signature` exists for two opposite situations, and whoever is woken by it has to decide between *checking a secret* and *doing nothing*:

| Cause | Shape of the request | What the alert says |
|---|---|---|
| A real XPay event whose signature cannot be verified (rotation, wrong secret, a provider-side change) | XPay's envelope (`type: PAYMENT_INTENT_NOTIFICATION` **and** `payment_intent_id`/`mode`), a multi-KB JSON body, `axios/…`-style sender | *"an XPay event arrived unsigned or mis-signed"* + re-check the portal's Webhook HMAC secret |
| A probe/scanner on a public URL (or a human testing reachability with `curl`) | 2 bytes, no envelope, `curl/…` | *"unsigned request carrying no XPay event"* + no action needed |

Both still `400`, both still increment `xpay_webhook_invalid_signature_total`, both still alert — §13's "any → immediate alert" is unchanged. What changed is that the alert now carries a **fingerprint** of the request: sender user-agent, content type, byte count, the received header **names**, and whether the body carries the XPay envelope (`describeUnverifiedWebhookRequest`, `xpay.service.ts`). **No header value is ever included** (§7.7/M1): the rejected request carries the very `x-signature` we could not verify, and a failed verification must not persist a credential. The header-*name* list is what covers the remaining case — a genuine event signed under a name we do not read. This was added because on 2026-09-29 a `curl -d '{}'` reachability check raised that alert against a webhook that had answered `200` and fulfilled an order minutes earlier, and the alert's own two lines could not say so; diagnosing it required reading `http.log`.

### 5.4 Order-creation contract change (`POST /api/v1/orders`)

| Area | Change |
|---|---|
| `order.validator.ts` | `paymentMethod: z.enum(['COD', 'BANK_TRANSFER', 'XPAY_ONLINE'])` |
| `superRefine` | Receipt/account requirements stay **BANK_TRANSFER-only**; `XPAY_ONLINE` requires neither |
| `order.service.ts` | Create a PENDING `Payment` row for `XPAY_ONLINE` too (same transaction, mirroring the BANK_TRANSFER branch at line 547) |
| Order status | Stays `PENDING` (only COD auto-confirms, line 424 — unchanged) |
| Response | Unchanged shape; the frontend uses `order.id` for the intent call |

> **Stock note:** stock is decremented **at order creation** (`order.service.ts:473-519`). An XPay order therefore holds stock from placement until payment resolves — which is why the expiry sweep and idempotent restock (§9.2) are mandatory, and why the intent/mount flow is kept short and deliberate.

### 5.5 Admin endpoints — Phase 2 (spec'd now, built later)

| Endpoint | Purpose |
|---|---|
| `POST /api/v1/admin/orders/:orderId/refund` | Body `{ amount?, reason, description? }` → resolves the stored PI id, calls `POST /public/v1/refund` (`{ payment_intent_id, refunded_amount, reason, metadata }`), records the refund id, and updates state only from accepted XPay results |
| `GET /api/v1/admin/payments/xpay/transactions` | Paginated XPay payments with PI ids, `pi_status`, transaction ids, failure codes |
| `POST /api/v1/admin/payments/xpay/reconcile/:orderId` | Force reconciliation for one order (support tooling) |

All admin endpoints: `authenticate → requireAdmin → validateBody → controller`, plus an audit-log entry (who, when, why) mirroring spec 023's `verifiedBy` convention.

### 5.6 Rate limiting

| Limiter | Window | Max | Skip | Rationale |
|---|---|---|---|---|
| `xpayIntentLimiter` | 1 h | 20 | authenticated users | Each call → an outbound XPay API request; guests are the abuse vector |
| `xpayStatusLimiter` | 1 min | 40 | — | Allows UI polling/`refresh` with headroom; bounds enumeration |
| `xpayWebhookLimiter` | 1 min | 300 | — | **Deliberately generous** — must never block XPay's notifications; the signature is the real gate |

The existing global `apiRateLimiter` (`skipSuccessfulRequests: true`) layers underneath without interfering.

### 5.7 Validators (`src/validators/payment.validator.ts`)

```ts
export const xpayCreateIntentSchema = z
  .object({
    orderId: z.string().min(1),
    // SDK-side method naming; mapped to the API value in xpay.constants.ts (§2.7)
    paymentMethod: z
      .enum(['card', 'jazzcash', 'easypaisa', 'googlepay', 'bnpl', 'rtp', 'dqr'])
      .default('card'),
    guestEmail: z.string().email().optional(),
    orderNumber: z.string().min(1).optional(),
    _honeypot: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    // Guests must supply BOTH proof fields (mirrors reUploadReceipt)
    if (data.guestEmail && !data.orderNumber) ctx.addIssue(/* ... */);
    if (data.orderNumber && !data.guestEmail) ctx.addIssue(/* ... */);
  });

export const xpayIntentIdParamSchema = z.object({
  paymentIntentId: z
    .string()
    .regex(/^xpay_pi_[A-Za-z0-9_-]+$/, 'Invalid payment intent id'),
});

// Phase 2
export const xpayRefundSchema = z.object({
  amount: z.number().positive().optional(), // PKR major units (§2.3)
  reason: z.string().max(500).optional(),
  description: z.string().max(500).optional(),
});
```

> Rejecting malformed PI ids at the edge keeps junk out of the attempt lookup and out of logs.

### 5.8 `GET /api/v1/payments/xpay/config` — client configuration (public)

Returns only **publishable** values so the frontend can load and initialise the element, plus availability for graceful degradation.

```jsonc
{
  "success": true,
  "data": {
    "enabled": true,                                   // XPAY_ENABLED
    "unavailable": false,                              // breaker OPEN
    "publishableKey": "xpay_pk_test_…",                // publishable by design
    "accountId": "8b388311d2757009",                   // required by the element
    "sdkUrl": "https://js.xstak.com/v5/xpay-stage.js",  // must match our environment
    "mode": "test",                                    // test | live
    "methods": ["card", "jazzcash", "easypaisa"],      // SDK values we offer
    "currency": "PKR"
  }
}
```

- Cached briefly server-side (≈60 s). This is *not* payment state, so caching is safe here (unlike the status endpoint).
- **B5 — cache-control:** respond with `Cache-Control: private, max-age=60, must-revalidate` and `Vary: Accept-Encoding`. `private` prevents a shared/CDN cache from serving a stale `enabled`/`unavailable` value to other customers — which matters most exactly during an incident, when the kill switch is flipped and some shoppers would otherwise keep seeing a dead payment option.
- **Never** includes `XPAY_API_KEY`, the API signature secret, or the webhook HMAC secret.
- Failure to obtain this config → the frontend **fails safe by hiding** the online option.

---

## 6. Service Layer Design

### 6.1 `xpay.client.ts` — signed HTTP client

Two things are non-negotiable here: the **signed bytes must be the sent bytes**, and no secret may ever hit a log.

```ts
/**
 * Sends a signed request to XPay.
 *
 * IMPORTANT: we serialize the payload exactly once, sign that string, and send
 * that same string as the body. Letting axios re-serialize would risk different
 * bytes (key order/whitespace) and break x-signature validation, which XPay's
 * docs list as the top cause of signature failures.
 */
const postSigned = async <T>(path: string, payload: unknown): Promise<T> => {
  const serializedBody = JSON.stringify(payload);          // ← serialized ONCE
  const signature = signXPayPayload(serializedBody);       // ← sign THESE bytes

  const { data } = await withCircuitBreaker(() =>
    axios.request<T>({
      url: `${XPAY_CONFIG.apiBaseUrl}${path}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': XPAY_CONFIG.apiKey,
        'x-account-id': XPAY_CONFIG.accountId,
        'x-signature': signature,
      },
      data: serializedBody,                                // ← send THE SAME bytes
      timeout: XPAY_CONFIG.timeoutMs,
    }),
  );
  return data;
};
```

**Rules:**

- `XPAY_CONFIG` comes from `src/config/xpay.ts`, which **throws at boot** on any missing/invalid value (same fail-fast pattern as `src/config/jwt.ts`). The process refuses to start misconfigured.
- Recommended `XPAY_TIMEOUT_MS = 20000`. The 3DS challenge happens in the browser between our two API calls, so our own request timeouts can be modest.
- Retries reuse the existing `src/utils/retry.ts` helper and are applied **only** where safe: `GET /payment/intent/details/{id}` (idempotent) and the create call (a retry creates a new PI, which is harmless — the previous PI simply stays unused, and the attempt ledger records the one we actually received and returned to the client).
- Errors are normalized into our `ApiError` subclasses with the XPay `responseStatus`/`message` preserved for diagnostics, **never** surfaced raw to customers (§12.3).
- **Logging:** log `path`, HTTP status, `orderId`, and PI id. **Never** log headers, the serialized body, the signature, or the raw response body.

#### 🚨 A3 — Sanitize third-party error objects before logging (credential-leak guard)

**The trap:** axios attaches the full request to its errors — `error.config.headers` contains **`x-api-key` and `x-signature`**, `error.request` holds the serialized body, and `error.response.config` repeats the headers. A plain `logger.error(error)`, an unhandled rejection, or the global error middleware will therefore write **our signing credentials into Winston**, where they persist and are widely readable.

**Rule:** no XPay client error ever reaches a logger, an alert, or an API response un-sanitized.

```ts
/**
 * Strips credentials and PII from any error before it is logged.
 * Use this in the client's catch block AND in the error middleware.
 */
export const xpaySanitizeError = (error: unknown): Record<string, unknown> => {
  const e = error as {
    name?: string; message?: string; code?: string; status?: number;
    response?: { status?: number; data?: unknown };
    config?: unknown; request?: unknown; stack?: string;
  };
  return {
    name: e?.name,
    message: e?.message,                       // axios messages are safe (no headers)
    code: e?.code,                             // ECONNRESET / ETIMEDOUT / …
    status: e?.status ?? e?.response?.status,
    // XPay's own envelope, allow-listed — never the raw data blob
    xpayStatus: (e?.response?.data as { responseStatus?: string })?.responseStatus,
    xpayMessage: (e?.response?.data as { message?: string })?.message,
    // config / request / response.config are DELIBERATELY omitted:
    //   · config.headers  → x-api-key, x-signature
    //   · request         → the serialized signed body
    // stack is omitted too (it can embed the serialized body in axios frames)
  };
};
```

**Enforcement:**

1. The client's `catch` converts every XPay failure into a typed `ApiError` and attaches **only** the sanitized object as `details`.
2. The error middleware's redaction list (§7.7) additionally drops `config`, `request`, and any key matching `/x-?api-?key|x-?signature|authorization|hmac/i`.
3. A unit test asserts that a **simulated axios error carrying real-looking headers** logs no `x-api-key`/`x-signature` value (§14.1). This is the regression guard.
4. Never log `response.data` wholesale — XPay's envelope can echo customer details from the request.

### 6.2 `xpay-signature.service.ts` — sign + verify (reference implementations)

```ts
import crypto from 'node:crypto';

/** Outbound: sign the exact serialized body we will send. */
export const signXPayPayload = (serializedBody: string, secret = XPAY_CONFIG.apiSignatureSecret): string =>
  crypto.createHmac('sha256', secret).update(serializedBody).digest('hex');

/**
 * Inbound: verify XPay's webhook signature.
 *
 * XPay documents HMAC-SHA256 over JSON.stringify(payload) using the Webhook HMAC
 * secret. We try the raw bytes first and fall back to the re-serialized JSON, so
 * verification holds whether XPay signs raw bytes or a re-serialized object.
 */
export const verifyXPayWebhookSignature = (
  rawBody: Buffer | undefined,
  header: string | undefined,
  parsedPayload: unknown,
  secret = XPAY_CONFIG.webhookHmacSecret,
): boolean => {
  if (!header || !secret) return false;

  const candidates: string[] = [];
  if (rawBody) candidates.push(rawBody.toString('utf8'));
  if (parsedPayload !== undefined) candidates.push(JSON.stringify(parsedPayload));

  const received = Buffer.from(header.trim().toLowerCase(), 'utf8'); // B3: normalize hex case

  return candidates.some((candidate) => {
    const expected = Buffer.from(
      crypto.createHmac('sha256', secret).update(candidate).digest('hex'),
      'utf8',
    );
    // Length guard FIRST — timingSafeEqual throws on length mismatch (audit M3 lesson)
    return received.length === expected.length && crypto.timingSafeEqual(received, expected);
  });
};
```

> ### ⚠️ B3 — Normalize the signature to lowercase hex before comparing
>
> `digest('hex')` always yields **lowercase**, but nothing guarantees XPay's sender does. A case-sensitive byte comparison would reject **every** webhook if they ever switch to uppercase — a total, silent fulfilment outage that looks exactly like an attack. Lower-casing both sides cost one call and removes the entire failure class. (Hex is case-insensitive by definition, so this introduces no ambiguity.)

> **Deliberate deviation, documented:** XPay does not publish a replay-window specification for webhooks (unlike some providers). We therefore add our own defence in the handler: a notification whose `payment_intent_id` resolves to an attempt **already in a terminal succeeded state with a different transaction id** is treated as suspicious and logged rather than applied, and the ledger dedupe key prevents replay of the *same* notification. This is the pragmatic equivalent of a replay window without inventing a timestamp contract XPay hasn't given us.

### 6.3 `xpay.service.ts` — orchestration

| Function | Responsibility |
|---|---|
| `createIntentForOrder(order, paymentMethod, actor)` | Ownership + preconditions (§5.1), **pre-intent reconciliation (A6)**, reuse/staleness rule + in-flight lock (B2), attempt cap (B1), ceiling-rounded amount, signed create call, persist `Payment` + `XPayPaymentAttempt`, return only the client-safe payload |
| `getIntentStatusForOrder(paymentIntentId, proof, refresh?)` | DB-only read; `refresh=true` retrieves from XPay and re-applies the handler |
| `getOrderPaymentStatus(orderId, proof, refresh?)` 🆕 | **A5/C1 recovery path** — resolves the order's latest attempt, returns `hasLiveAttempt`/`canRetry`/`attemptsRemaining`; powers Resume payment |
| `reconcileAttemptWithXPay(attempt)` 🆕 | **Pre-intent reconciliation + C2** — one bounded, breaker-guarded `GET /payment/intent/details/{pi_id}` that classifies the real state (succeeded / still non-terminal / failed) and applies it via the shared handler |
| `handleXPayWebhookEvent(payload, meta)` | Signature-agnostic event application (shared by webhook + `refresh` + reconciliation) — §6.5 |
| `applySucceededIntent(intent, source)` | The **only** fulfilment path — terminal guard (A1), paid-after-cancel guard (A7), amount check, order-changed guard (C4) |
| `markIntentFailed(intent, source)` | Failure transitions — **terminal-state guard first (A1)**, restock only when certain no money moved (§9.2) |
| `assertNotPaid(payment)` 🆕 | The shared terminal-state guard (A1) used by every mutating path |
| `createXPayRefund(orderId, input, adminId)` | Phase 2 |
| `xpaySanitizeError(error)` 🆕 | **A3** — strips credentials/PII before any logging (used by the client *and* the error middleware) |

**Single-writer rule:** every state transition goes through `handleXPayWebhookEvent` / `applySucceededIntent`. The status endpoint's `refresh` path and the reconciliation job never write state directly — they call the same functions. One code path means one place to reason about idempotency.

### 6.4 Amount conversion (`xpay.constants.ts`)

```ts
/**
 * Order.total (Decimal(10,2), PKR major units) → the integer `amount` we send.
 *
 * Per §2.3: `amount` is PKR in whole rupees and fractional totals are rounded UP
 * to the ceiling (product-owner decision). A ceiling round never under-charges,
 * and the adjustment is persisted so the order is always reconcilable.
 *
 * Decimal arithmetic only — Prisma ships decimal.js, so we never float-multiply.
 */
export const toXPayAmount = (
  total: Decimal | number | string,
): { amount: number; roundingAdjustment: Decimal } => {
  const value = new Decimal(String(total));          // exact
  const amount = value.ceil();                        // round UP to whole PKR
  return { amount: amount.toNumber(), roundingAdjustment: amount.minus(value) };
};
```

Unit-tested against: whole rupees (no adjustment) · `x.00` (no adjustment) · `x.01` → ceil + adjustment `0.99` · `x.50` → ceil + `0.50` · negative/zero (rejected upstream as an invalid order) · large values · Prisma `Decimal` instances · no float drift.

### 6.5 Notification handling

**Correlation (in order):**

1. `payment_intent_id` → `XPayPaymentAttempt`
2. else `metadata.order_reference` → `Order` (by `orderNumber`), then the latest attempt for that order
3. else → **accept and store with a warning**, return 200 (§12.3). Never 5xx something we can never apply.

**Dispatch on `payload.status`:**

| `status` | Handler behaviour |
|---|---|
| `succeeded` | `applySucceededIntent` — terminal guard → environment guard → amount check → conditional transition → emails. Idempotent |
| any non-succeeded value | `markIntentFailed` — **terminal-state guard first** (see below), then record `failureCode`/`failureMessage` + `transaction_details`, set `Payment FAILED` + `Order PAYMENT_REJECTED`, notify the customer, **restock only if the attempt is terminal** (§9.2 — and **never** on `AMOUNT_MISMATCH`). The attempt row records the payload either way |

> ### ⚠️ A1 — Terminal-state guard (mandatory in *every* path)
>
> XPay documents **no event-ordering guarantee**, so a non-succeeded notification can arrive *after* a succeeded one. Without this guard, a late `failed` event would **un-pay a paid order** (`Payment FAILED` + `Order PAYMENT_REJECTED`), which is money-critical and very hard to diagnose in production.
>
> **Rules:**
> 1. `applySucceededIntent` and `markIntentFailed` both start by loading the **current** payment state.
> 2. If `Payment.paymentStatus === 'PAID'` (or `Order.status === 'CONFIRMED'`), then:
>    - a **non-succeeded** notification → **do not apply**. Record the payload on the attempt, log at `warn` as an **anomaly** (`xpay.webhook.out_of_order`), raise the metric/alert, and return 200. The payment stays PAID.
>    - a **succeeded** notification → idempotent no-op (already the primary duplicate defence).
> 3. Refund/`REFUNDED` states are equally terminal for fulfilment purposes and are only ever left via a refund (Phase 2).
> 4. **One-way order state machine:** `CONFIRMED` never transitions back to `PAYMENT_REJECTED`/`CANCELLED` by automation. A human may do it explicitly (with a refund decision), never a webhook.
> 5. Every transition remains **conditional** (`updateMany({ where: { paymentStatus: <expected> } })`) so a concurrent duplicate cannot double-apply.

**`applySucceededIntent(intent, source)` — the only fulfilment path:**

```
1. Resolve the attempt + order (correlation above). Unknown → log warn + accept, no state change.
2. TERMINAL GUARD (A1): already PAID? → idempotent no-op (log, return). Primary duplicate defence.
3. Order-state guard (A7):
      Order.status === 'CANCELLED' or the order was already restocked by the sweep?
      → DO NOT FULFIL. We no longer hold stock.
        · keep Payment = PAID (the money is real and must stay visible)
        · flag for review: rejectedReason = 'PAID_AFTER_CANCEL'
        · ALERT admins: refund owed / re-fulfil decision required
        · metric xpay.paid_after_cancel; return 200
4. Environment guard: payload.mode must equal XPAY_CONFIG.mode → mismatch: refuse + alert.
5. AMOUNT CHECK (core control, §7.5):
      intent.amount === attempt.amountSent        (exact integer equality)
   mismatch → do NOT mark paid and DO NOT RESTOCK (A2 — money moved; we owe a refund, not stock)
            → Payment FAILED, rejectedReason = 'AMOUNT_MISMATCH'
            → attempt.failureCode = 'AMOUNT_MISMATCH'
            → order held for manual review (no auto-cancel, no restock)
            → admin alert: possible tampering, or a pricing/unit bug
6. Verify currency === 'PKR'.
7. ORDER-CHANGED GUARD (C4):
      if order.total !== xpayAmountSent (an admin edited the order while the customer paid)
      → still mark PAID (the customer paid what they agreed to), but flag
        rejectedReason = 'ORDER_TOTAL_CHANGED' and ALERT for manual review before fulfilment
8. Transaction:
      Payment { paymentStatus: PAID, paidAt, xpayTransactionId,
                xpayTransactionStatus, xpayCustomerId,
                xpayFailureCode: null, xpayFailureMessage: null }
      Order   { status: CONFIRMED, paymentStatus: PAID }
      XPayPaymentAttempt { piStatus: 'succeeded', transactionId, transactionStatus,
                           lastWebhookPayload, lastWebhookAt }
   — all conditional on the previous state so a concurrent duplicate cannot double-apply
9. After the response: sendOrderReceiptEmail(order) + sendAdminOrderNotification(order)
```

> Step 4 is not theoretical: a stage webhook must never be able to mutate a live order (or vice versa), and `payload.mode` is supplied precisely so this can be checked.

### 6.6 G7 — Dedicated state machine + provider mapper (module boundaries)

The reviewed plan (§3, §17) asks for two small modules whose absence is exactly how payment code rots. We adopt both:

**`src/services/payment.state-machine.ts`** — one table of legal transitions, used by *every* mutating path:

```ts
/**
 * Internal payment states. NOTE: these are OUR states — provider values are
 * mapped in xpay.mapper.ts and never assigned directly (reviewed plan §17:
 * "Never blindly assign payment.status = webhook.status").
 */
export type InternalPaymentStatus =
  | 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

const LEGAL: Record<InternalPaymentStatus, InternalPaymentStatus[]> = {
  PENDING:  ['PAID', 'FAILED'],
  PAID:     ['REFUNDED'],        // terminal for fulfilment; late events cannot regress it (A1)
  FAILED:   ['PENDING', 'PAID'], // a retry may legitimately succeed — new attempt
  REFUNDED: [],                  // terminal
};

export const canTransition = (from: InternalPaymentStatus, to: InternalPaymentStatus): boolean =>
  LEGAL[from].includes(to);

/** Throws/returns false for any illegal move — the enforcement point for A1. */
export const assertTransition = (from: InternalPaymentStatus, to: InternalPaymentStatus): void => {
  if (!canTransition(from, to)) {
    throw new IllegalStateTransitionError(from, to); // logged as an anomaly, never applied
  }
};
```

**`src/services/xpay.mapper.ts`** — the single place provider values become ours:

| Provider input | Internal result |
|---|---|
| `pi_status: requires_payment_method` | `PENDING` (retryable) |
| `pi_status: requires_action` | `PENDING` (+ UI `CUSTOMER_ACTION_REQUIRED`) |
| `pi_status: requires_capture` | `PENDING` (manual capture not used) |
| `pi_status: succeeded` / webhook `status: succeeded` | `PAID` |
| webhook `status: <failure>` | `FAILED` (only when the transition is legal) |
| `transaction_details.status` (e.g. `CAPTURED`) | stored verbatim on the attempt as audit context — **never** a promotion (fulfilment still requires `pi_status: succeeded`) |
| `transaction_details.status: FAILED` beside a retryable `pi_status` | `FAILED` — the attempt's own money verdict (§6.15) |

**Why this is more than tidiness:** `assertTransition` becomes the *single* place that enforces A1, instead of the guard being re-implemented (and eventually forgotten) in `applySucceededIntent`, `markIntentFailed`, the reconcile job and the admin refund path. The mapper is the *only* file that knows XPay's vocabulary, so a provider status rename is a one-file change — and the reviewed plan's rule 7 ("terminal payment states cannot regress") becomes executable rather than aspirational.

### 6.7 Status & failure mapping

**`pi_status` → our enums (no new enum values needed):**

| XPay `pi_status` / webhook outcome | `Payment.paymentStatus` | `Order.status` | Notes |
|---|---|---|---|
| `requires_payment_method` | `PENDING` | `PENDING` | Initial; also the post-failure retryable state |
| `requires_action` | `PENDING` | `PENDING` | 3DS in progress in the browser |
| `requires_capture` | `PENDING` | `PENDING` | Not used (auto-capture) |
| `succeeded` | `PAID` | `CONFIRMED` | Fulfilment |
| webhook `status: failed` / declined | `FAILED` | `PAYMENT_REJECTED` | Retryable on the same order |
| amount mismatch | `FAILED` | `PAYMENT_REJECTED` (held for review) | Alert; **no restock, no auto-cancel** — money moved (A2) |
| paid after the order was cancelled/restocked | `PAID` (kept) | `CANCELLED` (unchanged) | `rejectedReason = 'PAID_AFTER_CANCEL'`; **never fulfilled**; refund decision by a human (A7) |
| order total changed while paying | `PAID` | `CONFIRMED` (flagged) | `rejectedReason = 'ORDER_TOTAL_CHANGED'`; review before shipping (C4) |
| late non-succeeded event for a PAID payment | `PAID` (unchanged) | `CONFIRMED` (unchanged) | Not applied; logged as an out-of-order anomaly (A1) |
| abandoned / expired intent | `FAILED` | `CANCELLED` | Restock after grace (§9.2) |
| full refund (Phase 2) | `REFUNDED` | `REFUNDED` | Phase 2 |

**Curated failure messages** (never render gateway text — §7.7). The `failureCode` is **derived** by `classifyProviderFailure` (§6.15) from the transaction verdict and the acquirer's code — not copied from `pi_status`, which for a failed wallet attempt says `requires_payment_method` and names nothing a customer can act on:

| `failureCode` | Customer message |
|---|---|
| `AMOUNT_MISMATCH` | "We couldn't verify the payment amount, so the order wasn't confirmed. Our team has been notified." |
| `DECLINED` (issuer decline; also the acquirer's `05`/`51`) | "Your payment was declined. Please try another card or a different payment method." |
| `AUTH_FAILED` (3DS / wallet OTP challenge failed) | "We couldn't verify your identity with your bank, so the payment wasn't completed." |
| `JAZZCASH_FAILED` (any other wallet failure) | "The JazzCash payment wasn't completed. You can try again, check your payment details, or use another method." |
| `JAZZCASH_DETAILS_MISMATCH` (**new — §6.15**) | "JazzCash couldn't match your wallet details, so the payment wasn't completed. Check that your JazzCash mobile number and CNIC are correct, then try again." |
| `TIMED_OUT` (expired / cancelled / timed out at the provider) | "The payment timed out before it completed. You can try again." |
| `PAYMENT_FAILED` (definitively failed, nothing actionable) | The generic copy below |
| gateway unreachable (breaker open) | "Online payment is temporarily unavailable. Please choose Cash on Delivery or bank transfer." |
| fractional total (rounded up) | No message — the panel shows the rounded chargeable amount (§2.3) |
| anything unmapped (neither our enum nor a recognisable provider reason) | "Your payment couldn't be completed. Please try again or choose Cash on Delivery." |

---

### 6.14 PaymentIntent method vocabulary — fail fast, never guess (added 2026-09-29)

`POST /public/v1/payment/intent` accepts exactly `card | bank | token` (§2.7). The registry's `apiValue` is therefore typed `XPayIntentMethodType | null`, and `resolveCheckoutMethod` — the single place where an SDK value becomes an API value — is the enforcement point:

- an entry whose `apiValue` is `null` (**not established** with the provider) or is absent from `XPAY_INTENT_METHOD_TYPES` is **refused before any HTTP call**: `PaymentConfigurationError` (`PAYMENT_GATEWAY_MISCONFIGURED` → gateway-unavailable copy plus the COD / Bank-Transfer switch, never a decline), `xpay.intent.create{result="misconfigured_method"}`, and one log line naming the SDK value, the bad `apiValue` and the accepted enum.
- the resolved type is **narrowed** by `isXPayIntentMethodType`, so `payment_method_types: method.apiValue` can only ever be built from a verified value.

**Why fail fast instead of sending and inspecting the answer:** a rejected `payment_method_types` returns HTTP 400 whose text contains "method", `mapProviderFailure` maps that substring to `PROVIDER_METHOD_NOT_ENABLED` ("That payment method is not enabled for this account"), and the panel renders it as *"That payment method is not available right now"* — a sentence about **the customer's** choice describing **our** configuration bug, with nothing in it an engineer could act on. Live JazzCash failed exactly this way: the registry carried the hosted-checkout spelling `jazzcash-wallet` as an `apiValue`, XPay refused it, and the customer was told their method was unavailable. Refusing locally keeps the blame, the alert and the runbook on our side, and turns a silent misconfiguration into a loud one.

---

### 6.15 The transaction verdict — `pi_status` and `transaction_details` disagree by design (added 2026-09-29)

**A live JazzCash wallet payment failed and nothing on our side said so.** The notification arrived as:

```jsonc
{ "status": "requires_payment_method",
  "transaction_details": { "status": "FAILED", "gateway": "jazzcash-wallet",
                           "status_code_from_bank": "156",
                           "response_from_bank": "Transaction failed. The CNIC and mobile number you provided do not match or the provided mobile number does not have a JazzCash Wallet." } }
```

`requires_payment_method` is also exactly what a **genuinely in-progress** attempt reads (§6.7), so the mapper classified a dead payment as *still live*: the panel had no terminal state to settle on and stayed on *"still confirming"* for a customer whose money had not moved.

**XPay's two statuses answer different questions, and on bank/wallet rails they routinely disagree:**

| Signal | The question it answers |
|---|---|
| `status` / `pi_status` | The state of the **container** the customer may reuse — it returns to `requires_payment_method` after *any* failed attempt |
| `transaction_details.status` | The verdict on **this attempt's money** — `CAPTURED`, `FAILED`, `DECLINED`, … |

`deriveIntentVerdict` (`src/services/xpay.mapper.ts`) is the **single** authority for "did this attempt fail?", used by the webhook dispatcher, the retrieve/`?refresh=1` path and the reconciliation sweeps, so the three can no longer disagree about the same PaymentIntent. Precedence:

1. **`pi_status: succeeded` wins outright.** A stale transaction failure beside a succeeded intent is exactly the out-of-order case A1 exists for; fulfilment may never be blocked by a transaction string.
2. **A transaction failure on a retryable PI status is a failure** — eligible statuses are `requires_payment_method`, `requires_action` and *absent*. `requires_capture` is deliberately **not** eligible: the authorization already succeeded, so a contradictory `FAILED` beside it keeps the PI-only reading and leaves the amount/fulfilment paths in charge (the conservative outcome for a payload that disagrees with itself).
3. **Otherwise the PI status decides**, exactly as before — including the two `requires_*` values that stay `PENDING` because the customer may yet complete them in the element.
4. **A present-but-unknown PI status is never acted on, even beside a transaction failure** (`unrecognised` → nothing applied, `xpay.indeterminate` counted). An *absent* PI status does not block a transaction-declared failure: there is no PI opinion to contradict, and `unrecognised` stays false so the verdict is applied — `unrecognisedPiStatus` still carries the D1 vocabulary-moved signal for ops (§13).
5. **A transaction verdict never promotes.** Fulfilment still requires `pi_status: succeeded`; `CAPTURED` remains audit context (§6.6).

**The reason the customer is shown is curated, not mirrored** (`classifyProviderFailure`, `XPAY_FAILURE_CODE`): most actionable first — `JAZZCASH_DETAILS_MISMATCH` (bank code `156`, or CNIC/mobile wording), then `JAZZCASH_FAILED`, `TIMED_OUT`, `DECLINED` (`05`/`51`/decline wording), `AUTH_FAILED`, else `PAYMENT_FAILED`. `DECLINED`/`JAZZCASH_FAILED`/`AMOUNT_MISMATCH` remain the codes the panel already knew; `JAZZCASH_DETAILS_MISMATCH`, `AUTH_FAILED` and `PAYMENT_FAILED` are new to it (frontend change-log **2.2c**).

**What is stored, and what is not.** The Payment keeps `xpayFailureCode` (our enum) and `xpayFailureMessage` — an **enum-only** detail string, `pi=<x> txn=<y> gateway=<g> bank=<n>`, because that column is served by the status API to a browser. The acquirer's own sentence is **never** stored on a row an endpoint serves and never returned (§8.3b rule 1, §7.7); it goes to the attempt's `lastWebhookPayload` and to the ops log line, where the exact wording is what explains the failure to a human.

**Two consequences elsewhere, both required for the fix to hold end to end:**

- **§9.1 — the retry must stay open.** `assertNoConflictingAttempt` treats a *recorded* failure as "not a live attempt" however the provider's PI string reads, so the customer is not refused with *"a payment for this order is still being completed"* — and no retrieve is spent proving it. The reconcile still runs for every attempt that carries **no** failure, so the A6/C2 double-charge window stays closed.
- **§5.2/§9.2 — the retrieve path, and the sweeps.** A retrieve of a failed wallet attempt also answers `requires_payment_method`, so `reconcileAttemptWithXPay` classifies it the same way, returns `failureCode`/`failureMessage`/`transactionDetails`, and `?refresh=1` applies it through `markIntentFailed` — the shared handler, with A1 and the attempt ledger intact. `syntheticPayloadFromRetrieve` carries `transaction_details` so a failure discovered by a sweep or a refresh is recorded with **the same** reason a webhook-discovered one gets. A refresh on a live attempt that carries no verdict changes nothing.

**Tests.** `tests/unit/xpay-failure-verdict.test.ts` (18 cases: the verdict's precedence, the classification, and that the detail never contains provider prose); `tests/integration/xpay-fulfilment.db.test.ts` (the live notification through the dispatcher, the status view offering the retry, the guard, and a retrieve-shaped payload); `tests/integration/xpay-intent-guards.db.test.ts` (the retrieve classification and `?refresh=1`, driven through the injectable transport).

---

## 7. Security Requirements (audit + XPay-specific)

Findings from the 2026-09-22 audit of the current checkout/payment stack, with resolutions. **H = High (prerequisites), M = Medium (in-scope for this branch), X = XPay-specific.**

### 7.1 H1 — Capture the raw request body

**Problem:** `src/app.ts:74` mounts `express.json({ limit: '10mb' })` globally, which consumes the stream and discards the raw bytes.

**Why we still fix it even though XPay re-serializes:** the documented webhook recipe hashes `JSON.stringify(payload)`, so verification *can* work without raw bytes — but (a) the reference plugin and the docs disagree on serialization flags, (b) we want the raw bytes for exact-payload audit, and (c) if XPay ever moves to raw-body signing, nothing breaks. Cost is one buffer reference.

**Fix:**

```ts
// src/app.ts
declare module 'express-serve-static-core' {
  interface Request { rawBody?: Buffer }
}

app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      // Retain raw bytes for HMAC verification + payload audit (XPay webhooks).
      // Cheap: a reference to the buffer the parser already allocated.
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);
```

**Why not `express.raw()` on the webhook route:** the global parser at `app.ts:74` runs before the webhook router at line 97, so a route-level raw parser would receive an already-consumed (empty) stream. Capturing in `verify` avoids ordering traps and keeps one parser.

**Notes:** the webhook must parse **after** verification; `rawBody` presence is asserted in the middleware chain (missing → `400`, fail-closed); a test asserts that a deliberately re-serialized body still verifies through the fallback path while a tampered body does not.

### 7.2 H2 — Remove the hard-coded CSRF secret fallback

**Problem:** `src/middleware/csrf.middleware.ts:10` fell back to `'your-csrf-secret-change-in-production'`. If the env var were ever absent in production, **guest checkout CSRF becomes universally forgeable** → fake orders, receipt-upload abuse, and forged XPay intent creation. `CSRF_SECRET` is now configured in local + production (confirmed), so the fallback is a latent risk only — removed here.

```ts
const CSRF_SECRET = process.env.CSRF_SECRET;

if (!CSRF_SECRET || CSRF_SECRET.length < 32) {
  throw new Error(
    'CRITICAL SECURITY ERROR: CSRF_SECRET must be set (min 32 chars). ' +
    'Application cannot start without a secure CSRF secret.',
  );
}
```

Also: add `CSRF_SECRET` to `.env.example` (it was undocumented) with an `openssl rand -hex 32` hint, and add the length guard from M3. Misconfiguration becomes a deploy-time failure instead of a silent vulnerability.

### 7.3 H3 — Webhook verification must fail closed

**Problem:** `src/controllers/webhook.controller.ts:19-21` returns `true` (accept) when `BREVO_WEBHOOK_SECRET` is unset. For email tracking that is a minor convenience; for a **payment** webhook it would let anyone who discovers the URL mark orders as paid. The Brevo secret is now configured in local + production (confirmed), so the escape hatch is removable.

**Fix:**

- **XPay webhook:** if `XPAY_WEBHOOK_HMAC_SECRET` is missing → verify nothing, process nothing, respond `503 { error: 'GATEWAY_MISCONFIGURED' }`, log at `error` with an ops alert. XPay retries, so nothing is lost once the secret is restored.
- **Brevo webhook:** make the missing-secret path fail closed too (`401` + error log).
- Belt-and-braces: `src/config/xpay.ts` refuses to boot when `XPAY_ENABLED=true` and any of `XPAY_API_KEY` / `XPAY_API_SIGNATURE_SECRET` / `XPAY_WEBHOOK_HMAC_SECRET` / `XPAY_ACCOUNT_ID` is missing — a misconfigured deploy never serves checkout at all.
- **Environment pairing check:** at boot, assert that the API base URL, SDK URL and `NEXT_PUBLIC_XPAY_PUBLISHABLE_KEY` all belong to the **same** environment (test vs live), and log the detected `mode` (never the keys). Mixing environments is a documented cause of `Invalid credentials` (Q2).

### 7.4 M4 / X1 — Idempotency & replay protection

**Problem:** no idempotency infrastructure exists anywhere, and XPay's docs explicitly state retry timing and event ordering are **undefined** while requiring merchants to *"prevent a repeated notification from repeating the same business action."*

**Fix:**

- `ProcessedWebhookEvent` ledger with a composed `eventKey` (provider event id when present, otherwise a deterministic hash of the identifying fields) — §4.4.
- `XPayPaymentAttempt` ledger keyed on the unique PaymentIntent id — §4.3.
- All state transitions are **conditional** (`updateMany({ where: { paymentStatus: 'PENDING' } })` style), so even a concurrent duplicate cannot double-apply.
- Slow work (emails, admin notifications) happens **after** the 2xx.
- `requires_action` is a *non-terminal* state: a later notification for the same PI that says `succeeded` must still be applied even though the earlier one was already "processed". The ledger therefore stores **every distinct notification** (a different status ⇒ a different `eventKey`); the dedupe key must not collapse a status *transition* into the original event.

### 7.5 X2 — Amount verification (core payment control)

The webhook is signed, but a **mismatch between the amount XPay collected and the amount we sent must still block fulfilment** — this catches unit mistakes (the Q1 risk), pricing bugs, stale totals and gateway misconfiguration:

```
intent.amount   ===  attempt.amountSent     // exact integer equality (§6.5 step 4)
intent.currency ===  'PKR'
```

On mismatch: never mark paid, set `Payment FAILED / AMOUNT_MISMATCH`, alert admins, and let a human reconcile. Combined with the existing server-side total recomputation (`order.service.ts:358`) and the `expectedTotal` check (line 361), the amount is verified at **order creation**, **intent creation**, and **fulfilment** — three independent points.

### 7.6 X3 — Handling `pi_client_secret` and `encryptionKey` safely

These must reach the browser for `confirmPayment()`, so they need explicit rules:

| Rule | Reason |
|---|---|
| Return them **only** via our own server action, over HTTPS, to the order owner | They authorise a payment attempt on a specific PI |
| **Never** log them (client, Winston, error reporters) | Bearer-like credentials for that PI |
| **Never** persist them client-side (`localStorage`/`sessionStorage`/cookies) | XSS-harvestable; being per-PI, they never need to survive a reload |
| **Never** store `clientSecret` in our database | Unneeded server-side: the webhook and retrieve API are our sources of truth |
| Re-fetch or create on retry; never reuse across PaymentIntents | A PI-scoped secret is invalid elsewhere and reuse obscures attempt history |
| Drop them on unmount/success | Minimises the exposure window |

### 7.7 X4 / M1 — Logging & PII hygiene

The docs are explicit: *"Do not store sensitive card values, API secrets, webhook secrets, or full reusable payment tokens in application logs."*

| Never logged | Logged instead |
|---|---|
| `x-api-key`, API signature secret, webhook HMAC secret, any signature | `mode` (`test`/`live`) and key **presence** checks |
| `pi_client_secret`, `encryptionKey` | PI id and attempt number |
| Card number/expiry/CVV (we never receive them) | Payment method type |
| Full webhook payload at `info` | Payload persisted in `ProcessedWebhookEvent.payload` (90-day retention); logs carry `eventKey`, type, PI id, `orderId`, amount |
| Full XPay response bodies | HTTP status, `responseStatus`, PI id |
| **The PI create request payload** — it contains the customer's `name`, `email` and `phone` (**B4**). Those keys are added to the §7.7 redaction list alongside `clientSecret`/`encryptionKey` | `orderId`, PI id, `amountSent`, method, `mode` |
| **axios error objects** — `config.headers` (the API key + signature), `request`, `response.config` (**A3**) | the sanitized shape from `xpaySanitizeError()` |

**M1 fix:** `src/middleware/error.middleware.ts:19-25` logs `body: req.body` verbatim. Replace it with an allow-listed projection that redacts `password`, `csrfToken`, `csrfSignature`, `receiptToken`, `guestEmail`, `guestPhone`, `clientSecret`, `encryptionKey` and the auth/xsrf headers, keeping `path`, `method` and the existing `requestId` for traceability.

### 7.8 X5 — Payment-element embedding hardening (now MVP, not Phase 2)

Because the element lives on our page (§3.1), a CSP is ultimately required — but **sequencing matters more than speed here** (product-owner decision, 2026-09-22):

1. **Ship the MVP with no CSP first** — exactly as the app behaves today, so nothing can block the payment iframe while we are still proving the integration.
2. ✅ **Done 2026-09-30 (answers Q4 / FE-Q1):** the origins were captured from **DevTools → Elements/Network** during a staging checkout — the SDK script **and** the element iframe are both `https://js.xstak.com` (iframe document at `/v5/core-stage/index.html`), and the element's API calls are issued **from inside the iframe** (§7.9). No XPay support involvement was needed.
3. **Now add the CSP to `proxy.ts`** as a follow-up commit in the **same branch**, built from named origin constants, **report-only first** in staging with violation reporting, and **zero violations** on a full payment run before production.

That ordering de-risks the one real failure mode (an over-eager CSP silently blocking payment) while still landing the hardening before go-live.

| Requirement | Detail |
|---|---|
| CSP | `script-src` + `frame-src` allowing `https://js.xstak.com` (the SDK **and** the element iframe — confirmed 2026-09-30, §7.9). `script-src` must also keep **`'unsafe-inline'`**: the 3DS2 challenge auto-submit is an **inline script inside the SDK's provider-generated `srcdoc` frame**, which inherits our policy and cannot carry a nonce we inject (see the §7.9 addendum). `connect-src 'self'`. **Correction to the earlier assumption:** the element's calls to `xstak-pay-stg.xstak.com` are issued *from inside the iframe* and are governed by the iframe's own policy, so that host is **not** needed in ours unless a first-party call is ever added. **No wildcards.** `frame-ancestors 'self'` retained |
| CSP `form-action` | **Deliberately omitted — do not set it to `'self'`.** The 3DS2 challenge form posts cross-origin from a `srcdoc` frame that inherits our CSP, to an **issuer-chosen** ACS host (`mtf.gateway.mastercard.com` in the 2026-09-30 run); narrowing this directive breaks the OTP step for cards whose ACS differs. If a policy eventually requires it, allow `https:` — never a single host |
| `X-Frame-Options` | `DENY` stays for our own pages (we are the *embedder*, not the embedded) |
| `Permissions-Policy` | Added and reviewed; the Payment Request API not delegated unless XPay's SDK requires it |
| Iframe attributes | Exactly as XPay documents. **Observed 2026-09-30:** the card frame is `<iframe src="https://js.xstak.com/v5/core-stage/index.html" title="Secure card payment input iframe" name="payment" id="iframe12345_#xpay-element" referrerpolicy="origin" allow="publickey-credentials-get *">` — no `sandbox` attribute, no `allow-same-origin`. **Note the delegation:** `allow="publickey-credentials-get *"` is WebAuthn/passkeys, so any `Permissions-Policy` response header we add **must** grant `publickey-credentials-get` for `https://js.xstak.com`, or the feature stays at its `self` default and passkeys break inside the payment frame (frontend §7.4) |
| Verification | CSP violation reporting in staging with **zero violations** on a full payment run before production |
| `dangerouslyAllowSVG` | Set `false` (frontend F1) before third-party payment JS is allowed on the page |
| CSRF signature storage | Memory-only (frontend F3) — removes a token-harvesting surface co-resident with payment JS |

> These were "Phase 2 prerequisites" in revision 1.0. They are now **in scope for this branch, but sequenced *after* the origin capture** rather than before the first staging test (§7.8).

### 7.9 B7 — Verify how XPay Element actually renders (PCI scope) ✅ **RESOLVED 2026-09-30 — iframe-isolated, SAQ-A-EP confirmed**

**Verified in staging (2026-09-30), from two real checkout runs — the record G-5 asked for:**

| # | Observation | Result |
|---|---|---|
| 1 | **Elements** — where the card fields live | Inside a **cross-origin iframe**: `https://js.xstak.com/v5/core-stage/index.html` (`<iframe … title="Secure card payment input iframe" name="payment" referrerpolicy="origin" allow="publickey-credentials-get *">`, no `sandbox` attribute). Identical across both checkouts. The **3DS2 challenge** overlay is injected by the SDK **inside our `#xpay-element` container** (§7.9 addendum) |
| 2 | **Network** — where the card data goes | `POST https://xstak-pay-stg.xstak.com/public/v1/payment/intent/confirm?pi_client_secret=…` issued **from the iframe** (`Referer: https://js.xstak.com/`). The card fields in the body (`number`, `cvc`, `exp_month`, `exp_year`, `cardholder_name`) are **ciphertext** — base64 blobs consistent with client-side encryption under the `encryptionKey` |
| 3 | **Our origin** — what reaches us | Nothing card-shaped. The only requests to our own origin during the run are the Next.js server actions carrying `orderId` / `paymentIntentId` / `guestEmail`. No PAN, no CVC, no expiry — not in a header, not in a body |
| 4 | **Credentials on the wire** | `x-api-key` is the **publishable** key (`xpay_pk_test_…`) plus `x-account-id`, exactly as S2 requires; `pi_client_secret` appears only inside the **iframe's own** request URL (S3 governs our side: never log or persist it — unchanged) |

**Conclusion: the element is iframe-isolated.** Our scope is **SAQ-A-EP** — confirmed by observation, not assumed. The second row of the table below (fields rendered in our DOM) **does not apply**, so the escalation it triggers — re-auditing every third-party script on the checkout route as cardholder-data-environment surface — is **not** required on this evidence. The CSP is still **mandatory** (a CDE with an embedded payment page requires one under SAQ-A-EP) and remains the last security item on the frontend (§7.4 / FE-Q1 / FE-12).

> **Addendum — the 3DS2 challenge frame (answered the same day).** The one thing this run could not show was the challenge step, and it matters for the CSP rather than for the scope. The sandbox **3DS2 Challenge** card produced exactly what the SDK documents: a **full-viewport overlay the SDK injects into our DOM** (`#3ds-popup-main__xpay-element`, `position: fixed; inset: 0; z-index: 2`, `data-dom-node="#xpay-element"`) containing a boxed iframe (`#3ds-iframe__xpay-element`, 40 % × 75 %) that is **`srcdoc`-based, not `src`-based**: its content is an inline `<form action="https://mtf.gateway.mastercard.com/acs/mastercard/v2/prompt" method="POST">` carrying a `creq` field, plus an **inline script** that submits it. Three consequences, all recorded in §7.8:
> 1. **No new `frame-src` origin** — there is no third-party frame URL to allow; a `srcdoc` frame inherits the embedder's origin, which is precisely why the SDK can build it.
> 2. **`form-action` must not be narrowed.** A `srcdoc` document inherits our CSP, so the challenge's cross-origin POST to the issuer's ACS is governed by **our** `form-action`. A typical `form-action 'self'` hardening would therefore **break every 3DS2 challenge** — and pinning one ACS host is unsafe, because the ACS is chosen per *issuer* (this run went to Mastercard MPGS, other cards go elsewhere). The CSP therefore omits `form-action` (documented as a deliberate omission), or at most allows `https:`.
> 3. **`script-src` must keep `'unsafe-inline'`** (or accept the challenge breaking). The auto-submit is an **inline script inside the provider-generated srcdoc document** — we cannot inject a nonce into it, so a nonce/hash-only policy would silently block the OTP step.
>
> For the scope this changes nothing: the OTP/CREQ travels **browser → ACS directly**, never through our origin or our backend, and the frame's script is provider-generated content inside a frame we do not script into. **SAQ-A-EP stands.**

> **Production host names — ✅ answered 2026-09-30** by the official **XPay Go-Live Guide** (`XPAY_GO_LIVE_GUIDE.md`, PostEx docs): the production **API base URL is `https://xstak-pay.xstak.com`** (vs `xstak-pay-stg.xstak.com` in stage) and the production **Web SDK is `https://js.xstak.com/v5/xpay.js`** (vs the stage artefact). **The origin is identical in both environments**, so this CSP needs no production variant at all — only the paths and the backend's API host differ, and the API host is not in our policy anyway (the element calls it from inside its own iframe). Our `.env.example` already documents the same pair (`XPAY_LIVE_API_BASE_URL=https://xstak-pay.xstak.com`, `XPAY_SDK_URL=https://js.xstak.com/v5/xpay.js`), which closes the G-10 ambiguity too.

**The question, as it stood before this observation.** The docs call the element "XPay-hosted payment fields" and the OpenAPI says the card form is rendered in a **secure iframe**. But `confirmPayment()` receives `encryptionKey`, which implies **client-side encryption** of the collected values. Those two statements pull in different directions, and the answer materially changes our obligations:

| If the fields are… | Our PCI scope | What we must guarantee |
|---|---|---|
| **A cross-origin iframe** (expected) | **SAQ-A-EP** | Host-side hygiene: CSP, no card-field DOM access, no keylogging our own page |
| **Rendered in our DOM** (possible) | **Materially higher** — the cardholder-data environment touches our page | Every script on the page is in scope: CSP becomes mandatory immediately, XSS and third-party-tag posture must be tightened before launch, and the Element's own JS becomes part of our audit surface |

**The procedure used (M27 — executed 2026-09-30):**

1. DevTools → **Elements**: is the card input inside `<iframe src="…xstak…">` or a direct `<input>` in our DOM?
2. DevTools → **Network**: does the card data POST go direct-to-XPay (iframe origin) or through our own origin?
3. Confirm where `encryptionKey` is used — if the browser encrypts before sending, a *leaked* key would not expose card data, but our page is still handling it.

**Decision rule:** if it turns out **not** to be iframe-isolated, then before go-live we must (a) ship the CSP regardless of the earlier sequencing, (b) re-audit every third-party script on the checkout route, and (c) explicitly record the revised scope. This is why the CSP is already in scope for the branch rather than indefinitely deferred (§7.8).

> **Applied 2026-09-30:** the fields **are** iframe-isolated, so this branch was not triggered. The scope statement stands as **SAQ-A-EP** and the CSP ships because SAQ-A-EP requires one — not because the scope changed.

### 7.10 Findings register

| ID | Severity | Finding | Location | Resolution |
|---|---|---|---|---|
| H1 | 🔴 High | Global JSON parser discards the raw body | `src/app.ts:74` | `verify` capture + parse-after-verify (§7.1) |
| H2 | 🔴 High | Hard-coded CSRF secret fallback | `csrf.middleware.ts:10` | Fail-fast boot check + `.env.example` (§7.2) |
| H3 | 🔴 High | Webhook secret check fails **open** | `webhook.controller.ts:19-21` | Fail-closed for XPay **and** Brevo (§7.3) |
| M1 | 🟡 Medium | `req.body` logged verbatim on errors | `error.middleware.ts:24` | Allow-list redaction (§7.7) |
| M2 | 🟡 Medium | No CSP; no iframe allow-list | `proxy.ts:79` | **Now an MVP blocker** — §7.8 |
| M3 | 🟡 Medium | `timingSafeEqual` without length guard | `csrf.middleware.ts:33` | Length guard (§7.2, §6.2) |
| M4 | 🟡 Medium | No webhook idempotency infrastructure | — | Ledger + conditional transitions (§7.4) |
| X1 | 🟡 Medium | XPay webhook ordering/retries undefined | XPay docs | Ledger + attempt history + reconciliation (§7.4, §8.3) |
| **A1** | 🔴 **Critical** | Late non-succeeded webhook could **un-pay a PAID order** | Handler design | **Terminal-state guard in every path** + one-way order state machine (§6.5) |
| **A2** | 🔴 **Critical** | Amount mismatch would **restock stock while money is held** | §9.2 restock rules | Explicit **never-restock** list: mismatch, paid-after-cancel, any `PAID` state (§9.2) |
| **A3** | 🔴 **Critical** | axios errors carry `x-api-key` + `x-signature` into logs | `xpay.client.ts` | `xpaySanitizeError()` + middleware redaction + regression test (§6.1) |
| **A4** | 🔴 **Critical** | Thrown `confirmPayment` error treated as failure although the outcome may be **indeterminate** | Frontend §8.1 | Definitive vs indeterminate split → indeterminate goes to `confirming`, never `failed` (D1) |
| **A6** | 🔴 **Critical** | **Double-charge window**: a second PI can be created (and paid) before the webhook lands | §5.1 | **Pre-intent reconciliation** + staleness rule + server-side in-flight lock (§5.1) |
| **A7** | 🟠 High | Late success after cancel/restock would fulfil an order we no longer have stock for | §6.5 | `PAID_AFTER_CANCEL` guard: keep money visible, never fulfil, human decides (§6.5 step 3) |
| **B1** | 🔴 **Critical** | Checkout could be used as a **card-validity oracle** (carding) | Flow design | Per-order attempt cap + velocity metric + documented Turnstile/reCAPTCHA escalation (§5.1) |
| **B3** | 🟠 High | Case-sensitive signature compare could reject **every** webhook if hex case changes | §6.2 | Lowercase-normalize before comparing (§6.2) |
| **B7** | ✅ **Closed 2026-09-30** | ~~Unknown whether the element is iframe-isolated; if not, PCI scope is materially higher~~ — **verified: it is iframe-isolated** (card fields inside `https://js.xstak.com/v5/core-stage/index.html`; the card payload posts **from** the iframe, encrypted; nothing card-shaped reaches our origin) | XPay docs ambiguity | ✅ **Scope = SAQ-A-EP, established by observation** (§7.9). CSP mandatory regardless — frontend **FE-Q1** |
| X2 | 🔴 High | ~~Amount unit ambiguity~~ | XPay docs | ✅ Resolved: PKR major units, ceiling rounding (§2.3) |
| X2 | 🔴 High | Amount-unit ambiguity could cause mis-charges | XPay docs (Q1) | Fail-closed on fractional totals + exact amount equality (§7.5) |
| X3 | 🟡 Medium | `clientSecret`/`encryptionKey` reach the browser | Embedded model | Handling rules (§7.6) |
| X4 | 🟡 Medium | Secrets/PII in logs | XPay docs | Logging policy (§7.7) |
| X5 | 🔴 High | Payment iframe on our origin | Embedded model | CSP added **after** origin capture, same branch (§7.8) |

**Also required (secret hygiene):**

- `XPAY_API_KEY`, `XPAY_API_SIGNATURE_SECRET`, `XPAY_WEBHOOK_HMAC_SECRET` are **server-only** — never `NEXT_PUBLIC_*`, never in the frontend repo.
- Only `XPAY_PUBLISHABLE_KEY` and `XPAY_ACCOUNT_ID` may be exposed to the browser (both publishable by design; the account id is required by the element).
- Test and live artifacts must never be mixed (documented `Invalid credentials` trap) — enforced at boot (§7.3).
- PCI: our scope is **SAQ-A-EP** — no card data is stored, processed or transmitted by our systems; XPay's iframe collects it.

---

## 8. Reliability — Timeouts, Circuit Breaker, Reconciliation, Redis

### 8.1 Timeout & retry policy

| Operation | Timeout | Retry | Safety |
|---|---|---|---|
| `POST /public/v1/payment/intent` | 20 s | **No automatic retry while idempotency is unconfirmed (Q16)** — a timeout is **indeterminate** (§12.4); reconcile the existing attempt first, then create only if it is proven failed (§5.1). Reviewed plan §23: *"Do not blindly retry … after an ambiguous timeout unless XPay's current API documentation confirms idempotency semantics."* If Q16 comes back confirming idempotency support, a single tightly-bounded retry may be enabled by config | Safety-first: a retry could create a second PI whose secret reaches the client, and we would have no way to know which one the customer is paying |
| `GET /public/v1/payment/intent/details/{id}` | 10 s | 3 retries, 200 ms base backoff | Safe (idempotent GET) |
| `POST /public/v1/refund` (Phase 2) | 15 s | **0 retries** — refunds must be deliberate | At-most-once by design; reconciliation reconciles state |
| Webhook handler (inbound) | must respond fast | XPay's own retry behaviour applies | `ProcessedWebhookEvent` dedupe |

Implementation reuses the existing `src/utils/retry.ts` helper. Retries apply only to calls that are safe to repeat — never to a refund.

### 8.2 Circuit breaker — **yes, implement it** (in-memory)

**Why:** without it, an XPay outage becomes requests parked on 20-second timeouts, checkout requests piling up, and customers staring at a spinner. A breaker converts a gateway outage into an **instant, explicit, graceful degradation**: the online option is disabled, COD/Bank Transfer keep working, nothing hangs.

**Design — `src/utils/circuit-breaker.ts` (generic, reusable):**

```ts
type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

interface BreakerOptions {
  name: string;
  failureThreshold: number;   // consecutive failures to trip
  successThreshold: number;   // successes in HALF_OPEN to recover
  cooldownMs: number;         // OPEN duration before probing
  /** Count only these as failures (network/5xx). 4xx = our bug, not gateway health. */
  isFailure?: (error: unknown) => boolean;
}

class CircuitBreaker {
  private state: BreakerState = 'CLOSED';
  private failures = 0;
  private successes = 0;
  private openedAt = 0;

  async execute<T>(fn: () => Promise<T>): Promise<T> {
    if (this.state === 'OPEN') {
      if (Date.now() - this.openedAt < this.opts.cooldownMs) {
        throw new PaymentGatewayUnavailableError(); // → 503 PAYMENT_GATEWAY_UNAVAILABLE
      }
      this.state = 'HALF_OPEN';
    }
    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (error) {
      this.onFailure(error);
      throw error;
    }
  }
}
```

| Parameter | Value | Reasoning |
|---|---|---|
| `failureThreshold` | 5 consecutive failures | A single timeout must not disable payments |
| `cooldownMs` | 60 s | Long enough for a hiccup, short enough that recovery is quick |
| `successThreshold` | 2 successes in HALF_OPEN | Avoids flapping on one lucky request |
| Counted as failure | Network errors, timeouts, 5xx, `ECONNRESET` | |
| Ignored | 4xx validation/auth errors from XPay | A bad payload is our bug, not gateway health |

**Behaviour when OPEN (degradation, not failure):**

1. `GET /payments/xpay/config` → `unavailable: true` → the frontend **disables** the online option with a clear message (frontend spec §8).
2. `POST /payments/xpay/intent` → `503 { code: 'PAYMENT_GATEWAY_UNAVAILABLE', retryAfter }`.
3. COD / Bank Transfer are untouched — they never touch the XPay client.
4. `GET /payments/xpay/:piId/status` **keeps working** for DB-only reads (in-flight orders still resolve); only the `?refresh=1` path is blocked.
5. Trip and recovery are logged at `warn`/`info` and counted in metrics (§13).

**Scope decision:** in-memory, per-process — a *local* protection against a *remote* failure, needing no shared state. Accepted consequences: a PM2 cluster with N workers trips up to N times, and counters reset on restart. Both are fine because the breaker protects **our** process, not global consistency.

### 8.3 Reconciliation & sweeps (`xpay-reconciliation.job.ts`)

Registered in `src/jobs/index.ts` alongside the existing jobs (respects the `JOBS_ENABLED=false` kill switch; `initializeJobs()` is already idempotent per process).

| Job | Schedule | Action |
|---|---|---|
| **Stranded-intent reconciler** | every 10 min | Find attempts still non-terminal (`requires_payment_method`/`requires_action`) and older than `XPAY_RECONCILE_AFTER_MINUTES` (default 30) → `GET /payment/intent/details/{pi_id}` → apply `succeeded` (fulfil) or treat as abandoned (fail + restock after grace). This is the **primary** safety net because XPay documents no webhook ordering guarantees |
| **Unprocessed-notification replay** | every 15 min | `ProcessedWebhookEvent { processedAt: null, receivedAt < now − 5 min }` → re-run the handler (idempotent by design) |
| **Abandoned-order sweep** | every 15 min | Orders `XPAY_ONLINE` + `PENDING` created more than `XPAY_ORDER_ABANDON_HOURS` ago (default 6), with no attempt created inside the grace window. **Before cancelling it asks, once:** an attempt recorded `succeeded` is **fulfilled** (the stranded-success repair — a paid order is never cancelled), a non-terminal attempt is verified with the provider (a `succeeded` answer fulfils instead), and if the breaker is OPEN the order is **skipped entirely** (`skippedUnverifiable`) because no money-moved claim can be checked. Only then → `Payment FAILED` (`ABANDONED`), `Order CANCELLED`, **restock**, email a retry link |
| **Ledger cleanup** | daily 2 AM | Extend the existing `cleanupJob`: delete `ProcessedWebhookEvent` and old `XPayPaymentAttempt` payloads older than 90 days (the retention window is documented for audit) |

All jobs are **bounded** (≈100 rows/run) and **breaker-aware**: when the breaker is OPEN they skip XPay calls and retry next cycle, so a gateway outage never causes a retry storm — `PENDING` orders simply stay pending until XPay recovers. For the abandoned-order sweep that rule is stricter than a retry: an order it cannot verify is **not** cancelled, because the cancel is what releases stock.

**Failure containment (2026-09-29).** A sweep's *opening read* — the query that produces its work list — necessarily sits outside the per-item `try` (a per-item catch cannot cover the read that yields the items). That is how a single `P1008 SocketTimeout` on `xPayPaymentAttempt.findMany` rejected out of `reconcileStrandedIntents`, arrived at the process-level handler as an **unhandled rejection**, and made `server.ts` begin a graceful shutdown *while a card payment was in flight*. Two independent mistakes met there, and both are now fixed **in the sweep rather than in the caller**: every exported sweep is wrapped by `containSweepFailure`, so a rejected pass is logged (`[XPayReconcile] <pass> aborted`), counted (`xpay.reconcile.errors`) and **resolved** — the cycle is lost, never the process — and `jobs/index.ts` registers every job through `runDetached` instead of a bare `void job()`, so no scheduled task can raise an unhandled rejection by construction. A sweep deliberately does **not** retry into the outage it just met: the next cycle is minutes away, and "skip and try later" is already the rule everywhere else in this section. `tests/unit/xpay-sweep-containment.test.ts` pins all three properties.

> Note: payment **settlement** (money reaching our account) is XPay's domain with its own reporting, so this is strictly *order-state* reconciliation.

### 8.4 Redis — **recommendation: do NOT introduce it for this feature**

Direct answer to the earlier question *"should we integrate Redis for caching the payments?"*: **no — nothing in this design needs it.**

| Candidate use for Redis | Verdict | Why |
|---|---|---|
| Cache PaymentIntent data | ❌ Unnecessary | The PI is created per attempt and read from the webhook payload; the DB already stores the ids/status. A cache would create a **second source of truth for money-related state** |
| Cache element config / method lists | ❌ Not needed | `/payments/xpay/config` is a tiny, cheap, 60 s-cacheable response; a plain in-process memo (or HTTP cache headers) suffices |
| **Idempotency / dedupe** | ❌ Wrong tool | `ProcessedWebhookEvent` gives durable, transactional, restart-safe exactly-once behaviour. A cache-based dedupe can lose its key (TTL/eviction) and **re-fulfil an order** — unacceptable for payments |
| **Rate-limit store** | ⏭️ Future | `express-rate-limit` is in-memory today, correct for one instance. Redis (`rate-limit-redis`) matters only when we scale to multiple containers |
| **Job queue** (BullMQ) | ⏭️ Future | Today's "verify → dedupe → apply → 2xx; slow work after" is ample. A queue earns its keep when email volume/downstream work grows or we want retry visibility |
| **Distributed circuit breaker** | ❌ Not needed | §8.2 — a *local* breaker against a *remote* failure is the right granularity |
| **Cache for the status endpoint** | ❌ Harmful | The poll reads `Payment`/`Order` directly; Postgres/Neon with the new indexes handles it trivially, and caching payment state invites stale reads exactly when the customer is watching |

**Conclusion:** Redis stays **explicitly deferred** (consistent with `CLAUDE.md`'s current rule). If the platform later scales horizontally, the natural order is: (1) Redis-backed rate limiting → (2) BullMQ for webhook/email work → (3) shared breaker state. **None of these change this spec's schema, API or handler design** — they are additive infrastructure, which is why we should not pay for them now.

### 8.5 Frontend dependency — `js.xstak.com` outage

The embedded model adds one new availability dependency: **the element cannot render if the SDK CDN (`js.xstak.com`) is unreachable.** The frontend spec owns the customer-facing playbook; the backend's responsibilities are:

| Concern | Decision |
|---|---|
| Blast radius | The SDK is loaded **lazily, only when the customer selects the online method** — never in a root layout. A CDN outage therefore cannot affect browsing, search, cart, or COD/Bank-Transfer checkout |
| Orphaned intents | **None.** The PI is created on the **Pay Now click, after the element has mounted successfully**, so a CDN failure happens *before* any XPay API call. An outage costs zero gateway calls and zero dangling PaymentIntents |
| Mid-payment outage | If the CDN dies between mount and confirm, no payment completes: the PI stays non-terminal, and the stranded-intent reconciler (§8.3) followed by the abandoned-order sweep resolve it (order `CANCELLED`, stock restored, retry email). No money moved, no duplicate charge |
| Detection | We cannot probe their CDN from our API, so the frontend reports `xpay.sdk.load_failure`; an elevated rate triggers the alert in §13. A scheduled HEAD/GET probe against the script URL is a cheap belt-and-braces addition |
| Response | No deploy needed: `GET /payments/xpay/config` already exposes `enabled`, so `XPAY_ENABLED=false` hides the option cleanly for everyone while COD/Bank Transfer continue |
| Deliberately NOT done | We do **not** mirror/self-host the SDK (no documented self-host path; risks version drift and breaks XPay's support model) and we do **not** pin Subresource Integrity hashes (their script updates without notice, so a pinned hash would turn a routine update into a self-inflicted outage). Both are open questions for XPay (§17.1) |

---

## 9. Order Lifecycle & State Machine

### 9.1 Status mapping (XPay → our enums — no new enum values needed)

| XPay state / event | `Order.status` | `Order.paymentStatus` | `Payment.paymentStatus` | `XPayPaymentAttempt.piStatus` |
|---|---|---|---|---|
| PI created, `requires_payment_method` | `PENDING` | `PENDING` | `PENDING` | `requires_payment_method` |
| 3DS in progress, `requires_action` | `PENDING` | `PENDING` | `PENDING` | `requires_action` |
| Webhook `status: succeeded` | `CONFIRMED` | `PAID` | `PAID` | `succeeded` |
| Failed attempt (still retryable) | `PENDING` (unchanged) | `PENDING` | `PENDING` | `requires_payment_method` + failure recorded |
| Failure deemed terminal / abandoned | `PAYMENT_REJECTED` | `FAILED` | `FAILED` | failure recorded |
| Amount mismatch | `PAYMENT_REJECTED` | `FAILED` | `FAILED` | `AMOUNT_MISMATCH` |
| Abandoned / swept order | `CANCELLED` | `FAILED` | `FAILED` | failure recorded |
| Full refund (Phase 2) | `REFUNDED` | `REFUNDED` | `REFUNDED` | unchanged |

**Deliberately no new enum values:** the existing `OrderStatus` (`PENDING`, `CONFIRMED`, `CANCELLED`, `PAYMENT_REJECTED`, `REFUNDED`) and `PaymentStatus` (`PENDING`, `PAID`, `FAILED`, `REFUNDED`) cover every state we act on. Granularity lives in `xpayFailureCode` / `xpayPiStatus`.

**Key semantic distinction:** a *failed attempt* is **not** a failed order. Because XPay returns the PI to `requires_payment_method` and the customer can try again (often with a different card or method), we keep the order `PENDING` and record the failure on the attempt. The order only becomes `PAYMENT_REJECTED` when the failure is terminal or the order is abandoned/swept.

**A *recorded* failure is not a live attempt (§6.15).** The pre-intent guard reads the attempt's own `failureCode` before it reads the provider's PI string, so the `requires_payment_method` XPay leaves behind after a failed wallet attempt can no longer be mistaken for one still in flight: the customer's *"Try payment again"* is neither refused with *"a payment for this order is still being completed"* nor made to wait on a retrieve. Attempts carrying **no** recorded failure reconcile exactly as before, so the A6/C2 double-charge window is unchanged.

### 9.2 Expiry, cancellation, stock release (mandatory)

Stock is decremented at order creation (`order.service.ts:473-519`), so every unpaid XPay order holds inventory.

| Scenario | Stock action | Timing |
|---|---|---|
| Payment succeeds | Keep decremented | Immediate |
| Failed attempt, customer may retry | **No restock** | Order stays `PENDING` |
| Terminal failure (abandoned order sweep) | **Restock** | On the sweep |
| Order cancelled pre-payment (customer/admin) | **Restock** + expire any live PI | Immediate |
| Stranded intent resolved as abandoned | **Restock** | After grace (§8.3) |
| Full refund (Phase 2) | Restock per refund policy | Phase 2 |

**🚫 Never restock these (A2) — money has moved and we owe a refund, not stock:**

| Scenario | Why |
|---|---|
| `AMOUNT_MISMATCH` | The customer **was charged**. Restocking would oversell a unit we no longer have *and* we still owe the money back. Hold the order for manual review; a human decides refund-then-restock |
| `PAID_AFTER_CANCEL` | Paid after the sweep released stock. Stock stays released; a human decides whether to re-fulfil (re-reserve) or refund (A7) |
| **Stranded success** — a `succeeded` attempt whose `Payment` is still non-terminal | Money **did** move; only the fulfilment is missing, so the repair path fulfils it (`applySucceededIntent`). Cancelling and restocking a paid order is the one outcome this section forbids |
| Any state where `Payment.paymentStatus === 'PAID'` | Fulfilment or refund, never a silent stock release |

**⚠️ A recorded success is never a restock.** `XPayPaymentAttempt.piStatus = 'succeeded'` with a
non-terminal `Payment` means money moved and only our fulfilment is missing, so **every** path that meets it
fulfils it (`applySucceededIntent`, idempotent) instead of treating the attempt as "terminal and
unsuccessful": the `?refresh=1` retrieve, an ordinary status read (§5.2/§5.2b — where the un-repaired shape
would also report `canRetry: true` and invite a second payment for money already captured), and the
abandoned-order sweep. The same applies to an attempt that *cannot be checked*: if the
breaker is OPEN, a non-terminal attempt older than the grace window is **left alone** for the next cycle
rather than cancelled on an unverified assumption — the sweep's only unverifiable action would be the
restock, so it does nothing.

> **Rule of thumb:** restock only when we are certain **no money moved**. If the payment state is `PAID` — or we cannot prove it is not `PAID` — do not touch stock.

**Restock must be atomic and idempotent.** Reuse the existing `updateMany` increment pattern and guard it with a conditional transition so a duplicate notification or a racing sweep cannot restock twice:

```
// Conceptual transaction — one handler, one transition, one restock
updateMany(Payment, { where: { id, paymentStatus: 'PENDING' }, data: { paymentStatus: 'FAILED', ... } })
  → count === 1 → proceed (we won the race)
  → count === 0 → someone already applied this transition → skip restock entirely
update(Order, { status: 'CANCELLED', paymentStatus: 'FAILED', cancelReason: 'Payment not completed' })
for (item of order.items) → increment product/variant stockQuantity by item.quantity
```

> The conditional update is the **only** guard against double-restock when multiple workers process the same notification concurrently. It is required, not optional.

**Grace periods:** a terminal-failure verdict is only reached after `XPAY_RECONCILE_AFTER_MINUTES` (default 30) of no progress, plus the abandoned-order sweep at 6 h. Worst case an abandoned payment holds stock for ~6 h — an explicit business trade-off, configurable, and to be reviewed against stock depth before launch.

### 9.3 Retry payment on the same order (no duplicate orders)

A failed XPay attempt must **not** create a new order (that would double order history, promo usage and support load):

1. The customer sees the failure + **"Try payment again"** on the same checkout/order view.
2. Frontend calls `POST /payments/xpay/intent` again with the same `orderId` (and the method they now choose — they may switch card → JazzCash).
3. Backend validates the order is still retryable — accepts `PENDING`; **rejects** `PAID`, `CANCELLED`, `REFUNDED`.
4. A **new PaymentIntent** is created (the previous one is terminal or unusable), `xpayAttemptCount` increments, and a new `XPayPaymentAttempt` row is written.
5. `Payment.xpayPaymentIntentId`/`xpayPiStatus` now point at the latest attempt; earlier attempts remain as history.
6. **Stock:** because a failed attempt does *not* restock, a retry needs **no re-reservation** — the original hold is still in place. This is simpler and safer than the hosted-redirect flow in revision 1.0, and it is a direct benefit of the embedded model.

### 9.4 Guest checkout behaviour

| Aspect | Rule |
|---|---|
| Identity | Guests are identified by `guestEmail` + `orderNumber` (never by order id alone) |
| Intent creation | `optionalCsrfProtection` + honeypot (existing guest conventions) |
| Status polling | §5.2b (addressed by **order**) requires the same pair as intent creation — `guestEmail` **and** `orderNumber`; §5.2 (addressed by **PaymentIntent**) takes the email alone, because that PI id is a capability that never left the tab that created it (A5) |
| Emails | Order confirmation goes to `guestEmail` (existing behaviour) |
| Account creation during checkout | Unchanged (`createAccount`/`password` flow) — XPay works with or without it |
| Cross-device | Because there is **no redirect**, the "paid on desktop, opened on mobile" problem from revision 1.0 disappears: payment always happens in the tab that holds the checkout session |

---

## 10. Emails & Notifications

Reuse the existing Brevo/Nodemailer service (`src/services/email.service.ts`) and `EmailLog` tracking — no new provider.

| Trigger | Email | Recipient | Existing/New |
|---|---|---|---|
| Payment succeeded (verified webhook) | Order confirmation / receipt | Customer | ✅ Existing `sendOrderReceiptEmail` |
| Payment succeeded | New order for fulfilment | Admin | ✅ Existing `sendAdminOrderNotification` |
| Payment failed / declined (terminal) | "Payment failed — try again or choose another method" with order number + retry link | Customer | 🆕 `PAYMENT_FAILED` |
| Order abandoned (sweep) | "Your order is still waiting — complete payment" with retry link | Customer | 🆕 `PAYMENT_EXPIRED` |
| Amount mismatch | Alert for manual reconciliation (order id, amount sent vs received) | Admin | 🆕 internal alert |
| Refund processed (Phase 2) | Refund confirmation | Customer | ⏭️ Phase 2 |

**`EmailType` enum:** add `PAYMENT_FAILED` and `PAYMENT_EXPIRED` (Phase 2: `PAYMENT_REFUNDED`). We deliberately do **not** reuse `PAYMENT_REJECTED` — that value already carries the *"bank transfer rejected by admin"* meaning in spec 023's flows and admin filters.

All sends happen **after** the webhook 2xx (never inside the request path), and every send is logged to `EmailLog` as today.

---

## 11. Environment Configuration

### 11.1 New `.env.example` block

```bash
# ─── XPay Payment Gateway (PostEX / XStak) — Spec 041 ───────────────────────
# Master switch. Set to false to disable online payments instantly (kill switch).
XPAY_ENABLED=true

# Environment. MUST match the API base URL, SDK URL and publishable key below —
# mixing test and live artifacts is a documented cause of 'Invalid credentials'.
XPAY_MODE=test                                # test | live

# ── ALREADY PRESENT in ibd-backend/.env (names confirmed 2026-09-22) ─────────
# NOTE: these follow a STAGE_-prefixed convention because we are onboarding on the
# stage account. When live credentials arrive, either add XPAY_LIVE_* siblings or
# generalise the names — the config module must read whichever pair matches XPAY_MODE.
XPAY_STAGE_API_BASE_URL=https://xstak-pay-stg.xstak.com
XPAY_STAGE_API_KEY=xpay_sk_test_…              # x-api-key (server-only)
XPAY_STAGE_PUBLIC_KEY=xpay_pk_test_…           # publishable; served to the client via /payments/xpay/config
XPAY_API_SIGNATURE_SECRET=…64-hex…             # API HMAC key → x-signature (server-only)
XPAY_API_WEBHOOK_SECRET=…64-hex…               # webhook HMAC key (server-only, separate secret)

# ⚠️ ACTION REQUIRED — currently COMMENTED OUT in .env, but REQUIRED:
#    · `x-account-id` on every API request
#    · `accountId` when initialising XPay Element client-side
#    · the environment-pairing boot check
XPAY_ACCOUNT_ID=8b388311d2757009

# Optional/informational (also present, commented): XPAY_EMAIL

# SDK artefact. Support supplied the LIVE v5 URL for our stage account; the docs
# say the test artefact is v5/xpay-stage.js. Q2 is open — default to what support
# supplied and switch to the stage artefact if we see 'Invalid credentials'.
XPAY_SDK_URL=https://js.xstak.com/v5/xpay.js

# Behaviour
XPAY_CURRENCY=PKR
XPAY_TIMEOUT_MS=20000

# Reconciliation / sweeps
XPAY_RECONCILE_AFTER_MINUTES=30
XPAY_ORDER_ABANDON_HOURS=6
XPAY_RECONCILE_BATCH_SIZE=100

# Attempt / idempotency controls (A6, B1, B2, C3)
XPAY_MAX_ATTEMPTS_PER_ORDER=5             # per-order PI cap (carding defence, B1)
XPAY_INTENT_STALE_MINUTES=15              # a non-terminal PI older than this is stale → recreate (§5.1 C3)
XPAY_INTENT_LOCK_TTL_SECONDS=60           # in-flight lock for intent creation (B2)
XPAY_RETRIEVE_TIMEOUT_MS=10000             # bounded retrieve during pre-intent reconciliation
XPAY_WEBHOOK_MAX_BODY_BYTES=65536          # B6 — 64 KB route-scoped limit
XPAY_WEBHOOK_MAX_ATTEMPTS=8                # G2 — attempts before an unapplied event is treated as dead-lettered
# NOTE: no XPAY_INTENT_REUSE_WINDOW_SECONDS — PI reuse was dropped (§5.1, §3.5 D-C).
# If Q15 ever confirms reusable client secrets, re-add it with a TTL/cleanup policy.

# Daily money-reconciliation report (D5)
XPAY_RECONCILE_REPORT_ENABLED=true
XPAY_RECONCILE_REPORT_RECIPIENTS=          # comma-separated; falls back to ADMIN_EMAIL

# Circuit breaker (in-memory, per process)
XPAY_BREAKER_FAILURE_THRESHOLD=5
XPAY_BREAKER_COOLDOWN_MS=60000
XPAY_BREAKER_SUCCESS_THRESHOLD=2
```

### 11.1b Name mapping — spec shorthand → actual `.env` variables

Earlier sections of this spec use short placeholder names. **The real variables in `ibd-backend/.env` are:**

| Spec shorthand (earlier sections) | Actual `.env` name |
|---|---|
| `XPAY_API_BASE_URL` | `XPAY_STAGE_API_BASE_URL` (stage) — add a live sibling for production |
| `XPAY_API_KEY` / `XPAY_SECRET_KEY` | `XPAY_STAGE_API_KEY` |
| `XPAY_PUBLISHABLE_KEY` | `XPAY_STAGE_PUBLIC_KEY` |
| `XPAY_API_SIGNATURE_SECRET` | `XPAY_API_SIGNATURE_SECRET` (unchanged) |
| `XPAY_WEBHOOK_HMAC_SECRET` | `XPAY_API_WEBHOOK_SECRET` ← **different name, same purpose** |
| `XPAY_ACCOUNT_ID` | `XPAY_ACCOUNT_ID` (present but **commented out — must be enabled**) |

`src/config/xpay.ts` must therefore read the real names. Two rules:

1. **Never** hard-code the shorthand names anywhere in code — the mapping table above is the contract.
2. Because the credential names are `STAGE_`-prefixed, the config module should resolve credentials via a **mode-selector** (e.g. `XPAY_MODE === 'live' ? readLive... : readStage...`) so the live cutover is a config change, not a code change.

### 11.2 Live values (for the cutover)

```bash
XPAY_MODE=live
XPAY_API_BASE_URL=https://xstak-pay.xstak.com          # (live sibling of XPAY_STAGE_API_BASE_URL)
XPAY_SDK_URL=https://js.xstak.com/v5/xpay.js
XPAY_ACCOUNT_ID=<live account id>
XPAY_API_KEY=xpay_sk_live_…                            # (live sibling of XPAY_STAGE_API_KEY)
XPAY_API_SIGNATURE_SECRET=<live api signature secret>
XPAY_WEBHOOK_HMAC_SECRET=<live webhook hmac secret>    # (live sibling of XPAY_API_WEBHOOK_SECRET)
XPAY_PUBLISHABLE_KEY=xpay_pk_live_…                    # (live sibling of XPAY_STAGE_PUBLIC_KEY)
```

### 11.3 Missing/undocumented env vars to add at the same time

| Variable | Why |
|---|---|
| `CSRF_SECRET` | Required by the H2 fix; was absent from `.env.example` entirely |
| `JWT_REFRESH_SECRET` | Required at boot by `src/config/jwt.ts` but missing from `.env.example` |
| `JOBS_ENABLED` | Already supported by `src/jobs/index.ts` but undocumented — needed for rollback procedures |
| `METRICS_TOKEN` | Added with the §13 sink: the bearer token `GET /metrics` requires. Deliberately **not** a boot assertion — unset means the route is off (404), so a deployment that was never given one keeps working and simply publishes no metrics |

### 11.4 Frontend env (see frontend spec)

Only publishable values may be `NEXT_PUBLIC_*`. Preferred: the frontend reads them from `GET /payments/xpay/config` so there is **one** source of truth and environment switches require no frontend redeploy:

```bash
# Optional convenience for local development only — never put secrets here.
NEXT_PUBLIC_XPAY_PUBLISHABLE_KEY=
NEXT_PUBLIC_XPAY_ACCOUNT_ID=
```

### 11.5 Boot-time assertions (`src/config/xpay.ts`)

```
XPAY_ENABLED=true AND XPAY_API_KEY missing                     → throw
XPAY_ENABLED=true AND XPAY_API_SIGNATURE_SECRET missing         → throw
XPAY_ENABLED=true AND XPAY_WEBHOOK_HMAC_SECRET missing          → throw
XPAY_ENABLED=true AND XPAY_ACCOUNT_ID missing                   → throw
XPAY_ENABLED=true AND XPAY_MODE=NODE_ENV mismatch (prod+test)   → throw
XPAY_ENABLED=true AND SDK URL host not in the expected set      → throw
XPAY_ENABLED=false                                              → skip all checks; endpoints return 503 PAYMENT_GATEWAY_DISABLED
```

The detected `mode` is logged once at boot; the keys never are.

---

## 12. Error Handling & Error Catalogue

### 12.1 API error codes (added to the existing error envelope)

```jsonc
{ "success": false, "message": "...", "error": { "code": "PAYMENT_GATEWAY_UNAVAILABLE", "details": { "retryAfter": 45 } } }
```

**Gateway availability codes:**

| Code | HTTP | When | Frontend treatment |
|---|---|---|---|
| `PAYMENT_GATEWAY_DISABLED` | 503 | `XPAY_ENABLED=false` | Hide/disable the online option |
| `PAYMENT_GATEWAY_UNAVAILABLE` | 503 | Breaker OPEN, or XPay timeout/network failure | "Temporarily unavailable — use COD or bank transfer" |
| `PAYMENT_GATEWAY_ERROR` | 502 | Unexpected XPay 4xx/5xx on intent create | Generic retry message + support reference |
| `PAYMENT_GATEWAY_MISCONFIGURED` | 503 | Local config broken (e.g. webhook secret missing) | Ops alert; customer sees a generic failure |

**Granular provider-error codes (G1, adopted from the reviewed plan §21).** These replace the single catch-all for anything XPay rejects, so an alert names its own fix:

| Code | Class | HTTP | Emitted on | Runbook |
|---|---|---|---|---|
| `INVALID_AUTHENTICATION` | Provider/API | 502 | `401`/`403` from XPay with a credentials signal | Verify `XPAY_STAGE_API_KEY` + `XPAY_ACCOUNT_ID` in XAP |
| `INVALID_SIGNATURE` | Provider/API | 502 | `401`/`403` with a signature signal | §2.2 serialize-once-sign-once; check JSON flags (Q3) |
| `INVALID_REQUEST` | Provider/API | 502 | `400` validation from XPay | Payload shape bug — our defect |
| `PROVIDER_METHOD_NOT_ENABLED` | Provider/API | 502 | `400` method not enabled/recognised by XPay | Enable the gateway/method in XAP. **Not** the same code as `INVALID_PAYMENT_METHOD` above (that one means *the order* isn't an XPay order) |
| `INVALID_PAYMENT_INTENT` | Provider/API | 404 | `404` on retrieve | Stale PI; allow a fresh attempt |
| `PROVIDER_RESPONSE_MALFORMED` | Infrastructure | 502 | Non-JSON / truncated / unexpected envelope | Investigate; treat as **indeterminate** for a create call |
| `PROVIDER_TIMEOUT` | Infrastructure | 504 | XPay did not answer within `XPAY_TIMEOUT_MS` | Counts toward the breaker; **indeterminate** (§12.4) |
| `NETWORK_ERROR` | Infrastructure | 502 | Socket/DNS/TLS failure | Counts toward the breaker; **indeterminate** |
| `INTERNAL_PAYMENT_ERROR` | Infrastructure | 500 | A bug in our own payment code path | Dev investigation; alert |
| `AMOUNT_REJECTED_BY_PROVIDER` | Provider/API | 502 | XPay rejects the amount | Rounding/unit bug — check §2.3 policy |

**Order & flow codes:**

| Code | HTTP | When | Frontend treatment |
|---|---|---|---|
| `PAYMENT_ENVIRONMENT_MISMATCH` | 502 | Key/SDK/base-URL environments disagree | Ops alert (blocked at boot in prod, so this is a runtime safety net) |
| `ORDER_NOT_FOUND` | 404 | Unknown order id | "Order not found" |
| `ORDER_NOT_PAYABLE` | 409 | Order `CANCELLED`/`REFUNDED` | "This order can no longer be paid online" |
| `ALREADY_PAID` | 409 | Payment already `PAID` | Redirect to the success/orders page |
| `INVALID_PAYMENT_METHOD` | 400 | Order is COD/Bank Transfer | Developer error — never expected in the UI |
| `UNSUPPORTED_PAYMENT_METHOD` | 400 | Method has no API-value mapping or is not enabled for our account | "That payment method isn't available. Please choose another." |
| `ATTEMPT_LIMIT_REACHED` | 429 | Per-order attempt cap hit (B1 — carding defence) | "Too many payment attempts for this order. Please choose Cash on Delivery or Bank Transfer." + `retryAfter` countdown |
| `INTENT_IN_PROGRESS` | 409 | Another intent request for this order is in flight (B2) | Treat as "still preparing" — keep waiting, do not error |
| `INDETERMINATE_OUTCOME` | 409 | An earlier attempt's outcome is unknown, so no new PI may be created (A6 step 3) | "We're still confirming your last attempt. Please wait a moment and check again." |
| `AMOUNT_MISMATCH` | 409 | Amount verification failed at fulfilment | "We couldn't verify the amount. Support notified." |

### 12.2 Outbound XPay error mapping

| XPay response | Our behaviour |
|---|---|
| `400` validation (`INVALID_REQUEST`) | **No retry.** Log the payload **shape** (not secrets), raise `PAYMENT_GATEWAY_ERROR`, alert — this is our bug |
| `400` bad amount (`INVALID_AMOUNT`) | No retry. `AMOUNT_REJECTED_BY_PROVIDER` + alert — a correction problem (rounding/unit bug), never transient |
| `401`/`403` **bad key** (`INVALID_AUTHENTICATION`) | No retry. `INVALID_AUTHENTICATION` + **immediate ops alert**; runbook = rotate/verify `XPAY_STAGE_API_KEY` and `XPAY_ACCOUNT_ID` |
| `401`/`403` **signature mismatch** (`INVALID_SIGNATURE`) | No retry. `INVALID_SIGNATURE` + **immediate ops alert**; runbook = §2.2 serialization checklist (serialize-once-sign-once, flags) |
| `400` unsupported method (`PROVIDER_METHOD_NOT_ENABLED`) | No retry. Surface `UNSUPPORTED_PAYMENT_METHOD`; the dashboard gateway config likely isn't enabled |
| `404` unknown PI (`INVALID_PAYMENT_INTENT`) | Treat as stale; allow a fresh attempt |
| `5xx` | Retry per §8.1 → count toward the breaker → `PAYMENT_GATEWAY_UNAVAILABLE` |
| Network error / timeout | **Indeterminate** (§12.4) — do **not** blindly retry the create call; reconcile first |
| Body `{ success: false }` | Inspect `responseStatus`/`message`; map to the granular code above, never expose raw text to customers |
| Malformed / truncated / non-JSON body | `PROVIDER_RESPONSE_MALFORMED` + alert; treat as indeterminate for a create call (the PI may exist) |

> ### G1 — Why the granularity matters (adopted from the reviewed plan §21)
>
> A single `PAYMENT_GATEWAY_MISCONFIGURED` for "401, 403, bad key **or** bad signature" hides three completely different runbooks:
>
> | Code | What is actually broken | Who fixes it, how fast |
> |---|---|---|
> | `INVALID_AUTHENTICATION` | Credentials are wrong/rotated | Ops: check `XPAY_STAGE_API_KEY` + `XPAY_ACCOUNT_ID` in XAP; minutes |
> | `INVALID_SIGNATURE` | **Our** serialization/canonicalization is wrong | Dev: §2.2 serialize-once-sign-once + JSON flag question (Q3); potentially hours |
> | `INVALID_REQUEST` / `PROVIDER_METHOD_NOT_ENABLED` | Our payload or the dashboard gateway config | Dev/ops split; minutes |
>
> Under the coarse code, a 3 a.m. alert tells the on-call person "payments are broken" with no direction. Under the granular codes, the alert names the fix. It also keeps the error taxonomy aligned with the reviewed plan's three classes (infrastructure / provider-API / payment-outcome).

### 12.3 Error-handling invariants

1. **Never** mark an order paid without a verified signature **and** a matching amount.
2. **Never** 5xx a webhook we can never apply (unknown PI/order, unknown type): **accept-and-store**, log at `warn`, return 200 — otherwise we invite endless retries for a request that will never succeed. Genuine infrastructure failures may 5xx (retry is desirable).
3. **Never** let an XPay exception escape as an unhandled crash: every gateway call is wrapped, and breaker errors map to `503`.
4. **Never** log secrets, `clientSecret`, `encryptionKey`, signatures or card data (§7.7).
5. Customer-facing messages come from our curated map (§6.7), never from gateway text — and the *reason* behind them is our own code too (§6.15). Neither the provider's `pi_status` nor its prose is returned by an endpoint or stored on a row an endpoint serves.
6. **Never** treat the frontend's `confirmPayment()` result as authoritative — the docs are explicit that the SDK result is for UI only. Only webhook/retrieve reconciliation changes payment state.

### 12.4 D1 — Definitive vs indeterminate failure taxonomy 🔴

Every failure in this integration must be classified as one of two things, because the correct response is completely different — and conflating them is how customers get charged twice or lose a paid order.

| Class | Meaning | Examples | Required handling |
|---|---|---|---|
| **DEFINITIVE — no money moved** | We know the payment did not happen | Intent creation rejected (4xx validation, unsupported method, cap reached); SDK validation error (`error === true`, form/validation code); webhook `status` that is a hard decline; PI returned to `requires_payment_method`; a **transaction verdict of `FAILED`** beside a retryable (or absent) PI status — the live JazzCash case (§6.15) | Safe to show a **failure** message and offer **Try payment again** |
| **INDETERMINATE — outcome unknown** | The request may or may not have reached XPay, or XPay's answer never arrived | Network error / timeout / `ECONNRESET` on create or retrieve; frontend throw from `confirmPayment` (incl. our own client-side timeout); a 5xx from XPay; a broken connection mid-confirm | **Never** show failure. **Never** auto-retry a charge. **Never** create a second PI. Reconcile first (retrieve by PI id, or by order for A5), then show `confirming` → `pending`/`paid`/`failed` from the reconciled state |

**Where the taxonomy is enforced:**

1. **`xpay.client.ts`** maps transport outcomes to `IndeterminatePaymentError` vs a definitive `ApiError`, so callers cannot accidentally lump them together.
2. **`createXPayIntent` (§5.1 step 3)** refuses to create a new PI while an existing attempt's outcome is unknown — returning `503 PAYMENT_GATEWAY_UNAVAILABLE` rather than risking a duplicate.
3. **The frontend (A4)** routes indeterminate results to the **`confirming`** state, never to `failed` (frontend §8.1).
4. **The reconcile job (§8.3)** is the safety net that eventually resolves anything left indeterminate.
5. **Metric:** `xpay.indeterminate` — a spike means XPay or our network path is flaky, and is an early warning before customers notice.
6. **The transaction verdict (§6.15)** — on bank/wallet rails the PI status and the money verdict disagree by design, so `deriveIntentVerdict` reads **both**: a transaction `FAILED` beside a retryable (or absent) PI status is **definitive**; a `succeeded` PI is never overridden by a transaction string (A1); and a PI status we do not recognise stays **indeterminate** even when a failure rides beside it, because a status we cannot read might be new vocabulary whose semantics contradict the failure.

### 12.5 D2 — Support reference on every error (traceability)

Every error response carries the existing `requestId` so a support conversation can be traced to a log line:

```jsonc
{
  "success": false,
  "message": "We couldn't verify the payment amount, so the order wasn't confirmed. Our team has been notified.",
  "error": {
    "code": "AMOUNT_MISMATCH",
    "reference": "req_9f2c1a…",     // ← the existing requestId, safe to show to staff
    "details": { "orderId": "clx…", "paymentIntentId": "xpay_pi_…" }
  }
}
```

- `reference` is the **requestId only** — never a stack, an XPay id that could be misused, or internal ids the customer does not own.
- The frontend shows it in the failure view as *"Reference: req_…"* (frontend §8.3), which turns "it didn't work" tickets into one-line diagnoses.
- The admin alert emails include the same reference, so ops and the customer are looking at the same identifier.

### 12.6 D4 — Honour `Retry-After` / `retryAfter` (rate limits)

The rate limiters already return `details.retryAfter` and a `Retry-After` header (existing convention, `rateLimiter.ts`). For XPay endpoints this must reach the UI:

- `429` responses keep the standard envelope, and the frontend renders a **countdown** ("Please wait 42 s and try again") instead of a generic error.
- This applies to `xpayIntentLimiter`, `xpayStatusLimiter`, and `ATTEMPT_LIMIT_REACHED` (B1) — the latter additionally offers the COD/Bank-Transfer alternative rather than a bare retry.
- Server-side, `retryAfter` is derived from the actual window remaining, not a constant, so the countdown is truthful.

### 12.7 D5 — Daily money-reconciliation report (ops safety net)

A scheduled job (extend the existing daily `cleanupJob` slot, or add a dedicated one) emails a digest that answers *"is any money unaccounted for?"* — the catch-all for anything the guards above miss:

| Section | Query |
|---|---|
| **Non-terminal PIs older than 1 h** | attempts still `requires_payment_method`/`requires_action` past the reconcile window — indicates a stuck reconcile or a hung gateway |
| **`AMOUNT_MISMATCH` records** | the customer was charged, we refuse to fulfil → refund owed (A2) |
| **`PAID_AFTER_CANCEL` records** | money received for a cancelled/restocked order → refund or re-fulfil decision (A7) |
| **`ORDER_TOTAL_CHANGED` records** | paid amount differs from the current order total → review before shipping (C4) |
| **Out-of-order webhook anomalies** | `xpay.webhook.out_of_order` count — a spike means XPay's ordering changed (A1) |
| **`succeeded` events with no matching attempt** | correlation failures — nothing was applied; investigate |
| **Indeterminate outcomes** | `xpay.indeterminate` count for the day |
| **Dead-lettered webhook events (G2)** | `ProcessedWebhookEvent` rows with `processedAt = null` **and** `attempts >= XPAY_WEBHOOK_MAX_ATTEMPTS`, listed with `eventKey`, `eventType`, `orderId` and `lastError` — an event XPay delivered that we never managed to apply. This is the single most important row here: it is the only place a silently-lost fulfilment becomes visible |
| **Accepted-but-unapplied events** | same query without the attempts filter — shows what the reconciler is still working through |

Empty sections are reported as "0 — clean", so a silent report is meaningful and absence of the report itself is a signal.

---

## 13. Monitoring, Metrics & Alerts

| Metric | Source | Alert threshold |
|---|---|---|
| `xpay.intent.create.success` / `.failure` | Counter | Failure rate > 5% over 15 min |
| `xpay.intent.create.duration` | Histogram | p95 > 5 s |
| `xpay.webhook.received` / `.invalid_signature` | Counter | **Any** invalid signature → immediate alert (attack or misconfig). The alert itself classifies the two causes — a real event that could not be verified vs. an unsigned probe — from the request fingerprint (§5.3) |
| `xpay.webhook.duplicate` | Counter | Spike → investigate duplicate delivery |
| `xpay.webhook.environment_mismatch` | Counter | **Any** → immediate alert |
| `xpay.webhook.failed` (5xx) | Counter | > 0 → alert |
| `xpay.payment.paid` / `.failed` / `.abandoned` | Counter | Paid-success rate < 60% → investigate |
| `xpay.amount_mismatch` | Counter | **Any** occurrence → immediate alert |
| `xpay.breaker.state` | Gauge (0/1/2) | OPEN → immediate alert |
| `xpay.reconcile.applied` / `.errors` | Counter | Any errors → alert |
| `xpay.pending.older_than_2h` | Gauge | > 0 → investigation (stuck payments) |
| `xpay.sdk.load_failure` (frontend-reported) | Counter | Elevated → CDN/blocking problem (§8.5) |
| `xpay.webhook.out_of_order` (**A1**) | Counter | **Any** → immediate alert: a non-succeeded event arrived for a PAID payment (XPay ordering changed, or an attack) |
| `xpay.paid_after_cancel` (**A7**) | Counter | **Any** → immediate alert; refund/re-fulfil decision needed |
| `xpay.order_total_changed` (**C4**) | Counter | **Any** → alert; review before shipping |
| `xpay.indeterminate` (**D1**) | Counter | Spike → XPay or network path flaky; early warning. For the **transaction verdict** (§6.15) it also counts an observation whose PI status we do not recognise — including a failure declared by `transaction_details` with no PI status at all. The verdict is still applied (it is the provider's own call on the money); what ops sees is the vocabulary gap |
| `xpay.attempt_cap_hit` (**B1**) | Counter | Spike → possible carding; consider enabling the Turnstile challenge |
| `xpay.intent.lock_contention` (**B2**) | Counter | Spike → double-clicking clients or a broken retry loop |
| `xpay.reconcile_report.sent` (**D5**) | Counter | **Absence** of a daily report is itself the alarm |
| `xpay.webhook.dead_letter` (**G2**) | Gauge | **Any** value > 0 → alert: an event was accepted but never applied after `XPAY_WEBHOOK_MAX_ATTEMPTS` replays. This is our DLQ alarm (§6.5) and the row must also appear in the daily report (D5) |
| `xpay.webhook.apply_attempts` (**G2**) | Histogram | p95 > 2 attempts → persistence/contention problem worth investigating early |
| `xpay.webhook.unknown_order_ref` (**G5**) | Counter | Any → an event for an order we cannot match (a real integration bug, or a foreign/other-merchant event) |

Log levels: `info` for normal lifecycle (intent created, paid, failed, abandoned), `warn` for breaker transitions, unactionable/unknown notifications and unknown PIs, `error` for signature failures, misconfiguration, environment mismatch and amount mismatches. Every log line carries the existing `requestId` plus `orderId`/`paymentIntentId`/`eventKey`.

### 13.1 Implementation status (2026-09-25 — **implemented**)

The deviation recorded here earlier the same day (**no metrics library**, so §13 could only be met with
`metric:` log fields; tracked as **G-4**) is now closed.

**What exists:** `src/utils/metrics.ts` owns a per-process `Registry` plus `collectDefaultMetrics`
(prefix `ibd_`), and `GET /metrics` (`src/routes/metrics.routes.ts`) serves it in the Prometheus text
format. **Grafana Cloud** is the intended production scraper, and since 2026-09-26 the endpoint is scraped
**locally** by the Prometheus + Grafana stack in `ibd-backend/monitoring/` — 25 rules, a 14-panel
dashboard, verified `up{job="ibd-backend"} = 1`; `METRICS_TOKEN` is still unset in staging/prod, so the
route is off there (by design). The thresholds in the table above are live rules in that stack, but they
stay *authored*, not *validated*, until the first real traffic arrives. Delivery is no longer missing:
since 2026-09-26 an **Alertmanager** container (v0.34.1, `:9093`) receives the alerts, routes `critical`
immediately and `warning` on a 12 h cadence with quiet hours 23:00–07:00 Asia/Karachi, and supports
silences; a daily **digest** (`src/jobs/ops-digest.job.ts`, 03:05) emails the *state* of monitoring.
Alertmanager's mail goes out over Brevo SMTP and still needs that account's SMTP login/key pasted (the
API key the app uses is a different secret) — so what remains is one credential, not a missing design.

Two properties of that route are deliberate:

* **404, never 403**, for a missing or wrong bearer token — an unauthenticated caller must not even
  learn the route exists (the same reasoning as the rest of the API's enumeration hygiene), and with
  `METRICS_TOKEN` unset the route is indistinguishable from a missing one (**fail closed**: no token
  means no metrics, never an open endpoint).
* **Bearer token, not IP allow-listing** — the token is compared in constant time, and it is the only
  credential the scraper carries.

**`@prometheus-io/client`, not `prom-client` and not Sentry.** `prom-client` is now deprecated *in
favour of* this package (same maintainers, same API), so the self-hosted `/metrics` + PromQL route won
on its own merits — and, unlike Sentry Application Metrics, it expresses the D5 row *"the absence of
the report is the alarm"* natively (`absent()` / a no-data alert), which was the open question that
kept the decision pending.

**Two kinds of instrument, on purpose:**

| Kind | Series | Why this kind |
|---|---|---|
| **Pushed** when the event happens | the counters, `xpay_intent_create_duration_seconds`, `xpay_webhook_apply_attempts` | the event happened; a scrape an hour later must still see it |
| **Derived on scrape** (`collect()`) | `xpay_pending_older_than_2h`, `xpay_webhook_dead_letter_backlog`, `xpay_breaker_state` | these describe a **standing condition**, which a push cannot express — they are true precisely when nothing has happened for a while (an OPEN breaker that stays open is silent if transitions are all you log) |

Each derived gauge swallows its own database error and logs a warning, so one failing query can never
turn a whole scrape into a 500.

**Wired at event sites** — each counter is incremented beside the `metric:` log field it mirrors, so
the log stays the forensic record and the series is the alertable one:

| §13 tag | Series | Wired at |
|---|---|---|
| `xpay.intent.create.success` / `.failure` | `xpay_intent_create_total{result}` | `xpay.service.ts` → `createIntentForOrder`, on the gateway **attempt** only, so B1/B2 refusals do not inflate it |
| `xpay.intent.create.duration` | `xpay_intent_create_duration_seconds` | the same two exits (success **and** failure), so the p95 covers slow failures too |
| `xpay.attempt_cap_hit` (**B1**) | `xpay_attempt_cap_hit_total` | the cap guard in `createIntentForOrder` |
| `xpay.webhook.invalid_signature` | `xpay_webhook_invalid_signature_total` | `xpay.controller.ts` — missing raw body, and HMAC verification failure. The log line and the alert both carry `describeUnverifiedWebhookRequest`'s fingerprint (sender, size, header names, envelope) plus `verificationOutcome` (`missing-signature-header` \| `signature-mismatch`) — never a header value |
| `xpay.webhook.environment_mismatch` | `xpay_webhook_environment_mismatch_total` | the mode guard in `xpay.controller.ts` |
| `xpay.webhook.out_of_order` (**A1**) | `xpay_webhook_out_of_order_total` | `markIntentFailed`'s terminal guard |
| `xpay.webhook.dead_letter` (**G2**) | `xpay_webhook_dead_letter_total` | `xpay-reconciliation.job.ts` dead-letter branch |
| `xpay.reconcile.applied` | `xpay_reconcile_applied_total` | the replay sweep, once per applied row |
| `xpay.reconcile_report.sent` (**D5**) | `xpay_reconcile_report_sent_total` | `xpay-reconcile-report.job.ts`, **every** sent report (findings or not — a quiet report is the healthy case) |
| `xpay.payment.failed` | `xpay_payment_failed_total` | `notifyPaymentFailed` |
| `xpay.payment.abandoned` | `xpay_payment_abandoned_total` | `notifyOrderAbandoned` |
| `xpay.amount_mismatch` (**A2**) | `xpay_amount_mismatch_total` | `notifyAmountMismatch` |
| `xpay.pending.older_than_2h`, `xpay.webhook.dead_letter` backlog, `xpay.breaker.state` | the three derived gauges | `utils/metrics.ts` `collect()`, on every scrape |

**The three formerly log-blind thresholds are answerable now:**

| Item | How it is answered |
|---|---|
| `xpay.intent.create.duration` (p95 > 5 s) | `histogram_quantile(0.95, rate(xpay_intent_create_duration_seconds_bucket[5m]))` — the histogram exists and is fed on **both** exits |
| `xpay.breaker.state` (OPEN → alert) | `xpay_breaker_state` is derived on scrape (`0` CLOSED / `1` HALF_OPEN / `2` OPEN), so a breaker that *stays* OPEN keeps reading `2` — e.g. `max_over_time(xpay_breaker_state[5m]) == 2` |
| `xpay.pending.older_than_2h` (> 0 → investigate) | also derived on scrape, so there is no "nobody ran the query" hole and no job to host it |

**Wired in the follow-up pass (2026-09-26) — nothing in this table reads a flat `0` any more.** The rows
that had been registered-but-not-incremented are now pushed at their event sites:

| §13 tag | Series | Wired at |
|---|---|---|
| `xpay.webhook.received` / `.duplicate` / `.failed` | `xpay_webhook_received_total`, `…_duplicate_total`, `…_failed_total` | `ingestXPayWebhookEvent` — entered ingestion (signature and mode already verified), the ledger unique-violation branch, and the apply-failure catch |
| `xpay.webhook.unknown_order_ref` (**G5**) | `xpay_webhook_unknown_order_ref_total` | `correlateXPayEvent` — a reference was supplied and no order matched it. An event carrying *neither* identifier is deliberately not counted: it is a different, equally harmless case |
| `xpay.webhook.apply_attempts` (**G2**) | `xpay_webhook_apply_attempts` | observed both on a first-shot apply (`1`) **and** on every successful replay with the row's real `attempts` count — without the second site a p95 > 2 could never fire |
| `xpay.payment.paid` | `xpay_payment_paid_total` | `applySucceededIntent`, on the applied PAID transition only: a duplicate delivery, a lost race, an A1 non-success and an A7 arrival all return before it |
| `xpay.paid_after_cancel` (**A7**) / `xpay.order_total_changed` (**C4**) | `xpay_paid_after_cancel_total`, `xpay_order_total_changed_total` | the A7 branch, and the C4 branch **after** the flag was persisted — so the counter and the D5 digest's `ORDER_TOTAL_CHANGED` section count the same rows |
| `xpay.indeterminate` (**D1**) | `xpay_indeterminate_total` | both `mapping.unrecognised` branches (retrieve + webhook). An unrecognised provider status *is* the indeterminate outcome the backend can observe — nothing is guessed, and the retrieve path reports still-pending so no second intent is created (A6/C2) |
| `xpay.intent.lock_contention` (**B2**) | `xpay_intent_lock_contention_total` | `acquireIntentLock`'s lost-race branch |
| `xpay.reconcile.errors` | `xpay_reconcile_errors_total` | every caught failure of a **sweep iteration**: the stranded-attempt catch, the replay per-row catch, the pre-sweep retrieve failure, the abandon per-order catch (including a failed stranded-success repair), and the report job's own catch. Deliberately **not** incremented from §5.2's read-path repair: this counter measures sweep iterations, and a read-path failure is retried by the customer's next poll *and* by the sweep, which counts it there if it persists — the symptom (a paid order left unfulfilled) is visible either way through the derived `xpay.pending.older_than_2h` gauge above |

**Three rows must be read as rates, not counts** — the rule author needs this or the alert will
mislead:

| Series | Why a rate |
|---|---|
| `xpay_indeterminate_total` | the sweeps re-observe the same unresolved attempt every cycle, so one stuck payment increments it repeatedly |
| `xpay_reconcile_errors_total` | a transient failure is retried next cycle **by design** (that is what makes the sweep idempotent), so a single increment is not an incident — a sustained rate is |
| `xpay_webhook_apply_attempts` | it observes *attempts*, so a burst of replays after a provider outage legitimately raises the p95 |

`xpay.sdk.load_failure` stays frontend-reported (§13). `tests/unit/metrics.test.ts` asserts the endpoint
contract, the exact family names and their declared types — but note that **no test yet asserts the
counter *values***: the wiring is exercised by the event-path suites (webhook, fulfilment, sweeps,
report), and the first real validation is a staging scrape before any rule is trusted.

**The consumer side is now wired up locally (2026-09-26); Sentry is still not wired up at all.** The
producer half of §13 was already complete — the endpoint, the 22 series and the token gate — and
`ibd-backend/monitoring/` now supplies the other half as code: a Prometheus v3.6.0 + Grafana 12.3.0
compose stack, a scrape job that carries the bearer token from a gitignored file, **all 25 of the rules
below** (`alert-rules.yml`) and a 14-panel dashboard, both provisioned. The path was verified end to end
on a dev box rather than assumed: the token gate answers **404/404/200** (absent / wrong / right), the
target reads **`up{job="ibd-backend"} = 1`**, all **29** `xpay_*` series names are present in Prometheus,
the three derived gauges carry real values, and Grafana's datasource proxy returns live samples. Two
limits are recorded rather than glossed: the thresholds below remain **authored, not validated** (no real
traffic has produced them yet — the first staging scrape is what tunes them). The notification channel
now exists (Alertmanager, severity routing, quiet hours and a daily digest, below), with its **Brevo SMTP
credentials still to be pasted**, so the delivery half is one step from proven rather than absent.
`monitoring/README.md` documents the stack, the runtime prerequisites and the WSL2/`file_sd` gotchas that
had to be solved to make the scrape work.
Separately, **Sentry error tracking is not configured at all** — neither project has a `@sentry/*`
dependency or a `Sentry.init` call, and the `SENTRY_DSN=` placeholder in `.env.example` has no reader.
Sentry Application Metrics was considered for this section and rejected (above; it also cannot express D5's
*"the absence of the report is the alarm"*), so error tracking stays a separate, still-deferred item and
the structured log lines these counters mirror remain the only error record.

**Every §13 row is now backed by a real series, and those series exist in a running Prometheus**, so the
rules below are live objects rather than a document — subject to the three rate caveats and two open items:
Alertmanager now carries the delivery path (routing and the SMTP handoff to Brevo are verified; the
account's SMTP login/key are the remaining paste), and no production or staging scrape has been taken,
so every threshold should be checked against the first real traffic before it is trusted. **G-4**'s wiring is closed
by this pass; what remains is verification (Phase 7/8), not implementation.

**Caveats to know before writing the rules**

* **The registry is per process**, like the circuit breaker. Under pm2 cluster mode every instance
  exposes its own series — correct for `rate()`, `increase()` and `histogram_quantile()`, but an
  *absolute* cluster-wide number needs aggregation (`sum by (…)`) in Grafana. A bare
  `xpay_webhook_dead_letter_backlog` is one instance's backlog, not the cluster's.
* **`rate()` needs two scrapes**, so the first minutes after a deploy always look quiet.
* Series carry the `_total` suffix on counters (Prometheus convention); the §13 table's tag names stay
  the authoritative vocabulary, and the log fields still carry them unchanged.
* `xpay.sdk.load_failure` stays **out** of this module: §13 marks it frontend-reported, so the frontend
  owns it. A backend series for it would always read `0` — the exact lie the warning above describes.

`xpay.webhook.dead_letter` and `xpay.amount_mismatch` stay the two "any value → wake someone"
signals: both are emailed today (`ops-alert.service.ts`) **and** exposed here as a series/gauge, so the
email is the wake-up and the graph is the evidence. The concrete alert rules belong in
`DOCUMENTATION.md`.

---

## 14. Testing Strategy

### 14.1 Unit tests (Jest — `tests/unit/`)

| Target | Cases |
|---|---|
| `signXPayPayload` | Known-vector HMAC: same serialized body + secret ⇒ identical hex · different bytes ⇒ different signature · matches the documented `JSON.stringify` recipe |
| `verifyXPayWebhookSignature` | Raw-body match · **re-serialized fallback match** (the documented scheme) · tampered body fails · wrong secret fails · empty/missing header fails · length-mismatch does **not** throw |
| `toXPayAmount` | Whole rupees → no adjustment · `x.00` → no adjustment · `x.01` → ceil + `0.99` · `x.50` → ceil + `0.50` · large values · Prisma `Decimal` input · no float drift |
| `CircuitBreaker` | Trips after N consecutive failures · fails fast while OPEN · HALF_OPEN probe success → CLOSED · probe failure → OPEN again · 4xx not counted as failure |
| API↔SDK method mapping | `card`→`card` · `jazzcash`→`bank` (wallet on a bank-type intent, §2.7) · a not-established method (`apiValue: null`) → **refused with `PAYMENT_GATEWAY_MISCONFIGURED`**, never sent (§6.14) · the endpoint's enum is exactly `card` \| `bank` \| `token` |
| `applySucceededIntent` | Amount match → PAID · mismatch → FAILED + alert · already PAID → no-op · unknown PI → accept + no state change · `mode` mismatch → refuse |
| Ledger `eventKey` | Provider id used when present · deterministic hash when absent · **a status transition produces a different key** than the earlier `requires_action` notification |
| Status mapping (§9.1) | Every documented `pi_status` and webhook outcome maps to the specified enums |
| Sweep failure containment (§8.3, 2026-09-29) | A sweep whose opening read rejects (`P1008` / `SocketTimeout`) **resolves** instead of rejecting into the process handler · the abort is logged with the error and counted in `xpay.reconcile.errors` · exactly **one** attempt per failed cycle (no retry into the outage) — `tests/unit/xpay-sweep-containment.test.ts` |

### 14.2 Integration tests (`tests/integration/`, supertest)

| Test | Assertion |
|---|---|
| `POST /payments/xpay/intent` (authenticated) | 200 + `clientSecret`/`encryptionKey`; `Payment` + `XPayPaymentAttempt` rows written; XPay client mocked |
| `POST /payments/xpay/intent` (guest, wrong email) | 403; no attempt created |
| `POST /payments/xpay/intent` (guest, correct email + orderNumber) | 200 |
| `POST /payments/xpay/intent` (already paid) | 409 `ALREADY_PAID` |
| `POST /payments/xpay/intent` (fractional total) | Succeeds with the **ceiling** amount; `xpayRoundingAdjustment` persisted; the mocked XPay body carries a whole-rupee integer |
| Signature construction | The serialized body sent **equals** the body that was signed (asserted on the mocked request) |
| `POST /webhooks/xpay` valid signed `succeeded` | 200; `Payment PAID`; `Order CONFIRMED`; confirmation email queued |
| Same notification delivered twice | Second → 200, no second email, no state change (idempotency) |
| `requires_action` then `succeeded` | **Both** processed — the later success is not swallowed by the earlier event's dedupe |
| Webhook with invalid signature | 400; no state change; security log |
| Webhook with `mode: test` while configured `live` | 400 `ENVIRONMENT_MISMATCH`; no state change; alert |
| Webhook with **amount mismatch** | Order NOT paid; `Payment FAILED/AMOUNT_MISMATCH`; admin alert |
| Webhook with unknown PI | 200 (accept-and-store) + warn log, no crash |
| `XPAY_WEBHOOK_HMAC_SECRET` unset | 503 `GATEWAY_MISCONFIGURED` |
| Breaker OPEN | `POST /payments/xpay/intent` → 503 with `retryAfter`; `GET .../status` still 200 (DB-only) |
| `GET .../status?refresh=1` | Applies a `succeeded` retrieve response and fulfils the order |
| `GET .../status` (no `refresh`) with a stranded success (`piStatus = succeeded`, `Payment PENDING`) | Repairs it **without contacting XPay**: order becomes `PAID`/`CONFIRMED`, `canRetry` flips to `false`, no stock is released, and a second poll changes nothing |
| Order creation with `XPAY_ONLINE` | `Payment` row created; no receipt token required; stock decremented once |
| COD + Bank Transfer regression | Unchanged behaviour (full existing suite green) |

**New guards (added 2026-09-22 — each has a dedicated test):**

| Test | Assertion |
|---|---|
| **A1** late `failed` after `succeeded` | Payment stays **PAID**, order stays `CONFIRMED`, payload recorded on the attempt, `xpay.webhook.out_of_order` incremented, 200 returned |
| **A1** `CONFIRMED` is one-way | No automated path moves a `CONFIRMED` order to `PAYMENT_REJECTED`/`CANCELLED` |
| **A2** amount mismatch | `Payment FAILED` + `AMOUNT_MISMATCH` + review flag; **stock unchanged** (no restock); alert fired |
| **A7** success after cancel/restock | Not fulfilled; `Payment` kept `PAID`; `PAID_AFTER_CANCEL` flag; stock unchanged; alert |
| **A3** sanitized logging | A simulated axios error carrying `x-api-key`/`x-signature` logs **neither value** (regression guard) |
| **A5** order-scoped status | Returns the latest attempt with `hasLiveAttempt`/`canRetry`/`attemptsRemaining`; ownership enforced for JWT **and** guest (email + order number) |
| **A6** pre-intent reconciliation | Existing non-terminal attempt that is actually `succeeded` → fulfils + `409 ALREADY_PAID`, **no second PI created** |
| **A6** indeterminate retrieve | Retrieve failure → `503 PAYMENT_GATEWAY_UNAVAILABLE`, **no new PI created** |
| **B1** attempt cap | After `XPAY_MAX_ATTEMPTS_PER_ORDER` creations → `429 ATTEMPT_LIMIT_REACHED`; reused attempts do **not** increment the count |
| **B2** in-flight lock | Two concurrent intent requests → one PI created; the loser gets `409 INTENT_IN_PROGRESS` |
| **C3** stale attempt | Attempt older than `XPAY_INTENT_STALE_MINUTES` → a new PI **is** created |
| **B3** signature hex case | An **uppercase** hex signature still verifies |
| **C4** order-total changed | Paid amount ≠ current `order.total` → marked PAID with `ORDER_TOTAL_CHANGED` flag + alert |
| **B6** webhook body limit | An oversized body is rejected with `413` and never parsed |
| **D2** support reference | Error responses include `error.reference` equal to the request id |
| **D1** indeterminate classification | Transport errors map to the indeterminate type, not to a definitive failure |
| **G5** malformed provider response | A truncated / non-JSON / unexpected-envelope body from XPay → `PROVIDER_RESPONSE_MALFORMED`; for a **create** call it is treated as **indeterminate** (a PI may exist), not as a failure |
| **G5** `success: false` envelope | Mapped to the granular provider code (G1), never surfaced raw, and never marked paid |
| **G5** wrong currency | A webhook with `currency: 'USD'` → refused + alert; no state change |
| **G5** wrong order reference | `metadata.order_reference` that matches no order → accept-and-store + warn (never 5xx, never fulfil) |
| **G5** worker crash mid-processing | Kill the handler after the DB write but before `processedAt`; the reconcile job replays and completes without duplicating effects |
| **G2** DLQ | An event that fails `XPAY_WEBHOOK_MAX_ATTEMPTS` times → `attempts`/`lastError` recorded, `xpay.webhook.dead_letter` incremented, alert fired, and the row appears in the daily report |
| **G4/Q16** create retry policy | If intent-create idempotency is **not** confirmed, the client performs **no automatic retry** of a timed-out create — it reconciles first |

### 14.3 Manual test matrix (XPay stage)

| # | Scenario | Input | Expected |
|---|---|---|---|
| M1 | Happy path, frictionless 3DS | `5123456789012346`, `01/39`, CVV `100` | No OTP screen; webhook `succeeded`; order `CONFIRMED`/`PAID`; emails sent |
| M2 | 3DS challenge | `5123450000000008`, `01/39`, `100` | Challenge UI appears (SDK-injected overlay + `srcdoc` challenge frame → issuer ACS — structure recorded in §7.9, observed 2026-09-30); after completing it the order is `PAID` |
| M3 | 3DS1 fallback | `4508750015741019`, `01/39`, `100` | Success via 3DS1 |
| M4 | Visa 3DS2 challenge | `4440000009900010`, `01/39`, `100` | Success |
| M5 | Generic success | `2223000000000007`, `01/39`, `100` | Success |
| M6 | Supplied 3DS1 card | `5506900140100305`, `01/39`, `100` | Success |
| M7 | **Decline path** | any card, expiry `05/39` | Failure shown; order stays retryable; a retry with a good card succeeds on the **same order** |
| M8 | 2DS expected failure | `4012000033330026`, `01/39`, `100` | Fails as documented (unauthenticated card payments aren't permitted in PK) — curated message shown |
| M9 | JazzCash success | CNIC `345678`, phone `03123456789` | Payment succeeds; order `PAID` |
| M10 | JazzCash failure | CNIC `345678`, phone `03123456780` | Documented failure; retry offered |
| M11 | EasyPaisa | — | **Not testable in stage** (documented) → verify with live credentials only |
| M12 | Abandon checkout (never pay) | open the element, leave | After the abandon window: order `CANCELLED`, stock restored, retry email sent |
| M13 | Duplicate notification | Replay from the XPay dashboard if available; otherwise POST the same signed payload twice | No duplicate email, no state churn |
| M14 | Guest checkout | Full M1 as a guest | Same result; ownership via email + order number |
| M15 | Kill switch | `XPAY_ENABLED=false` + restart | Online option hidden; intent creation → 503; COD/Bank Transfer fine |
| M16 | Breaker | Point `XPAY_API_BASE_URL` at an unreachable host | Intent creation → 503 `PAYMENT_GATEWAY_UNAVAILABLE`; recovers after cooldown |
| M17 | Signature failure | Send a payload with a tampered amount and a mismatched signature | 400; **order not paid**; security alert fired |
| M18 | Amount mismatch | Create an intent, mutate `Payment.xpayAmountSent` in the DB, then send a `succeeded` webhook for the real amount | Order NOT paid; `AMOUNT_MISMATCH`; admin alert |
| M19 | SDK load failure | Block `js.xstak.com` in devtools | Panel shows "temporarily unavailable" + COD/Bank Transfer fallback; no hang |
| M20 | Environment guard | Send a webhook with `"mode":"live"` while configured `test` | 400 `ENVIRONMENT_MISMATCH`; no state change |
| M21 | **Replay a late `failed` event after a successful payment** (A1) | Craft/record a failure payload for an already-PAID PI and POST it | Order **stays PAID/CONFIRMED**; anomaly logged; no customer email |
| M22 | **Double-click Pay Now** (B2) | Two rapid clicks (or two tabs) | One PI created; the second returns in-progress; **one** payment at most |
| M23 | **Attempt cap** (B1) | Fail 5 attempts deliberately on one order | 6th is refused with `429`; UI offers COD/Bank Transfer |
| M24 | **Resume after refresh** (A5/C1) | Refresh the page mid-payment, reopen the order | Resume shows the true state (confirming / retry) — no dead end |
| M25 | **Order total edited mid-payment** (C4) | Change the order total in the DB, then complete payment | PAID with `ORDER_TOTAL_CHANGED`; alert; no silent fulfilment |
| M26 | **Paid after cancel** (A7) | Cancel the order, then pay the still-open PI | Not fulfilled; money kept visible; alert; stock unchanged |
| M27 | **PCI scope check** (B7) | DevTools → Elements/Network during payment | ✅ **DONE 2026-09-30** — card fields in a **cross-origin iframe** (`js.xstak.com/v5/core-stage/index.html`); the card POST goes from the **iframe** to `xstak-pay-stg.xstak.com` **encrypted**, and nothing card-shaped reaches our origin → **SAQ-A-EP confirmed** (§7.9). *Still worth a look during M2/M4: whether a 3DS challenge adds another frame origin* |
| M28 | **Daily report** (D5) | Trigger the job with seeded problem records | Digest lists each section; clean run reports zeros |

### 14.4 Test-case documentation

Per root `CLAUDE.md`: a dedicated **`041-xpay-payment-gateway-TEST-CASES.md`** will be created in `ibd-backend/specs/` **after implementation**, recording every executed case (ID, steps, expected, actual, status). The matrices above are its skeleton.

### 14.5 Sandbox verification checklist (from the official docs)

Satisfy each documented expectation before requesting production access: intent created with all three identifiers returned · element renders · payment submitted · customer authentication completed · webhook signature verified · webhook matched to the stored PI and order reference · final PI status `succeeded` · an invalid-signature event rejected · a PaymentIntent request rejected when headers/signature are invalid · a payment returning to `requires_payment_method` · the frontend response interrupted while the backend still reconciles.

---

## 15. Implementation Phases

### Phase 0 — Prerequisites & hardening (blocking, ~1 day)

- [ ] **Answer Q1 (amount units)** with XPay support — the only true blocker
- [ ] **Generate the real credentials** in XAP → Store Settings → Keys: `xpay_sk_test_…`, `xpay_pk_test_…`, API signature secret
- [ ] **Configure the webhook endpoint** in XAP → Store Info → Keys Details; copy the webhook HMAC secret
- [ ] `CSRF_SECRET` fail-fast; remove the hard-coded fallback (**H2**); length guard (**M3**)
- [ ] `rawBody` capture via `express.json({ verify })` + `Request.rawBody` typing (**H1**)
- [ ] Brevo webhook fail-closed (**H3**)
- [ ] `req.body` redaction in the error middleware (**M1**)
- [ ] `.env.example`: add `CSRF_SECRET`, `JWT_REFRESH_SECRET`, `JOBS_ENABLED` + the XPay block

### Phase 1 — Data layer (~0.5 day)

- [ ] `PaymentMethod` rename migration (`PAYFAST_ONLINE` → `XPAY_ONLINE`), hand-edited SQL
- [ ] `Payment` XPay columns + indexes
- [ ] `XPayPaymentAttempt` model (+ relations on `Order`/`Payment`)
- [ ] `ProcessedWebhookEvent` ledger
- [ ] `EmailType`: `PAYMENT_FAILED`, `PAYMENT_EXPIRED`
- [ ] `prisma generate` + integrity checks (§4.5)

### Phase 2 — Client & cryptography (~1 day)

- [ ] `src/config/xpay.ts` (fail-fast validation, environment pairing, derived values)
- [ ] `src/services/xpay.constants.ts` (method maps, status maps, failure-code map, `toXPayAmount`)
- [ ] `src/services/xpay-signature.service.ts` + unit tests (sign + verify, both recipes)
- [ ] `src/utils/circuit-breaker.ts` + unit tests
- [ ] `src/services/xpay.client.ts` (serialize-once-sign-once, headers, timeout, retry, breaker)

### Phase 3 — Intent creation & status (~1.5 days)

- [ ] `Payment` row creation for `XPAY_ONLINE` in `order.service.ts`
- [ ] `order.validator.ts` enum + `superRefine`
- [ ] `createIntentForOrder` — ownership, preconditions, ceiling-rounded amount, persistence, attempt row
- [ ] **A6/C2** `reconcileAttemptWithXPay` + **pre-intent reconciliation** (incl. the "refuse to create while indeterminate" rule)
- [ ] **B2/C3** in-flight lock + reuse/staleness rule
- [ ] **B1** attempt cap (`XPAY_MAX_ATTEMPTS_PER_ORDER`) + cap-hit metric
- [ ] **A5** `getOrderPaymentStatus` (order-scoped recovery endpoint)
- [ ] `getIntentStatusForOrder` (DB-only + breaker-guarded `refresh`)
- [ ] **A3** `xpaySanitizeError` + wire it into the client and the error middleware; **D1** definitive/indeterminate error types
- [ ] **D2** `error.reference` + **D4** `retryAfter` propagation
- [ ] **B5** config cache headers; **B6** route-scoped webhook body limit
- [ ] `xpay.controller.ts`, routes, rate limiters, validators, `/payments/xpay/config`
- [ ] Integration tests for intent create + both status endpoints + all Phase-3 guards

### Phase 4 — Webhook & fulfilment (~1.5 days)

- [ ] `POST /webhooks/xpay` (signature verify both recipes, **B3** lowercase normalisation, envelope check, mode guard, ledger dedupe)
- [ ] `handleXPayWebhookEvent` + `assertNotPaid` (**A1** terminal guard in every path)
- [ ] `applySucceededIntent` — **A7** paid-after-cancel guard, amount check with **A2** no-restock rule, **C4** order-changed guard
- [ ] `markIntentFailed` — terminal guard first; restock only when certain no money moved (§9.2 never-restock list)
- [ ] Integration tests for every branch, including the new A1/A2/A3/A7/C4 guards

### Phase 5 — Reliability jobs (~1 day)

- [ ] `xpay-reconciliation.job.ts` (stranded-intent reconciler, unprocessed-notification replay, abandoned-order sweep)
- [ ] **D5** daily money-reconciliation report job + recipients config
- [x] **B7** record the PCI-scope finding from M27 — ✅ **2026-09-30**: the element is **iframe-isolated**, so the scope is **SAQ-A-EP** and the CSP/scope statements stand unchanged (§7.9). The CSP itself is the frontend's remaining item (FE-Q1)
- [ ] Register in `jobs/index.ts`; extend `cleanupJob` for ledger retention
- [ ] Verify `JOBS_ENABLED=false` disables everything

### Phase 6 — Frontend integration (~1–1.5 days, see frontend spec)

- [ ] Payment step third option + element host + SDK lazy loader
- [ ] Server actions (`createXpayIntent`, `getXpayStatus`, `getXpayConfig`)
- [ ] CSP/header work (§7.8), F1 + F3 fixes
- [ ] Responsive/a11y/motion pass

### Phase 7 — Sandbox E2E & hardening (~1 day)

- [ ] Full manual matrix M1–M20 (§14.3) and the documented sandbox checklist (§14.5)
- [ ] Verify no secrets in logs or bundles (`grep` for `xpay_sk_`, HMAC secrets)
- [ ] Update `DOCUMENTATION.md` + API docs
- [ ] Create `041-xpay-payment-gateway-TEST-CASES.md`

### Phase 8 — Live cutover (~0.5 day)

- [ ] Obtain live credentials + live account id from XPay; configure the live gateway instance (MID enabled for API payments)
- [ ] Create the **live** webhook endpoint; store the live webhook HMAC secret
- [ ] Swap `XPAY_MODE=live`, base URL, SDK URL, all keys; verify the boot pairing check passes
- [ ] Run a real low-value live transaction; confirm money + order + emails
- [ ] Verify EasyPaisa live (not testable in stage)
- [ ] Brief support: refunds are manual (Phase 2) until noted otherwise

**Total: ~8–10 working days** (backend + frontend + sandbox E2E), with Phase 0's credential items possibly running in parallel. The hardening items A1–A7 + B1–B7 + D1–D5 added ~1.5 days over the earlier estimate — that cost buys the double-charge, un-pay, oversell and credential-leak defences, which are not optional for a payment integration.

### G8 — Consolidated go-live checklist (production gate)

Merged from the reviewed plan §33 and this spec's phases — the single gate to run before enabling online payments in production.

**XPay / account**
- [ ] Card gateway configured in XAP; **JazzCash gateway + credentials configured**
- [ ] Production API credentials issued; live account ID known
- [ ] Production **webhook endpoint** created (separate from test) + its HMAC secret stored
- [ ] Production **SDK URL** confirmed; **test and live artefacts never mixed** (§7.3 pairing check passes)
- [ ] Q4 (iframe/JS origins) captured; Q15–Q18 answered where they affect behaviour
- [ ] EasyPaisa confirmed live-only (not testable in stage)

**Backend**
- [ ] Outbound `x-signature` signing (serialize-once-sign-once) verified against XPay
- [ ] Inbound webhook HMAC verification (both recipes) + **B3** case normalisation
- [ ] Response-envelope handling (`success`, `data` unwrap, mapping) — never pass raw responses through
- [ ] `XPayPaymentAttempt` + `ProcessedWebhookEvent` ledgers live; **G2** DLQ fields populate
- [ ] State machine (**G7**) enforcing legal transitions; **A1** terminal guard in every path
- [ ] **A6** pre-intent reconciliation + **B2** in-flight lock + **C3** staleness rule
- [ ] **B1** attempt cap + velocity metric; abuse escalation path documented
- [ ] **A2** never-restock list honoured; **A7** paid-after-cancel; **C4** order-total-changed
- [ ] Idempotent effects: no double emails, no double restock, duplicate webhooks no-op
- [ ] Retry/DLQ model in place (ledger replay + `XPAY_WEBHOOK_MAX_ATTEMPTS` alert)
- [ ] **A3** error sanitisation wired into client + middleware; **D2** references on errors
- [ ] **D5** daily money-reconciliation report scheduled and reaching a human
- [ ] `DOCUMENTATION.md` + API docs updated; `041-…-TEST-CASES.md` filed

**Frontend**
- [ ] Card UI + JazzCash UI (v5 SDK, single options object, **no `hmacSecret`**)
- [ ] Loading / customer-action / pending / unknown-recovery states implemented (**G6**)
- [ ] No payment secret in URLs, logs, analytics or error trackers
- [ ] COD + Bank Transfer regression pass; cart preserved until `PAID`
- [ ] Mobile + keyboard/screen-reader pass; `prefers-reduced-motion` honoured
- [ ] CSP added **after** origin capture; zero violations on a full payment run

**Operations**
- [ ] Structured logs; request IDs; **paymentAttemptId correlation** on every payment log line
- [ ] XPay latency metrics; webhook alerts; **DLQ alert**; unknown-payment monitoring
- [ ] `XPAY_ENABLED=false` kill switch rehearsed (option disappears, COD/Bank Transfer unaffected)
- [ ] Rollback plan (§16) understood by whoever is on call

---

## 16. Rollback Plan

| Layer | Mechanism | Effect |
|---|---|---|
| **Instant kill switch** | `XPAY_ENABLED=false` + restart | Online option hidden; intent creation refused; COD/Bank Transfer unaffected; in-flight orders still resolve via webhook/reconciliation |
| Frontend | Config-driven hiding via `/payments/xpay/config` | Instant, fails safe if the config call itself fails |
| Gateway | (no session to expire — embedded PIs simply go unused) | Cleaner than revision 1.0: no dangling hosted sessions to close |
| Schema | Migrations are additive; enum rename reversible | No data loss |
| Code | Revert the feature branch / redeploy the previous image | Full reversion |

**Rollback decision tree:**

```
Payments failing broadly?
├─ XPay-side outage → do nothing; breaker + degradation handle it (no deploy needed)
├─ Our bug in intent creation  → XPAY_ENABLED=false (stop the bleeding), fix, re-enable
├─ Our bug in webhook handling → keep XPAY_ENABLED=true while intent creation still works,
│                                otherwise disable; DO NOT disable the webhook endpoint
│                                (missed notifications are re-applicable after the fix)
└─ Key/secret compromise → regenerate keys in XAP, update env, restart,
                           reconcile affected attempts via the retrieve API
```

> **Critical caveat:** never disable the webhook endpoint while customers can still pay — confirmations would be lost. The endpoint stays live whenever `XPAY_ENABLED=true`, and missed notifications are recoverable via the reconciliation job (§8.3) and the retrieve API.

---

## 17. Open Questions & Decision Log

### 17.1 Status of open questions — updated 2026-09-22

**Resolved (product-owner decisions):**

| Was | Resolution |
|---|---|
| Q1 `amount` units | ✅ **`amount` is PKR in whole rupees; fractional totals are rounded UP to the ceiling** (§2.3). Paisa is not used in PKR pricing today; the rounding adjustment is persisted and logged |
| Q2 stage SDK URL | ✅ Use the URL XPay support supplied — `https://js.xstak.com/v5/xpay.js`. If `Invalid credentials` appears in staging, switch to the docs' test artefact `v5/xpay-stage.js` (still worth confirming with support) |
| Q5 webhook HMAC secret | ✅ Already configured: `XPAY_API_WEBHOOK_SECRET` (with `XPAY_API_SIGNATURE_SECRET`) in `ibd-backend/.env` |
| Credentials generally | ✅ `XPAY_STAGE_API_BASE_URL`, `XPAY_STAGE_API_KEY`, `XPAY_STAGE_PUBLIC_KEY`, `XPAY_API_SIGNATURE_SECRET`, `XPAY_API_WEBHOOK_SECRET` are set → see the name mapping in §11.1b. ⚠️ **`XPAY_ACCOUNT_ID` is commented out and must be enabled** |
| Q9 `shipping` requirement | ✅ We always send it — harmless when optional, required by the sample demo |
| MVP method scope | ✅ **Card + JazzCash.** Raast (RTP/DQR) and EasyPaisa afterwards, once payment testing is cleared |
| Refunds | ✅ **Phase 2**, after payment-test clearance (schema keeps the ids refunds need) |
| Stock-hold window | ✅ **6 h** abandoned-order sweep |
| PI-per-attempt | ✅ **One PaymentIntent per attempt**, per XPay's own status semantics (`requires_payment_method` returns the PI to a retryable state; the lifecycle table confirms each status's merchant action) |

**Still open — all are *verification* tasks that can be completed during staging testing; none blocks writing the code:**

| # | Item | How it gets answered |
|---|---|---|
| Q3 | JSON serialization flags (PHP `JSON_UNESCAPED_*` vs JS `JSON.stringify`) | Dev test: create an intent with a name/address containing `/` and a non-ASCII character; a signature rejection proves the flags matter |
| Q4 | Element iframe/JS origins for the CSP allow-list | ✅ **Answered 2026-09-30** — the SDK script **and** the element iframe are both `https://js.xstak.com` (iframe document at `/v5/core-stage/index.html`). The element's API calls (`xstak-pay-stg.xstak.com/…`) are issued **from inside the iframe**, so they are governed by the iframe's own policy and our CSP needs `script-src` + `frame-src` only (§7.4 frontend). Outstanding: the production host names and any 3DS-challenge frame origin |
| Q6 | Whether the payload carries an event identifier | Inspect the first real `PAYMENT_INTENT_NOTIFICATION`; add it to the dedupe key if present |
| Q7 | Failure `status` values + `transaction_details.activity` contents | Capture from the `05/39` decline and the JazzCash-failure runs; finalise the curated message map (§6.7) |
| Q8 | Whether JazzCash appears in stage for our account | Observe after registering JazzCash credentials in XAP → Gateways |
| Q10 | Whether one PI can serve multiple methods, or a switch needs a new PI | Observe switching Card → JazzCash in staging |
| Q11 | Refund constraints (min/max, partials, fee return, settlement) | Phase 2 |
| Q12 | Any bulk PaymentIntent listing endpoint for nightly backfill | Ask support / API reference |
| Q13 | Production access procedure (KYC, MID enabling, gateway instance) | XPay onboarding contact, before Phase 8 |
| Q14 | **`js.xstak.com` resilience** — alternate host or self-host option for the v5 SDK script, a published status page/SLA, whether the element iframe origins share that host, and whether an SRI hash is published | Decides if we can add a fallback host or pin integrity (currently neither, §8.5). Also informs the CSP work |
| Q15 | **`pi_client_secret` semantics** — does the **retrieve** endpoint return a client secret? Is a secret **reusable**, and does it expire? (Raised by the reviewed plan §7, which proposes a short-lived session record for exactly this) | Decides whether attempt-reuse is possible at all; today we dropped reuse as unimplementable (§5.1). If reuse is wanted later we need the reviewed plan's `PaymentIntentSession` |
| Q16 | **Intent-create idempotency** — is `POST /public/v1/payment/intent` idempotent, or does it support an `Idempotency-Key`? The reviewed plan explicitly warns: *"Do not blindly retry … after an ambiguous timeout unless XPay's current API documentation confirms idempotency semantics."* | Decides whether §8.1's create-call retry is allowed at all, or must always be precede by reconciliation |
| Q17 | **Complete PaymentIntent status enum + legal transitions** — the docs document four statuses; is that the full set, and which transitions are legal (e.g. can `succeeded` ever be followed by anything)? | Our state machine (§6.3) should encode the *documented* enum, not an invented one (reviewed plan §17) |
| Q18 | **Webhook retry specifics** — how many attempts, over what period, and is any event/attempt identifier present in the payload or in a header? | Sizes our ledger retention and the DLQ threshold (`XPAY_WEBHOOK_MAX_ATTEMPTS`) |

### 17.1b Original question list (retained for traceability)

| # | Question | Impact | Status |
|---|---|---|---|
| **Q1** | **`amount` units** — is `amount` PKR in major units (whole rupees), and is a fractional/paisa amount supported at all? The docs hedge ("confirm the applicable unit, precision") while every example is a whole rupee. | **Blocking.** Determines the conversion policy for `Order.total Decimal(10,2)` (§2.3) and the amount check | ❓ Unanswered |
| **Q2** | **SDK URL for stage** — support supplied `https://js.xstak.com/v5/xpay.js` (the **live** artifact) alongside a **stage** account (`xstak-pay-stg`). Should stage use `https://js.xstak.com/v5/xpay-stage.js`? | **High** — mixing artifacts is a documented `Invalid credentials` cause | ❓ |
| **Q3** | **JSON serialization flags** — PHP uses `JSON_UNESCAPED_SLASHES \| JSON_UNESCAPED_UNICODE`; the JS docs use plain `JSON.stringify`. Which does the XPay backend validate against? | **High** — decides whether names/addresses containing `/` or non-ASCII break `x-signature` | ❓ |
| **Q4** | **Element iframe/JS origins** — the exact origins for `script-src`/`frame-src`/`connect-src` in production and stage, plus any required iframe `sandbox`/`allow` attributes | **High** — blocks the CSP work (§7.8), now an MVP requirement | ❓ |
| **Q5** | **Webhook HMAC secret** — is it available in the **stage** dashboard (Store Info → Keys Details → webhook configuration), and where exactly is it read from? | **High** — verification keys the entire fulfilment path | ❓ |
| **Q6** | **Webhook retry schedule & event identifier** — retry timing is documented as undefined, and the docs only say "store the event identifier **when XPay provides one**". Does the payload actually contain one, and what is the field name? | Medium — our composed `eventKey` covers the absence, but the real field would be cleaner | ❓ |
| **Q7** | **Failure payload shape** — the exact `status` values and `transaction_details.activity` contents that accompany declines and 3DS failures | Medium — affects failure-code mapping (§6.7) | ❓ |
| **Q8** | **JazzCash configuration** — does JazzCash require credentials added in the XAP dashboard for the stage account, and is it usable in stage? (The CNIC/phone test data suggests yes.) | Medium — decides whether JazzCash ships in MVP | ❓ |
| **Q9** | **`shipping` requirement** — the sample demo marks `address1/city/country/province/zip` as required, while the guide's minimum card payload omits `shipping` entirely. Which is it? | Medium — we always send it (safe), but a rejection would be confusing | ❓ |
| **Q10** | **`payment_method_types` for a switchable-method element** — if the customer may switch method inside the element, should the PI use the specific method or a broader value (e.g. `wallet`)? | Medium — affects whether a method switch needs a new PI | ❓ |
| **Q11** | **Refund constraints** — min/max, partial-refund rules, fee return, settlement latency, and whether the EasyPaisa refund public key is needed for our account | Low (Phase 2) | ❓ |
| **Q12** | **Bulk reconciliation** — is there a list endpoint for PaymentIntents (for a nightly backfill), or is per-PI retrieve the only option? | Low | ❓ |
| **Q13** | **Production access procedure** — what is required to move from stage to live (KYC, MID enabling, gateway instance)? | Medium — gates Phase 8 | ❓ |

### 17.2 Decision log

| Date | Decision | Rationale |
|---|---|---|
| 2026-09-22 | **XPay replaces PayFast entirely** | PayFast was never implemented; XPay is the chosen provider |
| 2026-09-22 | **Embedded XPay Element (onsite) is the only pattern** — the hosted-redirect design from revision 1.0 is withdrawn | The official OpenAPI/docs state XPay collects payments "without them having to redirect to a third-party payment page"; support supplied a publishable key + SDK URL (§3.1) |
| 2026-09-22 | **Order-first, then create the PI on Pay Now** | Reuses the existing order pipeline and matches XPay's FAQ guidance (avoids expired/unused PIs) |
| 2026-09-22 | **One PI per attempt** (not one per order) | Mirrors XPay semantics: after a failure the PI returns to `requires_payment_method`, so attempts need their own identity; the attempt ledger records history |
| 2026-09-22 | **A failed attempt does NOT fail the order** | The PI stays retryable; the order stays `PENDING` so the customer can retry (even with a different method) with no duplicate order |
| 2026-09-22 | **Fail closed on fractional totals** (until Q1) | Every documented example is a whole rupee; guessing decimal handling is how merchants mis-charge |
| 2026-09-22 | **Verify webhook with raw bytes *and* re-serialized JSON** | The documented recipe re-serializes; supporting both removes doubt at one line's cost |
| 2026-09-22 | **DB ledger, not Redis**, for idempotency | Durable, transactional, restart-safe; a cache risks re-fulfilment |
| 2026-09-22 | **In-memory, per-process circuit breaker** | Correct granularity for local protection against a remote failure |
| 2026-09-22 | **`amountSent` persisted verbatim** | Makes the amount check exact and auditable, and surfaces unit mistakes immediately |
| 2026-09-22 | **CSP/iframe hardening promoted from Phase 2 to MVP** | We now embed a payment surface on our own origin (§3.1, §7.8) |
| 2026-09-22 | **No new enum values** | Existing `OrderStatus`/`PaymentStatus` cover every state; granularity lives in `xpayPiStatus`/`xpayFailureCode` |
| 2026-09-22 | **Fractional totals round UP to the ceiling** (`Math.ceil`) | Product-owner decision: paisa is not used in PKR pricing today. Ceiling never under-charges and never blocks a sale over a half-rupee; the adjustment is persisted + logged and the webhook check compares against the transmitted `amountSent` |
| 2026-09-22 | **MVP payment methods: Card + JazzCash** | Both are testable in stage; Raast (RTP/DQR) and EasyPaisa follow after payment-test clearance (EasyPaisa is untestable in stage) |
| 2026-09-22 | **Refunds deferred to Phase 2** | Payment collection must be proven first; the MVP schema already stores the PI/transaction ids refunds require |
| 2026-09-22 | **6-hour abandoned-order window** | Owner-confirmed; bounds the stock hold without releasing inventory while a customer may still return |
| 2026-09-22 | **Credentials use `STAGE_`-prefixed names** (`XPAY_STAGE_API_KEY`, `XPAY_STAGE_PUBLIC_KEY`, `XPAY_STAGE_API_BASE_URL`) + `XPAY_ACCOUNT_ID` | Matches what is already in `.env`; §11.1b maps spec shorthand → real names, and the config module resolves credentials by `XPAY_MODE` so the live cutover stays a config change |
| 2026-09-22 | **Element mounts before the PaymentIntent is created** | The element needs no PI; `clientSecret`/`encryptionKey` are `confirmPayment()` inputs only. This matches the documented quickstart and means a `js.xstak.com` CDN outage costs **zero gateway calls and zero orphaned intents** (§8.5) |
| 2026-09-22 | **Redis job queues: NOT used** | Postgres + the existing `node-cron` jobs already provide durable dedupe (`ProcessedWebhookEvent`), retry (`xpay-reconciliation.job`), and a fast webhook ack. A queue adds infra, a worker tier and a new "accepted but never enqueued ⇒ paid order unfulfilled" failure mode for no functional gain. Revisit only when fulfilment grows to 3+ downstream steps, fan-out volume needs it, or we run multiple API instances wanting shared retry visibility (§8.4) |
| 2026-09-22 | **Circuit breaker: YES (in-memory, ~20 lines)** | Turns an XPay API outage into instant, honest degradation (`unavailable` panel + COD/Bank Transfer retained) instead of parked connections, stacking requests and impatient double-clicks. No dependency, no daemon, self-heals in 60 s; the manual `XPAY_ENABLED=false` switch stays as the coarser override (§8.2) |
| 2026-09-22 | **No SDK self-hosting/mirroring, no SRI pinning** | No documented self-host path (mirroring risks version drift and breaks support); their script updates without notice, so a pinned integrity hash would turn a routine XPay update into a self-inflicted outage. Open question Q14/FE-Q8 (§8.5) |
| 2026-09-22 | **BIN discounts and payment routing are NOT implemented** | Owner decision. Both documented as backlog with their building blocks in §1.4; implementers are explicitly told not to add `apply_bin_discount`, `tax_info`, `piClientSecret` or `gateway_instance_id` |

---

## 18. References

**Official XPay / PostEx sources** (all under `https://docs.postexglobal.com`)

- Developer guide root: `/guide`
- XPay Web SDK: `/guide/XPay-Web-SDK-35d392f1802181098efee23ee2bf944a`
- Upgrade to Web SDK v5: `/guide/Upgrade-to-XPay-Web-SDK-v5-396392f1802180ad9ecfe2337a2ffb7f`
- Configure displayed payment methods: `/guide/Configure-displayed-payment-methods-35d392f18021818d8374c297ac388a04`
- Create a PaymentIntent: `/guide/Create-a-PaymentIntent-39f392f18021819290dac522170fd367`
- Collect payment details with XPay Element: `/guide/Collect-payment-details-with-XPay-Element-39f392f18021811b93f0d50c00064c00`
- Confirm a payment: `/guide/Confirm-a-payment-39f392f180218119bca3f769439d9020`
- PaymentIntent lifecycle and statuses: `/guide/PaymentIntent-lifecycle-and-statuses-39f392f180218166abeccd3831220d2e`
- Accept your first payment: `/guide/Accept-your-first-payment-39f392f180218150bc57fb6e4fced121`
- Authenticate XPay API requests: `/guide/Authenticate-XPay-API-requests-39e392f1802181018098f810cf8d7260`
- Integrate XPay webhooks: `/guide/Integrate-XPay-webhooks-39e392f18021818fa07cff7d79e2e5bb`
- Payment webhook events (`PAYMENT_INTENT_NOTIFICATION`): `/guide/Payment-webhook-events-39f392f1802181cb8886d0318ab78511`
- Payment methods: `/guide/Payment-methods-39f392f1802181d898c2ee7717793719`
- Test your integration: `/guide/Test-your-integration-39f392f1802181199930cd5c12991ba1`
- Refund a payment: `/guide/Refund-a-payment-39f392f18021815b949dfb9f38a2a59f`
- XPay Go-Live Guide: `/guide/XPay-Go-Live-Guide-35d392f18021811da466f4dc415c27ab`
- Payment routing (routing attributes, gateway instance selection, `GET /public/v1/payment/routing/rules/gateway`): `/guide/Payment-routing-39f392f180218195ae27e13cb346f94e`
- Payment links (no-code shortened URL): `/guide/Payment-links-39f392f1802181c8a037c7a7b854dc1b`
- B2B Payments API (redirects to an XPay-hosted payment page): `/guide/B2B-Payments-API-35d392f1802181899b0ded11d5023bae`
- BIN discounts — **reference only, NOT implemented** (§1.2): `apply_bin_discount`, `tax_info`, `applied_bin`, `piClientSecret`, `binDiscount`/`onBinDiscount`, `GET /public/v1/bin/config/{bin}`: `/guide/BIN-discounts-35d392f18021815ba856c7f0f8bb0e7b`
- Integration essentials (API responses and errors · network requirements): `/guide/Integration-essentials-39f392f1802181ee87acc393b695551b`
- Payment Gateway Response Codes (JazzCash · MPGS Bank Alfalah · MPGS MCB · Easypaisa · PayFast · HBL Cybersource · XPay): `/guide/Payment-Gateway-Response-Codes-3b1392f180218061bb3ec7d1f5aa6a5e`
- **XPay MCP server** (documentation lookup for AI agents): `https://mcp-xpay.postexglobal.com/mcp` — `/guide/XPay-MCP-server-35d392f18021813bb968c9dca1915572`. *Docs note: it "helps retrieve documentation; it does not replace merchant credentials, endpoint authentication, or integration testing."* It does **not** index the API reference (Scalar page), so API field-level schemas still come from `docs.postexglobal.com/api-reference`
- OpenAPI specification: `https://docs.postexglobal.com/openapi.yaml`
- Machine-readable docs for agents: `https://docs.postexglobal.com/llms.txt` (`/api/navigation`, `/api/page?path=…`, `/api/search?q=…`)
- Sample integration repo: `https://github.com/XStakCommerce/xpay-element-public-demo/tree/stage`
- Reference production integration (WooCommerce, branch `develop`): `https://github.com/XStakCommerce/XPay-Woocommerce-Plugin`
- Support knowledge base: `https://knowledgebase.xstak.com/xpay/...`
- Merchant credentials, environments and test data: `XPAY_INFO.md` (repo root)

**Internal**

- Superseded spec: `ibd-backend/specs/021-payfast-integration.md`
- Frontend counterpart: `ibd-frontend/specs/041-xpay-payment-gateway.md`
- Related: `023-online-transfer-payment-api.md`, `014-guest-checkout-backend.md`, `024-rate-limiting-abuse-prevention.md`, `019-cloudflare-turnstile-integration.md`
- Docs to update after implementation: `DOCUMENTATION.md`; `PRD.md` §3.7.2 (`FR-PAY-007` names Stripe/Razorpay/PayPal → align with XPay once approved)

---

## Change Log

| Date | Version | Changes | Author |
|------|---------|---------|--------|
| 2026-09-22 | 1.0 | Initial specification, written against public material describing a Stripe-style hosted-checkout product | System |
| 2026-09-22 | **2.0** | **Rewritten against the official XPay/XStak docs, OpenAPI spec, reference integrations and `XPAY_INFO.md`.** Hosted-redirect design withdrawn (XPay is embedded-only); real credentials/environments/test cards documented; `x-signature` signing (API + webhook) specified; `PAYMENT_INTENT_NOTIFICATION`, PI statuses and the API↔SDK method mapping captured; attempt ledger added; CSP/iframe hardening promoted to MVP; Q1 amount-unit blocker raised; Redis and circuit-breaker decisions retained | System |
| 2026-09-22 | **2.0a** | Decisions: `amount` = PKR major units with **ceiling rounding**; SDK v5 + support's SDK URL; real `.env` names mapped (§11.1b); MVP scope = **Card + JazzCash**; refunds Phase 2; 6 h abandon window; **BIN discounts and payment routing moved to §1.4 backlog**; Redis queues **not** used; in-memory breaker **yes**; element mounts **before** PI creation; CSP sequenced after origin capture; `js.xstak.com` CDN-outage playbook (§8.5) | System |
| 2026-09-22 | **2.1** | **Security/flow/error hardening pass.** Added: **A1** terminal-state guard (a late failure can no longer un-pay a paid order) · **A2** never-restock list (mismatch/paid-after-cancel) · **A3** `xpaySanitizeError` (axios errors were leaking `x-api-key`/`x-signature` into logs) · **A4/D1** definitive-vs-indeterminate failure taxonomy · **A5/C1** order-scoped status endpoint + Resume payment · **A6/C2** pre-intent reconciliation (closes the double-charge window) · **A7** paid-after-cancel guard · **B1** per-order attempt cap (carding defence) with a pre-planned Turnstile/reCAPTCHA escalation · **B2/C3** server-side in-flight lock + reuse/staleness rule · **B3** signature hex-case normalisation · **B4** PI-payload PII redaction · **B5** config cache-control · **B6** route-scoped webhook body limit · **B7** PCI-scope verification task · **D2** support `reference` · **D4** `retryAfter` propagation · **D5** daily money-reconciliation report. New error codes, env vars, schema fields, metrics, tests (A/B/C/D) and manual cases M21–M28 | System |
| 2026-09-22 | **2.2** | **Architecture-review adoption pass** against `xpay_postex_payment_architecture_v2.md`. Added §3.5 **Architectural divergences** (queue/DLQ, inventory decrement-at-creation, no persisted session secrets, composed event key) · **G1** granular provider error classes (`INVALID_AUTHENTICATION` / `INVALID_SIGNATURE` / `INVALID_REQUEST` / `PROVIDER_METHOD_NOT_ENABLED` / `INVALID_PAYMENT_INTENT` / `PROVIDER_RESPONSE_MALFORMED` / `PROVIDER_TIMEOUT` / `NETWORK_ERROR` / `INTERNAL_PAYMENT_ERROR` / `AMOUNT_REJECTED_BY_PROVIDER`) each with its own runbook · **G2** ledger `attempts` / `lastAttemptAt` / `lastError` / `signatureVerified` + index — the ledger **is** our DLQ, with `XPAY_WEBHOOK_MAX_ATTEMPTS` and a `xpay.webhook.dead_letter` alert · **G3** method registry with `integrationMode` (not every XPay method is embedded) · **G4** verification items Q15–Q18 (client-secret semantics, intent-create idempotency, full status enum, webhook retry specifics) · **G5** five new tests (malformed response, `success:false`, wrong currency, wrong order reference, worker crash) · **G7** formal `payment.state-machine.ts` + `xpay.mapper.ts` modules with `assertTransition()` as the single A1 enforcement point · **G8** consolidated go-live checklist (§15). **Corrected:** the intent-create retry is now **removed** while idempotency is unconfirmed (an ambiguous timeout is indeterminate, not retryable) · **PI reuse dropped** (it assumed an unverified reusable client secret) so `XPAY_INTENT_REUSE_WINDOW_SECONDS` is gone | System |
| 2026-09-25 | **2.2a** | **§13.1 added — metrics implementation status recorded rather than left silently unmet.** 8 of the table's 22 tags are emitted as structured `metric:` log fields (`invalid_signature`, `environment_mismatch`, `out_of_order`, `dead_letter`, `reconcile_report.sent`, plus the three added with the §10 notification layer: `payment.failed`, `payment.abandoned`, `amount_mismatch`); 19 are not, and the stack has **no metrics library**. The log fields carry the metric names verbatim, so eight thresholds are alertable today by log match and a later migration to real counters renames nothing. Three thresholds are provably log-blind (`intent.create.duration` p95, `breaker.state`, `pending.older_than_2h`) and need a metric sink or a scheduled query. Candidate routes recorded: `prom-client` + private `/metrics`, or Sentry Application Metrics (counter/gauge/distribution, alertable via Monitors). Decision tracked as **G-4** | System |
| 2026-09-25 | **2.2b** | **§13.1 superseded — the metrics sink is implemented.** `@prometheus-io/client` (the maintained successor of the now-deprecated `prom-client`) plus a per-process `Registry` in `src/utils/metrics.ts`, served by `GET /metrics` behind a **constant-time bearer token** (`METRICS_TOKEN`; **404** on a missing or wrong token, fail-closed when unset, so the route can never become an open endpoint) and scraped by **Grafana Cloud**. Counters/histograms are pushed at the event; the three standing-condition gauges (`pending_older_than_2h`, dead-letter backlog, breaker state) are **derived on scrape**, which answers the three thresholds §13.1 had recorded as provably log-blind (`intent.create.duration` p95, `breaker.state`, `pending.older_than_2h`). Twelve of the table's rows are wired at their event sites; the rest are **registered but not yet incremented** — recorded explicitly in §13.1, because a flat `0` from an un-incremented counter is indistinguishable from a healthy system. `xpay.sdk.load_failure` stays frontend-reported. **G-4**'s decision is closed; its wiring remainder is what the gap now tracks (closed the next day by **2.2c**) | System |
| 2026-09-26 | **2.2c** | **§13 wiring completed — every row of §13.1 is now backed by a series.** The nine rows recorded as *registered but not incremented* are pushed at their event sites: `webhook.received`/`.duplicate`/`.failed` at `ingestXPayWebhookEvent` (entered ingestion / ledger unique violation / apply-failure catch), `webhook.unknown_order_ref` in `correlateXPayEvent` (a reference was supplied and matched nothing), `webhook.apply_attempts` on a first-shot apply **and** on every successful replay with the row's real attempt count (a first-site-only observation could never exceed the §13 p95 of 2), `payment.paid` on the applied PAID transition only, `paid_after_cancel` in the A7 branch, `order_total_changed` **after** the C4 flag is persisted (so counter and D5 digest agree), `indeterminate` at both `mapping.unrecognised` branches (the D1 case the backend can actually observe — the retrieve path reports still-pending so no second intent is created), `intent.lock_contention` in `acquireIntentLock`'s lost-race branch, and `reconcile.errors` on every caught failure of a sweep iteration (stranded, replay, pre-sweep retrieve, abandon, report). Three rows are documented as **rates, not counts** (`indeterminate`, `reconcile.errors`, `apply_attempts`), because a stuck attempt is re-observed each sweep and a transient sweep failure is retried by design. Also recorded: `IndeterminateOutcomeError` (`utils/payment-errors.ts`) is defined but **never thrown** anywhere — the D1 taxonomy in practice lives in the mapper's `unrecognised` flag, which is what the counter uses. `xpay.sdk.load_failure` stays frontend-reported. `tsc` clean; `xpay`+`metrics` suites 10/10, 141 tests | System |
| 2026-09-26 | **2.2d** | **Doc-accuracy pass on the metrics status — the "who consumes it" half and Sentry recorded.** §13.1 and the status trackers had said **"Grafana Cloud scrapes it"** in the present tense, which was aspirational: `METRICS_TOKEN` is unset in every environment (`.env.example` ships it empty, so the route is off and returns 404 by design), and the repo contains **no** scrape job, dashboard or alert-rule provisioning and no record of a scrape ever being taken — so the §13 thresholds are *authored, not validated*. Both statements corrected to "Grafana-ready, not yet scraped", with the first staging scrape named as the next step. Also recorded explicitly: **Sentry error tracking is not integrated** (no `@sentry/*` dependency in either project, no `Sentry.init`, and the `SENTRY_DSN=` placeholder in `.env.example` has no reader) — Sentry Application Metrics was the rejected alternative for §13, so this is a deliberate separation, not an oversight, and it remains deferred (the consumer side was wired up later the same day — **2.2e**) | System |
| 2026-09-26 | **2.2e** | **The §13 consumer side is wired up — Prometheus and Grafana now run, and the scrape is real.** `ibd-backend/monitoring/` holds the half of §13 that had only ever been described: a pinned Prometheus v3.6.0 (:9090) + Grafana 12.3.0 (:3001) compose stack, a scrape job that reads the bearer token from a **gitignored** file, **all 25 rules** (21 from §13's threshold column + 4 scrape/runtime ones) and a 14-panel dashboard, both provisioned as code. Verified end to end on a dev box rather than asserted: the token gate answers **404/404/200** (absent / wrong / right), `up{job="ibd-backend"} = 1`, all **29** `xpay_*` series names are present in Prometheus, the three derived gauges return real values (breaker CLOSED, nothing pending >2h, empty dead-letter backlog), and Grafana's datasource proxy returns live samples. Two limits recorded rather than glossed: **no notification channel exists** (a *firing* alert pages nobody — Alertmanager/contact point is the next piece), and the thresholds remain **authored, not validated** (no real traffic has produced them). Three environment facts were established by test, not assumption, and are documented in `monitoring/README.md`: Prometheus does **not** expand `${VARS}` in its config file (`promtool` rejects it as "not a valid duration string"); **WSL2's localhost forwarding binds the Windows loopback only**, so a container dialling `host.docker.internal` is refused and the target must be the distro's own address (rewritten by `scripts/point-prometheus-at-wsl.sh`, since the address changes on WSL restart); and **Docker Desktop can serve a stale bind-mount directory listing** to an already-running container, which is why the target is a marked line in `prometheus.yml` rather than the idiomatic `file_sd` file (that was tried first and the new directory was invisible to the container even across `down`/`up`, while a fresh container saw it). One rule was corrected by the run: `XPayMetricsFamiliesMissing` moved from `absent(xpay_intent_create_total)` — a **labelled** counter, which prom-client creates only on the first increment, so the rule would have gone pending on every quiet deployment — to `absent(xpay_webhook_received_total)`, which is label-less and therefore present from process start | System |
| 2026-09-26 | **2.2f** | **§13 alerts now reach a human — Alertmanager owns the policy, and the 03:05 digest owns the quiet days.** New `monitoring/alertmanager/` (`alertmanager.yml` + `templates/ops.tmpl`, which renders each rule's `investigate:` annotation that Alertmanager's built-in template would throw away) and a pinned `prom/alertmanager:v0.34.1` service on `:9093` with `TZ=Asia/Karachi`; `prometheus.yml` gained its `alerting:` block and Prometheus now lists it as an active Alertmanager (0 dropped). Routing uses the `severity` labels the rules already carried: `critical` → immediate, 1 h repeats, **never muted**; `warning` → 12 h repeats, muted 23:00–07:00 and re-notified within ~1 h of 07:00. The window sits on the warning route only because Alertmanager does **not** catch up when a mute ends (upstream #2496 / #3367) — that caveat is what shaped the short `group_interval` and the decision never to mute money alerts. One inhibit rule turns "scrape down" into a single email (`XPayMetricsFamiliesMissing` reads `suppressed` while `IBDMetricsScrapeFailing` fires). New **daily digest** `src/jobs/ops-digest.job.ts` (cron `5 3 * * *`, five minutes after D5 so its report-count row is deterministic rather than racing it; `scripts/send-ops-digest.ts` to send on demand; 15 unit tests) emails *state* — firing **and** pending alerts, the three derived gauges, 24 h counters — and reports an unreachable Prometheus as unreachable, never as "all clear". Delivery is **Brevo SMTP** (the app's `BREVO_API_KEY` is a different secret, so its SMTP login/key are still to be pasted); moving to Resend later is a change to `global` alone, and Discord is deferred with the two-receiver seam and the gitignored secret path already in place. Verified: `amtool check-config` SUCCESS (route, 1 inhibit rule, 2 receivers, 1 template), `amtool config routes test` → `ops-email-critical` / `ops-email-warning`, Alertmanager reached `smtp-relay.brevo.com:587` and was refused `535 5.7.8 Authentication failed` (routing, template and SMTP handoff proven; the credentials are outstanding), and the digest delivered a real email through Brevo with a messageId | System |
| 2026-09-26 | **2.2g** | **§13's consumer stack is unwired and parked, not deleted — and the digest is now opt-in.** The Prometheus + Alertmanager + Grafana stack built in 2.2e/2.2f was verified live on a dev box, but it is a **three-container compose file and the API deploys to Hugging Face Spaces as a single container** — there is no host for it there, and the Digital Ocean host that will carry it does not exist yet. Rather than leave a stack that appears deployed but is not, it is parked with all 25 rules, the notification policy, the dashboard and the secret examples intact at their canonical paths. Three changes make "parked" real instead of aspirational: **`/monitoring/` is now gitignored outright** (previously only its three secret files were, one by one — the leading slash keeps the *tracked* `specs/041-monitoring/` docs in git, which is where the re-wire procedure lives), **`.dockerignore` excludes `monitoring`** so the Docker build context and the image cannot carry it into the Space, and **`OPS_DIGEST_ENABLED` inverted to opt-in** — it must now be `true` to send anything, because a digest whose job is to report *state* would otherwise email \"monitoring unreachable\" every morning at 03:05 in a deployment that has no Prometheus. The scheduler entry is deliberately left in place, so re-wiring is one variable rather than a code change; a new unit test pins the unset-is-silent behaviour so the old default cannot creep back. `docker-compose.monitoring.yml` now opens with a PARKED banner carrying the three commands that bring it back. Nothing was deleted: the rules, the policy, `test-alert.sh`, `bundle.sh` and `ENVIRONMENT.md` are unchanged and remain the source of truth for the day the stack is hosted. Note this also removes an accidental coupling — `restart: unless-stopped` containers on a machine whose Docker Desktop starts at login would otherwise resurrect the stack silently. | System |
| 2026-09-29 | **2.2h** | **A captured sandbox payment left the order `PENDING` — and the abandon sweep would have cancelled it six hours later.** A live 2DS payment settled at XPay (staging portal: *captured*) while our rows stayed `piStatus = succeeded` / `Payment PENDING` / `Order PENDING` with `processed_webhook_events` holding **zero rows, ever**: no webhook can reach a dev box, and the deployed Space 404s the route, so the notification the design deferred to could not arrive. Two corrections, no schema/API/frontend change. **§5.2:** the `?refresh=1` path now correlates and applies the `succeeded` retrieve through the shared `applySucceededIntent` handler and re-reads the order for its response, so a verified success becomes `PAID`/`CONFIRMED` with or without a notification and the poll reports the settled state rather than the pre-refresh snapshot (idempotent by construction — A1's terminal guard makes every later poll a no-op, so the panel still asks XPay exactly once); the retrieve is also wrapped, so a gateway failure logs and serves the **stored** state instead of a `5xx`. **§8.3:** `sweepAbandonedOrders` now repairs a stranded success *before* its cancel — a new `repairStrandedSuccess` fulfils an attempt the ledger records as `succeeded` (amount from `amountSent`, so the repair works while XPay is unreachable; A1/A7/C4 still guard it; its own per-order catch is counted by `xpay.reconcile.errors` so one failure cannot abort the batch) where the old code treated a `succeeded` attempt as terminal-and-unsuccessful and released the stock of an order the customer had paid for — and **skips** a non-terminal order it cannot verify when the breaker is OPEN (`skippedUnverifiable` in the sweep log) instead of cancelling unverified. §9.2 now states the invariant outright — *a recorded success is never a restock* — and §13.1 counts the repair's catch. `syntheticPayloadFromRetrieve` moved from the job into `xpay.service.ts` so the webhook, the refresh path and the sweeps build the retrieve-driven payload in one place. `tsc` clean; 6 xpay integration suites / 62 tests and 9 unit+db suites / 140 tests green | System |
| 2026-09-29 | **2.2i** | **The `?refresh=1` fix of 2.2h could not settle the very order it was written for — and the same shape offered the customer a second payment.** 2.2h made the *retrieve* path fulfil, but that path is gated on the latest attempt being **non-terminal**, and a stranded success is terminal by definition: the live order `cmuli47m90006gazp72tmvg1j` sat at `piStatus = succeeded` / `Payment PENDING` / `Order PENDING` with `lastWebhookAt = null`, so `?refresh=1` skipped the retrieve, answered `PENDING`, and only the 6-hour sweep could ever have repaired it. Worse, the view built for that shape reports `canRetry: true` — a terminal status is not a *live* attempt (`hasLiveAttempt: false`) while attempts remain — so the panel's *"Try payment again"* invited a **double charge** for a capture that had already succeeded, immediately rather than in six hours. **§5.2:** the status read now repairs a recorded success *before* building its response, through the same `repairStrandedSuccess` the sweep uses — moved from `xpay-reconciliation.job.ts` into `xpay.service.ts` and given an `origin` (`'status_read'` \| `'sweep'`) so the two paths stay distinguishable in the log — provider-free (the status was verified when it was recorded), idempotent by A1, with the currency/X2/A7/C4 guards unchanged, and with the response read back so it can never report "still confirming" about a payment it has just settled. A read therefore stays a read except for this one repair, which is what makes the endpoint self-healing when no notification can arrive. **§5.2b** inherits it; **§9.2** now attributes the rule to every path that meets the shape rather than to the sweep alone; **§13.1** records why `xpay_reconcile_errors_total` is deliberately not incremented from the read path. Verified **live**: the real order moved to `PAID`/`CONFIRMED` with `paidAt` set on an ordinary status read, `canRetry` flipped to `false`, stock untouched, and a second read changed nothing. Tests: two new cases in `xpay-intent-flow.http.test.ts` (a plain read repairs without calling XPay and stops offering a retry; a non-terminal attempt is still left alone) — 6 xpay suites / **64** tests green, `tsc` clean | System |
| 2026-09-29 | **2.2j** | **§5.2b's documented guest proof was not the one the code applied: the order-scoped status route accepted the guest email alone.** §5.2b and §9.4 have always said guests identify on this route with `guestEmail` **and** `orderNumber` — *"never by order id alone"* — and §5.1 enforces that pair for intent creation, but the status route shared the email-only `xpayStatusQuerySchema` and its ownership check read a missing order number as a half it did not have to compare, so knowing an email was enough to read an order's payment state. The order id is the identifier that **travels** (URLs, support mail), which is precisely why the pair belongs here — this was the weaker proof where the stronger one was documented. Fixed in three places, none of them a response shape: a new **`xpayOrderStatusQuerySchema`** requires both-or-neither and names the missing field (`422`, mirroring `xpayCreateIntentSchema`, so a half-proof is a visible client bug rather than a misleading `403`); **`loadOrderForStatus`** now takes one options object plus a **required** `guestProof` (`'email'` \| `'email_and_order_number'`) — deliberately *not* defaulted, so §5.2's PI-keyed route (unchanged: the PI id never left the tab, A5) cannot be silently weakened nor the order route silently left weak; and the service compares **both** values, answering a single `403` for either mismatch so the guest is never told which half was wrong. The frontend's order-status action sends the pair (frontend change-log 2.2b). Tests: the HTTP fixture now returns its `paymentIntentId`, and `xpay-endpoints.http.test.ts` gains three cases — a half-proof → `422`; a wrong order number with a **correct** email → `403` (the case the old check let through); and the PI-keyed route still answering with the email alone, pinning the deliberate difference between the two routes — with every order-keyed call in the 041 HTTP/DB suites updated to send the pair: 6 xpay suites / **67** tests green, `tsc` clean | System |
| 2026-09-29 | **2.2k** | **The webhook was working; the alert about it was not.** A real XPay delivery verified, fulfilled its order and returned `200` (05:56 — `signatureVerified: true` in the ledger, attempt `CAPTURED`, `lastWebhookAt` set, order `PAID`/`CONFIRMED`), and then a `curl -d '{}'` reachability probe against the same public URL raised *"XPay webhook signature verification FAILED"* — which, for whoever receives it, is indistinguishable from a broken secret. Two changes, to diagnosis rather than behaviour. **(1) §5.3:** a rejected webhook now alerts with a **fingerprint** of the request — sender user-agent, content type, byte count, the received header **names** and whether the body carries the XPay envelope — plus `verificationOutcome` (`missing-signature-header` vs `signature-mismatch`); the title and the advice differ per cause, so a probe reads *no action needed* and a genuine unsigned event reads *re-check the portal secret*. Header **values** are never included: the rejected request carries the very `x-signature` we could not verify (§7.7/M1), and the header-name list covers the remaining failure mode — a real event signed under a name we do not read. **(2) §7.7, found while making (1) readable:** the logger's `req.rawHeaders` heuristic treated **any** even-length array of non-empty strings as header name/value pairs, so the alert's own `details: ['signature header present: false', '…a probe against a public endpoint']` had its second line — the sentence naming the cause — written as `[REDACTED]`; the email arrived unable to explain itself. The name half must now look like an HTTP field name (an RFC 7230 token), which keeps the `rawHeaders` protection intact (header names are always tokens) and stops sentences being mistaken for header values. The same pass renamed `hasSignatureHeader` — a key containing "signature", and therefore redacted *by its own name* — to `verificationOutcome`. No response shape, status code, metric or alert **trigger** changed: §13's *any invalid signature → immediate alert* still holds. Tests: five cases in `xpay-webhook.test.ts` (probe vs envelope; `type` alone is not enough; header values can never appear; array-valued and empty headers tolerated) and one in `logger-redaction.test.ts` pinning that a sentence array survives — 26 suites / **300** tests green, `tsc` clean | System |

| 2026-09-29 | **2.2l** | **Two live defects behind one symptom report: a captured 3DS payment ended in a process shutdown, and JazzCash could not create an intent at all.** **(1) The outage (§8.3):** a `P1008` / `DriverAdapterError: SocketTimeout` on the stranded-intent sweep's *opening* `findMany` rejected outside the per-item `try`, became an **unhandled rejection**, and `server.ts` began a graceful shutdown while a card payment was in flight — the sweep whose job is to *find* stranded payments was the thing that stranded them. Both halves are fixed **in the sweep rather than in the caller**: `containSweepFailure` wraps every exported pass (logged, counted in `xpay.reconcile.errors`, **resolved**, never retried into the outage) and `jobs/index.ts` registers every job through `runDetached`, so a bare `void job()` can no longer turn a rejected background task into a process-level rejection. Pinned by the new `tests/unit/xpay-sweep-containment.test.ts`. **(2) JazzCash (§2.7, §6.14):** the registry sent `jazzcash-wallet` as `payment_method_types` — a value from the **hosted-checkout** vocabulary that `POST /payment/intent` rejects with *"payment_method_types" must be one of [card, bank, token]* — and because that 400 contains the substring "method" it mapped to `PROVIDER_METHOD_NOT_ENABLED`, so the provider's refusal of **our** value reached the customer as *"that payment method is not available right now"*. A value-by-value probe (`scripts/probe-xpay-methods.ts`, kept in the repo — it was `_tmp-`-prefixed during the incident and promoted afterwards) established the real enum; `apiValue` is now `XPayIntentMethodType or null`, JazzCash resolves to **`bank`** (a wallet rail on a bank-type intent — the element still restricts the customer to JazzCash via `paymentMethods: ['jazzcash']`), and a method whose value has never been established is `null` and refused locally as `PAYMENT_GATEWAY_MISCONFIGURED` with a COD fallback and an alert instead of a customer-facing "unavailable". Also fixed in the same pass: winston's `RejectionHandler` calls `logger.log(info)` with **one** argument, which the logger's redaction wrapper rewrote into a two-argument call — so every unhandled rejection was printed as `[winston] Unknown logger level`, losing its level and its shape in the one line an outage has to be diagnosed from. | System |

| 2026-09-29 | **2.2m** | **A failed wallet payment that nothing on our side would admit to: `pi_status` said "try again" while the money verdict said `FAILED`.** Live JazzCash, 2026-09-29: the notification carried `status: requires_payment_method` **and** `transaction_details.status: FAILED` with `gateway: jazzcash-wallet`, `status_code_from_bank: '156'` and *"The CNIC and mobile number you provided do not match or the provided mobile number does not have a JazzCash Wallet."* — a definitively dead payment, reported as **still live**, because `requires_payment_method` is also exactly what a genuinely in-progress attempt reads. The customer saw *"still confirming"* forever (`hasLiveAttempt: true`, `canRetry: false`, no failure to settle on), and the recorded `failureCode` — when a path recorded one at all — was the PI status itself, a string that names nothing anyone can act on. **The two XPay statuses answer different questions:** `pi_status` is the state of the *container* the customer may reuse, `transaction_details.status` is the verdict on *this attempt's money*, and on bank/wallet rails they disagree by design. New **§6.15** makes `deriveIntentVerdict` (`xpay.mapper.ts`) the **single** authority for "did this attempt fail?", shared by the webhook dispatcher, the retrieve/`?refresh=1` path and the sweeps, so three paths can no longer disagree about one PaymentIntent. Precedence: `pi_status: succeeded` wins outright (a stale transaction failure can never block fulfilment — A1); a transaction failure is decisive **only** on `requires_payment_method`, `requires_action` or an absent status, so it can never be read out of a payload that also claims money is committed — `requires_capture` is deliberately excluded; otherwise the PI status decides exactly as before; a **present-but-unknown** PI status still acts on nothing (D1 counted), while an absent one no longer blocks a transaction-declared failure (that verdict is the provider's own; `unrecognisedPiStatus` carries the vocabulary-moved signal); and a transaction verdict **never promotes** — fulfilment still requires `pi_status: succeeded`. The reason the customer is shown is now **curated, not mirrored**: `classifyProviderFailure` returns `XPAY_FAILURE_CODE` — `JAZZCASH_DETAILS_MISMATCH` (bank `156`, or CNIC/mobile wording) first, then `JAZZCASH_FAILED`, `TIMED_OUT`, `DECLINED` (`05`/`51`/decline wording), `AUTH_FAILED`, else `PAYMENT_FAILED` — with an **enum-only** detail string `pi=<x> txn=<y> gateway=<g> bank=<n>`, because that column is served to a browser: the acquirer's sentence is classified against, logged, and kept on the attempt's `lastWebhookPayload`, never stored on a served row and never returned (§8.3b rule 1, §7.7). Three consequences make the fix hold end to end: **§5.2/§9.1** `buildStatusView` treats a terminal Payment as *not a live attempt*, so the panel gets `canRetry: true` and a failure code to render instead of an endless spinner, and `assertNoConflictingAttempt` returns on a **recorded** failure without spending a retrieve — while attempts carrying no failure still reconcile, so the A6/C2 double-charge window is unchanged; **§8.3/§5.2** `reconcileAttemptWithXPay` classifies and returns `failureCode`/`failureMessage`/`transactionDetails`, so a retrieve of the same failed wallet attempt (which also answers `requires_payment_method`) settles it through the shared `markIntentFailed` handler, and `syntheticPayloadFromRetrieve` now carries `transaction_details` so a sweep- or refresh-discovered failure is recorded with **the same** reason a webhook-reported one gets. Frontend change-log **2.2c** adds the three new codes to the panel's classifier (and `AUTHENTICATION_FAILED`) — without a case of its own `JAZZCASH_DETAILS_MISMATCH` would have been answered with the general JazzCash copy, losing the only sentence that tells the customer what to check. Tests: new `tests/unit/xpay-failure-verdict.test.ts` (**18** cases — precedence, classification, and that the detail never contains provider prose), `xpay-fulfilment.db.test.ts` **+5** (the live notification through the dispatcher, the status view offering the retry, the guard, a live attempt with no verdict, and a retrieve-shaped payload), `xpay-intent-guards.db.test.ts` **+3** (retrieve classification and `?refresh=1`, driven through the injectable transport), frontend `xpay-messages` **+2** (32 cases). **14 XPay suites / 204 tests green**, `tsc` clean; the one pre-existing DB expectation that pinned `failureCode = 'requires_payment_method'` now pins the classified code. | System |
| 2026-09-30 | **2.2n** | **Two open security questions closed by one DevTools session: the element is iframe-isolated (PCI scope = SAQ-A-EP, observed), and the CSP allow-list is now known (`script-src`+`frame-src` = `https://js.xstak.com`).** **(1) B7 / M27 / G-5 (§7.9):** the spec had called this the *highest-value unknown* since §3.1 — the docs say "secure iframe" while `confirmPayment()` receives an `encryptionKey`, and the two statements imply materially different PCI obligations. Observed in staging across two real checkouts: the card fields live inside a **cross-origin iframe** (`https://js.xstak.com/v5/core-stage/index.html`, stable on both runs); the card POST (`…/public/v1/payment/intent/confirm`) is issued **from the iframe** (`Referer: https://js.xstak.com/`) with `number`/`cvc`/`exp_month`/`exp_year`/`cardholder_name` in **ciphertext**; and the only requests reaching our origin are Next server actions carrying `orderId`/`paymentIntentId`/`guestEmail` — no PAN, CVC or expiry in any header or body. **Conclusion: SAQ-A-EP, established by observation rather than assumed**, so §7.9's escalation branch (every third-party script becomes CDE surface) is **not** triggered; the CSP remains mandatory because SAQ-A-EP requires one, which is why §7.8's sequencing is unchanged apart from the capture step being done. **(2) Q4 / FE-Q1 (§7.4 frontend):** the SDK script and the element iframe share **one** origin, `https://js.xstak.com`, so our policy needs `script-src` + `frame-src` and nothing else for XPay. **A correction came out of the same evidence:** the element's calls to `xstak-pay-stg.xstak.com` originate *inside* the iframe and are governed by the iframe's own policy, so that host does **not** belong in our `connect-src` (§7.8's row said it did). Still open, and recorded rather than glossed: whether a **3-D Secure challenge** adds another frame origin (check during M2/M4 — **answered the same day in 2.2o**), and the **production** host names (`-stg` / `v5/core-stage/` are stage-specific). The CSP itself — named constants, report-only first, zero violations on a full staging run (FE-12) — is now the last frontend security item | System |
| 2026-09-30 | **2.2o** | **The 3DS2 challenge read off the DOM: what it forbids us to harden, and one page-structure invariant it depends on.** The sandbox **3DS2 Challenge** card rendered the OTP step as a **full-viewport overlay the SDK injects into our DOM** (`#3ds-popup-main__xpay-element`, `position: fixed; inset: 0; z-index: 2`, `data-dom-node="#xpay-element"`) around a boxed iframe (`#3ds-iframe__xpay-element`, 40 % × 75 %) that is **`srcdoc`-based rather than `src`-based** — its document is an inline form POSTing a `creq` field to `https://mtf.gateway.mastercard.com/acs/mastercard/v2/prompt`, plus an inline script that submits it. Consequences recorded in §7.8/§7.9: **(1)** `frame-src` needs **no** extra entry — a `srcdoc` frame has no third-party URL, it inherits the embedder's origin, which is exactly what lets the SDK build the challenge; **(2)** `form-action` must stay **unset** — a `srcdoc` document **inherits our CSP**, so the challenge's cross-origin POST is governed by *our* `form-action`, which means the conventional `form-action 'self'` hardening would break every 3DS2 challenge, and pinning a single ACS host is unsafe because the ACS is chosen **per issuer** (`https:` at most); **(3)** `script-src` must keep **`'unsafe-inline'`** — the auto-submit is an inline script inside the provider-generated srcdoc document and cannot carry a nonce we inject, so a nonce/hash-only policy would silently block the OTP. For the scope nothing changes: the OTP travels **browser → ACS directly**, never through our origin or backend (G-5's SAQ-A-EP finding stands). Also recorded: the overlay stacks at `z-index: 2`, and our markup around the element carries **no `z-index`/stacking context** (verified), which is why the challenge cannot be hidden behind our own UI — do not change that without re-checking the step | System |
| 2026-09-30 | **2.2p** | **The production environment is pinned from the vendor's own guide — and the CSP that §7.8 sequenced is implemented.** The official **XPay Go-Live Guide** (`XPAY_GO_LIVE_GUIDE.md`, PostEx docs) settles the last open item: production **API base `https://xstak-pay.xstak.com`** (stage: `xstak-pay-stg.xstak.com`) and production **Web SDK `https://js.xstak.com/v5/xpay.js`** (stage: the stage artefact) — **the same origin in both environments**, so the policy has no production variant and §7.8's `connect-src` reasoning is untouched (the API host is called from inside the element iframe, never by our document). `.env.example` already carries the matching pair (`XPAY_LIVE_API_BASE_URL`, `XPAY_SDK_URL`), which also closes the **G-10** ambiguity about the SDK URL default. The same day the frontend shipped the policy itself — `lib/csp.ts` plus one `proxy.ts` header, sent as **`Content-Security-Policy-Report-Only`** with `CSP_ENFORCE=true` to enforce (frontend change-log **2.2f**, frontend test record **Suite M** — 8 guard cases) — and with it one finding this spec's §7.8 row now records: the card iframe declares `allow="publickey-credentials-get *"`, so we deliberately send **no** `Permissions-Policy` header, because one that omits that feature would silently disable passkeys inside the payment frame. Customer-facing copy (Terms & Conditions, Privacy Policy, About) now states plainly that card data is collected by XPay and never reaches our systems. | System |


---

## Approval

- [ ] Product Owner
- [ ] Tech Lead
- [ ] Security Review
- [ ] QA Lead
- [ ] XPay support confirmations received (Q1–Q5 minimum)
