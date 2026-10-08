# 044 - XPay production rollout (dark launch, then go-live)

**Status**: Runbook - not yet executed
**Related**: `041-xpay-payment-gateway.md`, `042-observability-infrastructure.md`, `043-monitoring-expansion.md`
**Scope**: backend (HF Space) + frontend (Vercel) + Neon production DB

Two phases:

* **Phase 1 - Dark launch.** Ship the whole XPay codebase to production with `XPAY_ENABLED=false`.
  Customers see Cash on Delivery / Bank Transfer only. Nothing talks to XPay.
* **Phase 2 - Go-live.** When live credentials arrive, swap them in and flip the switch. No code change,
  no schema change, no rebuild of the backend (a Space restart only).

---

## 0. Pre-flight - fix these BEFORE touching git

| # | Item | Why |
|---|---|---|
| 0.1 | **Rotate the Hugging Face token stored in the `space` git remote URL** (`git remote -v` in ibd-backend prints it in plaintext). Create a new token at HF -> Settings -> Access Tokens (write scope), then `git remote set-url space https://huggingface.co/spaces/ibd-landhi/ibd-backend` and let a credential helper store the token. | The token sits in `.git/config` in clear text and has now appeared in terminal output. Treat it as exposed. |
| 0.2 | Both repos are on branch `041-xpay-payment-gateway` with many **uncommitted** files (backend ~106, frontend ~77). Review `git status`, commit in logical chunks. Do **not** use co-author trailers (project rule). | A merge only carries committed work. |
| 0.3 | `monitoring/` and `.env` are gitignored - confirm with `git status` that no secret file is staged. | Secrets must never reach GitHub or the Space repo. |
| 0.4 | Run `npm run type-check`, `npm run lint`, `npm test` in the backend and `npm run build` in the frontend. | A broken build on `main` auto-deploys to HF and Vercel. |
| 0.5 | Make sure a production-mode run works with the switch off - see section 2. | This is the exact state that ships. |

---

## 1. Local verification with the switch OFF

Backend `.env`: `XPAY_ENABLED=false`. Frontend: production build, not `next dev`.

```bash
# backend
npm run build && npm start

# frontend
npm run build && npm start
```

Checklist:

- [ ] `GET /api/v1/payments/xpay/config` reports XPay unavailable.
- [ ] Checkout shows **only** COD and Bank Transfer. No XPay card form, no XPay script loaded (DevTools -> Network).
- [ ] A COD order completes end to end. Confirmation email arrives.
- [ ] A Bank Transfer order completes end to end, including proof upload.
- [ ] `POST /api/v1/payments/xpay/intent` is rejected (do not rely on the UI alone).
- [ ] Backend log has no `CRITICAL CONFIGURATION ERROR` at boot even with XPay credentials blank.
- [ ] `XPAY_ENABLED=false` with staging keys still present in `.env` behaves identically (staging keys must never be reachable).

---

## 2. Database migration (before pushing code)

Order matters: **schema first, code second.** The new code expects the XPay tables/columns; the old code
tolerates the extra ones.

Migrations present in the repo: `0_baseline`, `20260914020628_bank_transfer_payments_and_draft_orders`,
`20260914115723_add_payment_email_types`, `20260918211244_add_order_payment_collected_at`,
`20260919005215_add_wishlist_items`, `20260924010000_xpay_payment_gateway`.

1. **Snapshot first.** In Neon, create a branch of the production database (this is your rollback point).
   Name it e.g. `pre-xpay-2026-10-xx`.
2. Inspect what production already has (use the **direct**, non-pooled connection string):

   ```bash
   DIRECT_URL="<prod direct url>" DATABASE_URL="<prod direct url>" npx prisma migrate status
   ```

3. Interpret the result:
   * "Database schema is up to date" -> nothing to do.
   * Lists pending migrations -> continue to step 4.
   * "No migration table / drift detected" -> production was created with `db push` or by hand. **Stop.**
     Baseline it with `prisma migrate resolve --applied 0_baseline` (and any other already-present
     migration) so Prisma does not try to recreate existing tables, then re-run `migrate status`.
4. Apply (never `migrate dev` or `db push` against production):

   ```bash
   DIRECT_URL="<prod direct url>" DATABASE_URL="<prod direct url>" npx prisma migrate deploy
   ```

