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

### Fix options

- **Option A — propagate the real client IP (recommended).** Server actions read the incoming
  request's `x-forwarded-for` (via `headers()` from `next/headers`) and send it as a dedicated
  header (e.g. `x-client-ip`) on the backend call. The backend limiter `keyGenerator` trusts
  that header **only** when the direct peer is the known frontend/proxy. Keeps every existing
  cap meaningful and makes the new ones per-user.
- **Option B — key on identity where one exists.** For authenticated routes use
  `req.user.id`; for the auth/email routes additionally key on the submitted email. Solves
  the *authenticated* half but not guest/checkout traffic.
- **Option C — both (recommended target state).** Option A immediately; Option B as a
  follow-up for the credential endpoints where the threat model is per-account
  (distributed credential stuffing from many IPs against one account).

Option A is a `ibd-frontend` change (hence the companion note in the header); the backend
side is a shared `keyGenerator` used by the new and existing limiters.

---

## Scope

**In scope**: the 8 audit items, the Phase 0 IP-propagation prerequisite, the
`promoValidationLimiter` envelope alignment, and (subject to approval) the A1–A6 findings.

**Out of scope**: Redis store migration, per-account/email keying beyond Phase 0
(see §Future work), Turnstile/bot-protection changes (spec 008), and any change to
authentication or business logic.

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

## Phase 0 — Propagate the real client IP (prerequisite, blocking)

**Do not ship the new limiters without this.** See the critical finding above: every
per-IP limiter is currently a site-wide quota because `req.ip` is the Next.js server.

### Frontend (`ibd-frontend`)

- Add a helper (e.g. `lib/client-ip.ts`) that reads the inbound request headers via
  `headers()` from `next/headers`, taking the **first** entry of `x-forwarded-for`
  (falling back to `x-real-ip`), and returns `undefined` when neither is present.
- Forward it as a dedicated header — **`x-client-ip`** — on every server-action call to
  the backend. Do this centrally in `lib/api-client.ts` so all actions inherit it, plus
  the two raw-`fetch` paths that bypass the client (`app/actions/payment.ts` receipt
  upload/re-upload, `app/actions/csrf.ts` if applicable).
- The header is set **server-side** (server action → backend), never from the browser,
  so a client cannot forge it.

### Backend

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

### Verification for Phase 0

- Two simultaneous sessions from different public IPs must **not** consume each other's
  quota (the current failure mode).
- A direct request to the backend with a hand-crafted `x-client-ip` from an untrusted
  peer must be keyed by its real peer IP.

---

## Implementation phases

### Phase 1 — Envelope alignment + shared key generator (0.5 day)

1. Export `rateLimitBody()` from `middleware/rateLimiter.ts` and use it in the inline
   `promoValidationLimiter` (`routes/promoCode.routes.ts`) — its 429 currently replies
   `text/html`, so the frontend cannot read `retryAfter`. **No `max`/`windowMs` change.**
2. Land `clientIpKeyGenerator` (Phase 0 backend half) and switch the 9 existing limiters
   to it.

### Phase 2 — Email-send tightening (0.5 day)

| Limiter | Routes | Window | Max |
|---|---|---|---|
| `passwordResetEmailLimiter` | `POST /auth/forgot-password`, `POST /auth/request-password-reset` | 1 h | 3 |
| `verificationEmailLimiter` | `POST /auth/resend-verification` | 1 h | 3 |

### Phase 3 — Content abuse limiters (1 day)

| Limiter | Routes | Window | Max |
|---|---|---|---|
| `reviewWriteLimiter` | `POST /reviews`, `PUT /reviews/:reviewId` | 1 h | 10 |
| `orderCancelLimiter` | `POST /orders/:orderId/cancel` | 1 h | 10 |
| `credentialChangeLimiter` | `PUT /user/password`, `PUT /user/profile` | 15 min | 10 |
| `receiptThumbnailLimiter` | `GET /orders/:orderId/receipt/thumbnail` | 1 min | 60 |

### Phase 4 — Public-surface limiters (1 day)

| Limiter | Routes | Window | Max | Notes |
|---|---|---|---|---|
| `webhookLimiter` | `POST /webhooks/brevo` | 1 min | 60 | must **not** drop legitimate Brevo retries — verify the provider's retry/backoff behaviour before enabling, and keep the signature check as the primary control |
| `catalogueReadLimiter` | `GET /products`, `GET /categories`, `/products/featured`, `/products/new-arrivals`, `/categories/tree-view`, slug variants | 1 min | 300 | counts **all** requests (not failures only) — this is the point of the limiter; confirm it does not trip normal browsing (a product listing page can issue several calls) |

### Phase 5 — A1–A6 (only if approved) (0.5 day)

Apply the caps in §Additional findings using the shared helpers. Reuse
`credentialChangeLimiter` for A1–A3 where the threat model matches; add
`refreshTokenLimiter` (A4), `cartWriteLimiter` (A5), `addressWriteLimiter` (A6).

---

## Acceptance criteria

- [ ] Every limiter replies with the standard envelope
      (`{ success: false, message, error: { code: 'RATE_LIMIT_EXCEEDED', details: { retryAfter } } }`)
      and a `Retry-After` header
- [ ] `Retry-After` is parseable by the frontend (`getRateLimitMessage`) for every limiter
- [ ] Phase 0 verified: two different client IPs do not share a quota; a forged
      `x-client-ip` from an untrusted peer is ignored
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
| `src/middleware/rateLimiter.ts` | export `rateLimitBody`; add `clientIpKeyGenerator`; add new limiters (email, content, public surface, A1–A6) |
| `src/middleware/rateLimit.middleware.ts` | switch existing limiters to `clientIpKeyGenerator` |
| `src/utils/constants.ts` | new `RATE_LIMITS.*` entries (single source of truth for windows/max) |
| `src/routes/auth.routes.ts` | attach email limiters |
| `src/routes/review.routes.ts` | attach `reviewWriteLimiter` |
| `src/routes/order.routes.ts` | attach `orderCancelLimiter` |
| `src/routes/user.routes.ts` | attach `credentialChangeLimiter` |
| `src/routes/payment.routes.ts` | attach `receiptThumbnailLimiter` |
| `src/routes/webhook.routes.ts` | attach `webhookLimiter` |
| `src/routes/product.routes.ts` | attach `catalogueReadLimiter` |
| `src/routes/promoCode.routes.ts` | use `rateLimitBody` in the inline limiter |
| `.env.example` | document `TRUSTED_PROXY_IPS` |

### Frontend (Phase 0 only)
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
2. **Per-account keying for credential endpoints** — key `authRateLimiter` on the
   submitted email (in addition to IP) so distributed credential stuffing from many IPs
   against one account is caught. This is Option B/C from the critical finding.
3. **Progressive responses** — CAPTCHA/Turnstile challenge instead of a hard 429 on the
   public write endpoints (ties into spec 008).
4. **Alerting** — emit a metric when a limiter trips repeatedly so an attack is visible
   rather than silent.

---

## Sign-off

- [x] Audit table carried over from `039-Progress.md` (origin recorded)
- [x] Corrected findings 1–2 (already partly covered → tighten, not add)
- [x] Critical IP-propagation finding documented with a blocking Phase 0
- [x] A1–A6 surfaced as approval-gated extras
- [ ] Product Owner Approval
- [ ] Security Review Completed




