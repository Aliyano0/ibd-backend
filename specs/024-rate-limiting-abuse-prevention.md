# Spec 024: Rate Limiting & Abuse Prevention (Backend)

**Status**: Proposed — awaiting approval (no code written for this spec yet)
**Created**: 2026-09-17
**Updated**: 2026-09-17
**Backend Spec**: 024
**Frontend Spec**: No new frontend spec required for the limiters themselves. **Phase 0 is a
companion change that touches `ibd-frontend`** (client-IP propagation) — see §Phase 0.
**Priority**: High (security, mail-credit and Cloudinary cost control)
**Related Specs**: 008 (bot protection), 012 (admin order notifications), 014 (guest checkout
backend), 023 (online transfer payment API) + 039 (frontend), 039-Progress.md (audit origin)

---

## Overview

The project currently runs **9 rate limiters** covering authentication and the guest /
bank-transfer surface. An abuse audit performed while implementing spec 039 identified
**8 endpoint groups that remain unthrottled**, plus two design weaknesses that undermine the
limiters already in place.

This spec closes those gaps. Two of the audit findings are **not** simple "add a limiter"
tasks and are called out explicitly:

1. **Phase 0 (critical)** — in the deployed topology the backend never sees the customer's IP,
   so every existing per-IP limiter behaves as a *site-wide* cap. Adding more per-IP limiters
   without fixing this would make the problem worse, not better.
   **Adopted solution: Option C** — propagate the real client IP *and* key on identity
   wherever an identity exists. Both halves are in scope (see §Adopted solution — Option C).
2. **Audit items 1 & 2 are already partly covered** by `authRateLimiter`; the recommendation
   there is *tightening* (dedicated, stricter limiters), not first-time coverage. The original
   audit table listed them as "unthrottled" — corrected in §Corrected audit findings.

---

## Origin