5. Verify: `migrate status` is clean, and the XPay tables exist (check in Neon console or `prisma studio`).

> The Dockerfile does **not** run migrations on start. Migrations are always a manual step, run from your
> machine, as above. Remember this for every future schema change.

Spec 043 adds no schema (its inventory gauge is a raw read query), so there is nothing extra to migrate.

---

## 3. Set production secrets (before the push)

### 3.1 Hugging Face Space -> Settings -> Variables and secrets

Use **secrets** for anything sensitive. The Space only restarts on a change, it does not rebuild.

| Variable | Phase 1 value | Notes |
|---|---|---|
| `NODE_ENV` | `production` | |
| `DATABASE_URL` / `DIRECT_URL` | prod Neon pooled / direct | |
| `FRONTEND_URL` | your Vercel production origin | CORS and cookies depend on it |
| `XPAY_ENABLED` | **`false`** | the kill switch |
| `XPAY_MODE` | `test` (leave) | irrelevant while disabled; changed in phase 2 |
| `XPAY_*` credentials | leave **empty** | do not put staging keys in production at all |
| `METRICS_TOKEN` | fresh `openssl rand -hex 32` | not the local one (spec 042 section 10) |
| `OPS_DIGEST_ENABLED` | `false` | until Grafana Cloud exists |
| `JOBS_ENABLED` | `true` | `ibd_job_*` heartbeat starts reporting |
| JWT / CSRF / cookie / Brevo / Cloudinary / Turnstile / admin vars | as in your current prod env | |

Leaving the staging keys out is deliberate: with the switch off they are unused, and if someone flips
`XPAY_ENABLED=true` by mistake the boot check fails loudly (missing credentials) instead of quietly
taking sandbox payments in production.

### 3.2 Vercel -> Project -> Environment Variables (Production)

| Variable | Phase 1 value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://ibd-landhi-ibd-backend.hf.space/api/v1` (match how the app currently builds it) |
| `NEXT_PUBLIC_XPAY_MODE` | **leave unset** - allows both XPay hosts in the CSP, the proven default |
| everything else | unchanged |

`NEXT_PUBLIC_*` variables are baked in at **build** time, so changing one later needs a Vercel redeploy.

---

## 4. Merge and push

```bash
# in EACH repo (ibd-backend, then ibd-frontend)
git checkout main
git pull origin main
git merge 041-xpay-payment-gateway     # resolve conflicts, rerun tests/build
git push origin main                    # GitHub (+ Vercel build for the frontend)
git push space main                     # backend only: triggers the HF Space rebuild
```

Order: **migration done -> backend push -> wait for the Space to be healthy -> frontend push.**
If the frontend ships first it may call backend routes that do not exist yet.

Verify after the backend build finishes (Space -> Logs shows "Running"):

```bash
curl -s -o /dev/null -w 'health:  %{http_code}\n' https://ibd-landhi-ibd-backend.hf.space/api/v1/health     # 200
curl -s -o /dev/null -w 'metrics: %{http_code}\n' https://ibd-landhi-ibd-backend.hf.space/metrics           # 404 (no token)
curl -s -o /dev/null -w 'metrics: %{http_code}\n' -H "Authorization: Bearer $METRICS_TOKEN" \
     https://ibd-landhi-ibd-backend.hf.space/metrics                                                         # 200
curl -s https://ibd-landhi-ibd-backend.hf.space/api/v1/payments/xpay/config                                  # XPay unavailable
```

Then on the live storefront: place one real COD order and one Bank Transfer order, confirm emails, and
confirm no XPay option is shown.

**Rollback (phase 1):** Vercel -> Deployments -> promote the previous one; for the Space, `git revert` +
`git push space main` (or restore the Neon branch if data was affected - it should not be, the migration is
additive).

---

## 5. Phase 1.5 - Monitoring (optional, in parallel, zero customer impact)

Follow `042` sections 4-6 once the Space is live. With XPay off the `xpay_*` payment rules stay quiet; the
scrape, runtime, job, HTTP, inventory and funnel rules (043) already earn their keep. Also add the
UptimeRobot check on `/api/v1/health`.

---

## 6. Phase 2 - Go-live when live credentials arrive

### 6.1 Prepare (no customer impact)

1. Get from XPay: live API base URL, live secret key, live publishable key, API signature secret, **webhook**
   secret, account id, SDK URL. Confirm each one is a *live* artefact (keys look like `xpay_..._live_...`,
   host has no `-stg`). The backend refuses to start if the signals disagree with `XPAY_MODE`.
2. In the XPay dashboard, register the webhook URL for the live account:
   `https://ibd-landhi-ibd-backend.hf.space/api/v1/webhooks/xpay`
   and copy the live webhook secret. (Staging and live webhook secrets are different.)
3. Verify the live account's allowed domain / origin includes your production storefront.
4. Pick a quiet window. Have a way to make one small real purchase and refund it.
5. Neon: create a fresh branch snapshot.

### 6.2 Flip (in this order)

1. **Space secrets** - replace the XPay values with the live ones, and set both together:
   `XPAY_MODE=live`, `XPAY_API_BASE_URL`, `XPAY_API_KEY`, `XPAY_PUBLIC_KEY`, `XPAY_API_SIGNATURE_SECRET`,
   `XPAY_API_WEBHOOK_SECRET`, `XPAY_ACCOUNT_ID`, `XPAY_SDK_URL`, **keep `XPAY_ENABLED=false`**.
   Wait for the Space to restart; confirm it boots cleanly and `/payments/xpay/config` still reports disabled.
2. **Vercel** - set `NEXT_PUBLIC_XPAY_MODE=live`, redeploy the frontend. (Backend `XPAY_MODE` and this value
   must match; the CSP then allows only the live XPay host.)
3. **Smoke test with the switch still off**: storefront unchanged, COD/Bank Transfer fine.
4. **Space secret** - set `XPAY_ENABLED=true`. Space restarts.
5. Immediately verify `GET /api/v1/payments/xpay/config` returns the live public key and the XPay option
   appears at checkout.

### 6.3 Live smoke test (do this yourself, before announcing)

- [ ] Place a small real order with the XPay option; payment succeeds, order becomes paid, email arrives.
- [ ] Webhook delivery shows as received in the XPay dashboard and in the Space logs.
- [ ] A declined/failed card shows a sensible message and the order is not marked paid.
- [ ] Refund/void the test order in XPay; reconcile as your process requires.
- [ ] Browser console has no CSP violations on the payment step.
- [ ] `xpay_breaker_state` is 0 and `xpay_webhook_dead_letter_backlog` is 0 in `/metrics`.

If any item fails: **set `XPAY_ENABLED=false` again** (30 seconds, no deploy) and investigate.

### 6.4 After go-live

- Watch the first 24 hours: Grafana `xpay_*` panels, the 03:00 reconcile report email, Space logs.
- Keep `OPS_DIGEST_ENABLED=false` until Grafana Cloud is connected and `042` section 7 (digest basic auth)
  is implemented; otherwise it will email "monitoring unreachable".
- Update `041-xpay-payment-gateway.md` and `DOCUMENTATION.md` with the go-live date.

---

## 7. Kill switch cheat-sheet

| Situation | Action | Customer effect |
|---|---|---|
| XPay outage / incident | `XPAY_ENABLED=false` on the Space | XPay option disappears, COD/Bank Transfer keep working |
| Wrong keys suspected | `XPAY_ENABLED=false`, fix secrets, flip back | same |
| Need to go back to sandbox | `XPAY_MODE=test` + staging keys + `NEXT_PUBLIC_XPAY_MODE=test` + Vercel redeploy | do this on a non-production deployment, never on the customer-facing one |

Existing in-flight XPay orders keep being reconciled by the background jobs even while the switch is off;
verify this in the reconcile job before relying on it during a real incident.

## 8. Things that commonly go wrong

1. **Frontend/backend mode mismatch** (`NEXT_PUBLIC_XPAY_MODE` vs `XPAY_MODE`) - payment page blocked by CSP.
2. **Test and live artefacts mixed** (staging webhook secret, live API key) - "Invalid credentials" or
   `invalid signature` webhooks. Replace the *whole* set.
3. **Webhook not registered on the live account** - orders stay `PROCESSING` until the sweep reconciles them.
4. **Migration skipped** - app boots, XPay order creation fails with a Prisma error.
5. **Pushing frontend before backend** - frontend calls routes the old backend lacks.
6. **Space sleeping** - first request after idle is slow; Grafana Cloud's 60 s scrape or an UptimeRobot ping
   normally keeps it awake (spec 042 section 2).