This spec formalises the abuse-audit table recorded in
`ibd-frontend/specs/039-Progress.md` (entry *"2026-09-17 — Receipt error heading made
error-aware + global API rate limiter applied"*), which was deliberately left **implemented =
global limiter only; suggestions = not implemented, awaiting approval**.

The audit followed the spec-039 fix where legacy limiters answered with a plain string
(`text/html`), causing raw JS parser text to surface in the receipt-upload UI. That fix
established the standard 429 envelope
(`{ success, message, error: { code: 'RATE_LIMIT_EXCEEDED', details: { retryAfter } } }`)
and mounted `apiRateLimiter` globally at `src/app.ts:87`.

---

## Current state (verified against source, 2026-09-17)

### Limiter inventory — 9 limiters

| # | Limiter | File | Window | Max | Notes |
|---|---|---|---|---|---|
| 1 | `registerRateLimiter` | `middleware/rateLimit.middleware.ts` | 1 h | 3 | `RATE_LIMITS.REGISTER` |
| 2 | `authRateLimiter` | `middleware/rateLimit.middleware.ts` | 15 min | 5 | `RATE_LIMITS.AUTH` |
| 3 | `apiRateLimiter` | `middleware/rateLimit.middleware.ts` | 1 min | 100 | **mounted globally** at `app.ts:87`; `skipSuccessfulRequests: true` → only failures counted |
| 4 | `guestOrderTrackingLimiter` | `middleware/rateLimiter.ts` | 15 min | 5 | |
| 5 | `guestOrderCreationLimiter` | `middleware/rateLimiter.ts` | 24 h | 10 | skipped when `req.user` |
| 6 | `receiptUploadLimiter` | `middleware/rateLimiter.ts` | 1 h | 10 | |
| 7 | `receiptReUploadLimiter` | `middleware/rateLimiter.ts` | 1 h | 5 | |
| 8 | `draftOrderLimiter` | `middleware/rateLimiter.ts` | 1 h | 5 | |
| 9 | `promoValidationLimiter` | `routes/promoCode.routes.ts` (inline) | 15 min | 10 | **still replies `text/html`** — not migrated to the envelope |

### Coverage map — limited routes

`POST /auth/register` · `POST /auth/login` · `POST /auth/resend-verification` ·
`POST /auth/request-password-reset` · `POST /auth/forgot-password` ·
`POST /orders` (guest) · `POST /orders/track` · `POST /orders/draft` ·
`POST /orders/:orderId/receipt` · `POST /payment/receipts` ·
`POST /promo-codes/validate` · **all** `/api/v1/*` (global, failures only)

### Unthrottled — the 8 audit items

| # | Endpoint | Risk (from audit) | Verified current middleware chain |
|---|---|---|---|
| 1 | `POST /auth/forgot-password`, `POST /auth/request-password-reset` | Email bombing a third party — highest impact (mail credits + domain reputation) | `authRateLimiter`, `validateBody` — **already limited at 5/15 min** |
| 2 | `POST /auth/resend-verification` | Email bombing | `authRateLimiter`, `validateBody` — **already limited at 5/15 min** |
| 3 | `POST /reviews`, `PUT /reviews/:reviewId` | Review spam — 1-per-product is enforced, but a user can mass-review *every* product | `authenticate`, `validateBody` — **none** |
| 4 | `POST /orders/:orderId/cancel` | Repeated cancel attempts | `authenticate`, `validateBody` — **none** |
| 5 | `PUT /user/password`, `PUT /user/profile` | Credential-change brute force / profile churn | `authenticate`, `validateBody` — **none** |
| 6 | `GET /orders/:orderId/receipt/thumbnail` | Signed-URL generation churn (Cloudinary cost) | `optionalAuthenticate` — **none** |
| 7 | `POST /webhooks/brevo` | Unauthenticated public POST (signature-verified only) — cheap DoS vector | `handleBrevoWebhook` — **none** |
| 8 | `GET /products`, `GET /categories` (+ `featured`, `new-arrivals`, `slug/*`) | Full-catalogue scraping | only the global failure-based limiter |

### Additional findings (not in the original audit — flagged for approval)

Surfaced while verifying item 5 and its siblings. Same class of risk, same reuse of existing
helpers, so they are proposed together — **approval required before implementation**:

| # | Endpoint | Risk | Suggested cap |
|---|---|---|---|
| A1 | `POST /auth/change-password` | Authenticated credential change — sibling of `PUT /user/password`, currently unthrottled | 10 / 15 min |
| A2 | `POST /auth/reset-password` | Reset-token brute force (the token is the only secret) | 10 / 15 min |
| A3 | `POST /auth/verify-email` | Verification-token brute force | 10 / 15 min |
| A4 | `POST /auth/refresh` | Refresh-token churn / brute force | 60 / 15 min |
| A5 | `POST /cart/items`, `PUT /cart/items/:cartItemId` | Cart churn (cheap write amplification) | 60 / 15 min |
| A6 | `POST /user/addresses`, `PUT /user/addresses/:addressId` | Address churn | 20 / 15 min |

Not proposed: `GET /admin/*` (admin-gated, low blast radius) and `GET /orders/:orderId`
(ownership-checked on every call).

---

## ⚠️ Critical finding — per-IP limits are not per-user in the deployed topology

**This must be resolved before (or together with) the new limiters.**
**Adopted solution: Option C** (real client IP propagation **+** identity keying) — detailed
in §Adopted solution — Option C below.

Verified 2026-09-17: the frontend **never forwards the client IP** to the backend.

- `lib/api-client.ts` sends only `Content-Type` and (when authenticated) `Authorization`.
- A repo-wide search for `forwarded` / `real-ip` / `cf-connecting-ip` across
  `ibd-frontend/app` and `ibd-frontend/lib` returns **only CSRF-related comments** — no IP
  propagation anywhere.
- Client-side→backend calls were removed precisely because the deployment target
  (Hugging Face free tier) does not let headers pass; all backend traffic now goes
  **browser → Next.js server action → backend**.
- The backend runs `app.set('trust proxy', 1)` (`src/app.ts:38`), so `req.ip` resolves to the
  **immediate hop's** address — i.e. the Next.js server (or its egress NAT pool), not the
  customer.

**Consequence today** — every per-IP limiter is effectively a *shared, site-wide* quota:

| Limiter | Stated cap | Effective production behaviour |
|---|---|---|
| `authRateLimiter` (login) | 5 / 15 min per IP | 5 logins per 15 min **for the whole site** |
| `registerRateLimiter` | 3 / hour per IP | 3 registrations per hour **site-wide** |
| `guestOrderCreationLimiter` | 10 / 24 h per IP | 10 guest orders per day **site-wide** |
| `receiptUploadLimiter` | 10 / hour per IP | 10 receipt uploads per hour **site-wide** |
| `draftOrderLimiter` | 5 / hour per IP | 5 draft saves per hour **site-wide** |
| `guestOrderTrackingLimiter` | 5 / 15 min per IP | 5 guest tracking lookups per 15 min **site-wide** |

This did not surface during testing because local/dev traffic is a single user against a
local backend. It is a **latent production incident**: a normal day's traffic would trip the
login and guest-order caps and lock out unrelated customers.

It also means the *new* limiters in this spec (e.g. 60/min on the receipt thumbnail) would be
far too blunt if keyed on the frontend server's IP.

### Adopted solution — Option C (A + B together)

**Decision (2026-09-17, Product Owner): implement Option C.** Both halves are in scope for
this spec. The identity half (previously Option B) is **no longer deferred** — it has been
moved out of §Future work and into Phase 0, because it is the only control that addresses
distributed credential abuse.

#### Part A — propagate the real client IP
*Covers: guest checkout, public reads, unauthenticated writes.*

1. A Next.js server-action helper reads the inbound request headers via `headers()` from
   `next/headers`, takes the **first** `x-forwarded-for` entry (fallback `x-real-ip`), and
   forwards it as a dedicated **`x-client-ip`** header on the backend call.
2. It is set **server-side only** (server action → backend). The browser never supplies it,
   so a customer cannot forge another user's key.
3. Backend `clientIpKeyGenerator` honours `x-client-ip` **only when the direct peer matches
   the `TRUSTED_PROXY_IPS` allowlist**; otherwise the header is ignored and it falls back to
   `req.ip`, with IPv6 normalised to /64 (per `express-rate-limit` v8 guidance).
4. Result: every per-IP limiter — the existing 9 and all new ones — becomes genuinely
   per-customer instead of a site-wide quota.

#### Part B — key on identity wherever an identity exists
*Covers: credential abuse, authenticated write abuse.*

Different threat model: an attacker on a botnet has effectively unlimited IPs, so per-IP
limits cannot stop **distributed credential stuffing or token brute force against one
account**. Where the request carries an identity, key on the identity instead:

| Route class | Identity available | Key |
|---|---|---|
| Authenticated routes (`/user/*`, `/reviews`, `/orders/:orderId/cancel`, cart writes, …) | `req.user.id` (after `authenticate`) | `user:<userId>` |
| Credential routes (`/auth/login`, `/auth/forgot-password`, `/auth/request-password-reset`, `/auth/resend-verification`, `/auth/reset-password`, `/auth/verify-email`) | `req.body.email` — no session yet | `email:<sha256(normalised email)>` |
| Guest / public routes (checkout, `/orders/track`, draft orders, receipt upload, catalogue reads, webhook) | none | `ip:<client ip>` (Part A) |

Rules:

- **One shared `identityKeyGenerator`** composes the key as `<kind>:<value>` so a single
  limiter instance covers all three cases and counter namespaces cannot collide.
- The email is `trim()`ed + lowercased before hashing, and **the SHA-256 hash is stored rather
  than the raw address** — limiter memory never holds PII. The value is untrusted input, so it
  is length-capped before hashing.
- **Dual keying for credential routes**: chain **two** limiter instances — one IP-keyed
  (Part A) and one identity-keyed (Part B). Either alone is insufficient: the IP key misses a
  botnet, the identity key misses a single-IP attacker cycling many accounts.
- **Middleware ordering requirement**: identity-keyed limiters must be registered **after**
  `authenticate` / `optionalAuthenticate` in the route chain, or `req.user` is not yet
  populated. `req.body` is available earlier (the body parser runs at app level), so
  email-keyed limiters may sit before `validateBody`.
  *Note:* the existing `guestOrderCreationLimiter` currently sits **before**
  `optionalAuthenticate`; it must move after it to gain identity keying.
- Part B is **backend-only** — no frontend change.

Part A is the `ibd-frontend` companion change (hence the note in the header); Part B is
backend-only. Together they satisfy the acceptance criterion *"caps are per-customer in
production, not per-frontend-server"*.

---

## Scope

**In scope**: the 8 audit items, the **Option C prerequisites** (Phase 0A client-IP
propagation + Phase 0B identity keying), the `promoValidationLimiter` envelope alignment,
and (subject to approval) the A1–A6 findings.

**Out of scope**: the Redis store migration, Turnstile/bot-protection changes (spec 008),
progressive challenges, trip alerting, and any change to authentication or business logic —
this spec adds limiters only and alters no auth flow.

---

## Corrected audit findings

Two rows of the original audit table were inaccurate and are corrected here so the
implementation does not duplicate working coverage:

| # | Original claim | Verified reality | Action |
|---|---|---|---|
| 1 | `forgot-password` / `request-password-reset` — "unthrottled" | Both are behind `authRateLimiter` (5 / 15 min) | **Tighten**: add a dedicated `passwordResetEmailLimiter` at 3 / hour (email sends are the cost driver, so the window should be longer than the generic auth window) |
| 2 | `resend-verification` — "unthrottled" | Behind `authRateLimiter` (5 / 15 min) | **Tighten**: dedicated `verificationEmailLimiter` at 3 / hour |

Rows 3–8 are accurate as reported: no limiter of any kind.

Note that `POST /auth/forgot-password` and `POST /auth/request-password-reset` are two
routes; confirm at implementation time whether both are still mounted (the frontend only
calls one) and apply the same limiter to whichever remain, so the cap cannot be bypassed
by switching endpoints.

---

## Phase 0 — Option C prerequisites (blocking)

**Do not ship the new limiters without this.** See the critical finding above: every per-IP
limiter is currently a site-wide quota because `req.ip` is the Next.js server. Phase 0
implements **both halves of Option C** (0A = Part A, 0B = Part B).

### Phase 0A — Propagate the real client IP (Option C, part A)

#### Frontend (`ibd-frontend`)

- Add a helper (e.g. `lib/client-ip.ts`) that reads the inbound request headers via
  `headers()` from `next/headers`, taking the **first** entry of `x-forwarded-for`
  (falling back to `x-real-ip`), and returns `undefined` when neither is present.
- Forward it as a dedicated header — **`x-client-ip`** — on every server-action call to
  the backend. Do this centrally in `lib/api-client.ts` so all actions inherit it, plus
  the two raw-`fetch` paths that bypass the client (`app/actions/payment.ts` receipt
  upload/re-upload, `app/actions/csrf.ts` if applicable).
- The header is set **server-side** (server action → backend), never from the browser,
  so a client cannot forge it.

#### Backend

- Add a shared `clientIpKeyGenerator(req)` used by **all** per-IP limiters (new and
  existing), replacing the default key:
  1. If the direct peer is the trusted frontend/proxy and `x-client-ip` is a valid IP →
     use it.
  2. Otherwise → fall back to `req.ip` (normalises IPv6 to /64 per the
     `express-rate-limit` v8 guidance).
- Trust is configured via an env allowlist (e.g. `TRUSTED_PROXY_IPS`), **not** by
  blindly trusting the header — an unauthenticated caller hitting the backend directly
  must not be able to spoof another user's key.
- Keep `app.set('trust proxy', 1)` as-is; the key generator supersedes its effect for
  limiter keys.

#### Verification for Phase 0A

- Two simultaneous sessions from different public IPs must **not** consume each other's
  quota (the current failure mode).
- A direct request to the backend with a hand-crafted `x-client-ip` from an untrusted
  peer must be keyed by its real peer IP.

### Phase 0B — Identity-keyed limiters (Option C, part B)

Backend-only. Per §Adopted solution — Option C, Part B.

1. Add the shared `identityKeyGenerator` to `middleware/rateLimiter.ts`, returning
   `user:<id>` → `email:<sha256(normalised)>` → `ip:<client ip>` in that precedence order.
2. **Move `guestOrderCreationLimiter` after `optionalAuthenticate`** in
   `routes/order.routes.ts` so `req.user` is populated when the key is computed. Keep its
   existing `skip` behaviour.
3. **Dual-key the credential routes** (`/auth/login`, `/auth/forgot-password`,
   `/auth/request-password-reset`, `/auth/resend-verification`, plus the new
   `reset-password` / `verify-email` / `change-password` limiters from Phase 5): chain one
   IP-keyed instance **and** one identity-keyed instance on each route.
4. Switch the **authenticated** limiters (`/reviews`, `/orders/:orderId/cancel`,
   `/user/password`, `/user/profile`, cart + address writes) to `identityKeyGenerator` —
   they run after `authenticate`, so `req.user.id` is available.
5. Leave the guest/public limiters (checkout, `/orders/track`, draft, receipt upload,
   catalogue reads, webhook) on `clientIpKeyGenerator` — that is their correct key.

#### Verification for Phase 0B

- Two authenticated users on the **same** IP must have independent counters.
- One account hammered from **many** IPs must be blocked by the identity key (the
  scenario per-IP limiting cannot catch).
- One IP cycling **many** accounts must still be blocked by the IP key (dual keying).
- Email normalisation: `"  USER@Example.com "` keys identically to `"user@example.com"`.
- Limiter keys contain no raw email address (hash only).

---

## Implementation phases

### Phase 1 — Envelope alignment + shared key generators (0.5 day)

1. Export `rateLimitBody()` from `middleware/rateLimiter.ts` and use it in the inline
   `promoValidationLimiter` (`routes/promoCode.routes.ts`) — its 429 currently replies
   `text/html`, so the frontend cannot read `retryAfter`. **No `max`/`windowMs` change.**
2. Land **both** Option C key generators (Phase 0A `clientIpKeyGenerator` + Phase 0B
   `identityKeyGenerator`) and switch the 9 existing limiters to the correct one. See
   §Phase 0 for which limiter gets which key.

### Phase 2 — Email-send tightening (0.5 day)

| Limiter | Routes | Window | Max |
|---|---|---|---|
| `passwordResetEmailLimiter` | `POST /auth/forgot-password`, `POST /auth/request-password-reset` | 1 h | 3 |
| `verificationEmailLimiter` | `POST /auth/resend-verification` | 1 h | 3 |

### Phase 3 — Content abuse limiters (1 day)

| Limiter | Routes | Window | Max | Key (Option C) |
|---|---|---|---|---|
| `reviewWriteLimiter` | `POST /reviews`, `PUT /reviews/:reviewId` | 1 h | 10 | `identityKeyGenerator` → `user:<id>` |
| `orderCancelLimiter` | `POST /orders/:orderId/cancel` | 1 h | 10 | `identityKeyGenerator` → `user:<id>` |
| `credentialChangeLimiter` | `PUT /user/password`, `PUT /user/profile` | 15 min | 10 | `identityKeyGenerator` → `user:<id>` |
| `receiptThumbnailLimiter` | `GET /orders/:orderId/receipt/thumbnail` | 1 min | 60 | `identityKeyGenerator` → `user:<id>` for auth, else `ip:<client ip>` |

All four run after `authenticate` / `optionalAuthenticate`, so the identity key is available
without reordering.

### Phase 4 — Public-surface limiters (1 day)

| Limiter | Routes | Window | Max | Notes |
|---|---|---|---|---|
| `webhookLimiter` | `POST /webhooks/brevo` | 1 min | 60 | must **not** drop legitimate Brevo retries — verify the provider's retry/backoff behaviour before enabling, and keep the signature check as the primary control. Key: `ip:<client ip>` (no identity on a webhook) |
| `catalogueReadLimiter` | `GET /products`, `GET /categories`, `/products/featured`, `/products/new-arrivals`, `/categories/tree-view`, slug variants | 1 min | 300 | counts **all** requests (not failures only) — this is the point of the limiter; confirm it does not trip normal browsing (a product listing page can issue several calls). Key: `ip:<client ip>` |

### Phase 5 — A1–A6 (only if approved) (0.5 day)

Apply the caps in §Additional findings using the shared helpers. Reuse
`credentialChangeLimiter` for A1–A3 where the threat model matches; add
`refreshTokenLimiter` (A4), `cartWriteLimiter` (A5), `addressWriteLimiter` (A6).

**Option C keying**: A1–A4 are credential routes → **dual-key** (IP + email/identity, per
Phase 0B). A5–A6 run after `authenticate` → single `identityKeyGenerator` key (`user:<id>`).

---

## Acceptance criteria

- [ ] Every limiter replies with the standard envelope
      (`{ success: false, message, error: { code: 'RATE_LIMIT_EXCEEDED', details: { retryAfter } } }`)
      and a `Retry-After` header
- [ ] `Retry-After` is parseable by the frontend (`getRateLimitMessage`) for every limiter
- [ ] Phase 0A verified: two different client IPs do not share a quota; a forged
      `x-client-ip` from an untrusted peer is ignored
- [ ] Phase 0B verified: identity-keyed counters are per-account, not per-IP — one account
      hammered from many IPs is blocked, and one IP cycling many accounts is still blocked
      (dual keying on credential routes)
- [ ] Credential routes carry **two** chained limiters (IP-keyed + identity-keyed)
- [ ] Limiter keys contain no raw email address (SHA-256 only)
- [ ] Identity-keyed limiters are registered after `authenticate` / `optionalAuthenticate`;
      `guestOrderCreationLimiter` has been moved after `optionalAuthenticate`
- [ ] No legitimate flow regresses: full guest bank-transfer checkout, registered
      checkout, login, registration, promo validation, order tracking, review submission
- [ ] Caps are per-customer in production, not per-frontend-server
- [ ] Existing caps unchanged except where this spec explicitly tightens them (items 1–2)
- [ ] Runtime smoke test per limiter (compiled `dist`, N+1 requests) confirming
      `429` + JSON + `Retry-After`

---

## Testing checklist

### Functional
- [ ] 429 body parses as JSON for all new limiters
- [ ] Frontend shows the friendly message + retry window (no raw parser text) for each
- [ ] Limit resets after the window elapses
- [ ] `skipSuccessfulRequests` behaviour preserved where configured
- [ ] Admin routes unaffected (not limited by this spec)

### Abuse scenarios
- [ ] Password-reset endpoint hammered → blocked after 3/hour
- [ ] Resend-verification hammered → blocked after 3/hour
- [ ] Mass review submission across many products → blocked after 10/hour
- [ ] Repeated order-cancel attempts → blocked after 10/hour
- [ ] Profile/password churn → blocked after 10/15 min
- [ ] Receipt thumbnail looped → blocked after 60/min
- [ ] Webhook flooded → blocked after 60/min, **and** a normal Brevo delivery still succeeds
- [ ] Catalogue crawl → blocked after 300/min, **and** normal browsing is unaffected

### Topology (Phase 0)
- [ ] Two clients behind different IPs, same window → independent counters
- [ ] Direct backend request with spoofed `x-client-ip` → keyed by real peer IP
- [ ] Missing `x-forwarded-for` (local dev) → graceful fallback, no crash

### Edge cases
- [ ] IPv6 client → key normalised to /64
- [ ] Proxied request chain with multiple `x-forwarded-for` hops → first (client) entry used
- [ ] Rate-limited response during checkout does not corrupt cart/checkout state
- [ ] Server restart resets counters (known in-memory limitation — see §Future work)

---

## Files to change

### Backend
| File | Change |
|---|---|
| `src/middleware/rateLimiter.ts` | export `rateLimitBody`; add **`clientIpKeyGenerator` + `identityKeyGenerator`** (Option C); add new limiters (email, content, public surface, A1–A6) |
| `src/middleware/rateLimit.middleware.ts` | switch existing limiters to the correct Option C key generator; **dual-key** `authRateLimiter` (IP + identity) |
| `src/utils/constants.ts` | new `RATE_LIMITS.*` entries (single source of truth for windows/max) |
| `src/routes/auth.routes.ts` | attach email limiters; **dual-key** the credential routes |
| `src/routes/review.routes.ts` | attach `reviewWriteLimiter` (identity-keyed) |
| `src/routes/order.routes.ts` | attach `orderCancelLimiter` (identity-keyed); **move `guestOrderCreationLimiter` after `optionalAuthenticate`** |
| `src/routes/user.routes.ts` | attach `credentialChangeLimiter` (identity-keyed) |
| `src/routes/payment.routes.ts` | attach `receiptThumbnailLimiter` (identity → IP fallback) |
| `src/routes/webhook.routes.ts` | attach `webhookLimiter` (IP-keyed) |
| `src/routes/product.routes.ts` | attach `catalogueReadLimiter` (IP-keyed) |
| `src/routes/promoCode.routes.ts` | use `rateLimitBody` in the inline limiter |
| `.env.example` | document `TRUSTED_PROXY_IPS` |

### Frontend (Phase 0A only)
| File | Change |
|---|---|
| `lib/client-ip.ts` | **new** — read `x-forwarded-for` / `x-real-ip` server-side |
| `lib/api-client.ts` | forward `x-client-ip` on all backend calls |
| `app/actions/payment.ts` | forward `x-client-ip` on the two raw-fetch receipt paths |
| `app/actions/csrf.ts` | forward `x-client-ip` if its backend GET is limited |

---

## Risks & mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Phase 0 skipped → new per-IP limits are site-wide | Legitimate customers blocked | Phase 0 is **blocking**; verify with two-IP test before enabling Phase 2+ |
| `webhookLimiter` drops Brevo retries | Lost delivery/bounce events | Confirm provider retry semantics first; keep signature verification primary; cap generous (60/min) |
| `catalogueReadLimiter` trips normal browsing | Storefront breakage | 300/min is ~10× a heavy session; monitor before tightening |
| `x-client-ip` spoofed | Limit bypass | Trust allowlist (`TRUSTED_PROXY_IPS`); ignore the header from untrusted peers |
| In-memory store resets on restart | Limits trivially bypassed by waiting for a deploy | Accepted for now — see §Future work |
| Review limiter blocks legitimate power users | Minor UX friction | 10/hour is well above normal usage; revisit if reported |

---

## Future work (not in this spec)

1. **Redis-backed limiter store** — limits survive restarts and are shared across
   instances. Requires `rate-limit-redis` + a Redis instance; the current in-memory
   store is per-process.
2. **Progressive responses** — CAPTCHA/Turnstile challenge instead of a hard 429 on the
   public write endpoints (ties into spec 008).
3. **Alerting** — emit a metric when a limiter trips repeatedly so an attack is visible
   rather than silent.

> **Moved into scope (2026-09-17)**: per-account/identity keying for credential endpoints
> was previously listed here as deferred. It is now **Option C / Phase 0B** and is a
> blocking prerequisite of this spec — see §Adopted solution — Option C.

---

## Sign-off

- [x] Audit table carried over from `039-Progress.md` (origin recorded)
- [x] Corrected findings 1–2 (already partly covered → tighten, not add)
- [x] Critical IP-propagation finding documented with a blocking Phase 0
- [x] **Option C adopted** (Phase 0A real-client-IP propagation + Phase 0B identity keying);
      identity keying moved out of §Future work into scope
- [x] A1–A6 surfaced as approval-gated extras
- [ ] Product Owner Approval
- [ ] Security Review Completed




