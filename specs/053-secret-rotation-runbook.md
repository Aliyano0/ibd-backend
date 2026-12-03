# 053 — Secret rotation runbook

Spec: [053-api-security-hardening.md](./053-api-security-hardening.md) §8 · Progress: [053-Progress.md](./053-Progress.md)

**Names only.** Never paste a value into a ticket, chat, log or commit. This file is committed, so it stays names-only
and the values live only where the table says.

## 0. Ground rules

1. Rotate **one secret at a time**, verify, and wait for a quiet period before the next. A failed rotation is much easier
   to read when only one thing changed.
2. Keep the old value until the new one is verified, except where the provider revokes it on creation.
3. Set the value in **every** place the table lists before restarting. A half-rotated pair (backend new, storefront old)
   fails closed in `enforce` mode.
4. After the change: restart the Space (it re-reads its variables), redeploy the storefront if a `NEXT_PUBLIC_*` value
   changed, and run the check in the last column.
5. Record the rotation date in `053-Progress.md`, not the value.
6. `.env` files stay untracked; `gitleaks` runs in CI. If a value ever reached a commit, treat it as burned and rotate it,
   not just delete it.

## 1. Where each secret lives

| Place | What it holds | How it is read |
|---|---|---|
| Hugging Face Space → Settings → Variables and secrets | the backend's runtime values | the container's environment at boot |
| Vercel → Project → Settings → Environment Variables | the storefront's runtime values | `process.env` at build and runtime |
| GitHub → Settings → Secrets and variables → Actions | `HF_TOKEN`, `PROD_DATABASE_DIRECT_URL`, `INTERNAL_API_HMAC_SECRET`, `METRICS_TOKEN` | `.github/workflows/*.yml` |
| Neon console | database roles and passwords | the connection strings above |
| Provider dashboards | Brevo, Cloudinary, Google, XPay, Cloudflare | provider-side keys that the backend copies |
| A developer's local `.env` | development only | `npm run dev`; never production |

## 2. Rotation matrix

### Backend — signing and sessions

| Secret | Set where | What breaks while it is wrong | Steps | Check |
|---|---|---|---|---|
| `JWT_SECRET` | Space | Access tokens fail verification (`401 TOKEN_INVALID`); the person logs in again. Refresh tokens use a different secret, so sessions are not all lost | Generate ≥ 32 random chars → update Space → restart | Log in; `GET /auth/me` with the new token |
| `JWT_REFRESH_SECRET` | Space | Every refresh token fails: everyone is signed out and must log in again. Access tokens live until they expire (15 min) | Update Space → restart | Log in, wait, refresh, then log out |
| `CSRF_SECRET` | Space | Boot **fails** if missing or shorter than 32 chars. With a new value, outstanding CSRF tokens fail verification until the storefront fetches a new pair | Update Space → restart | `GET /csrf-token`, then submit one public form |
| `INTERNAL_API_HMAC_SECRET` | Space **and** Vercel | In `enforce`, every storefront call gets `403 INVALID_INTERNAL_SIGNATURE`; in `log`, failures are logged but calls pass | Two-step, below | No new signature failures in the Space logs; a product page loads |
| `INTERNAL_API_HMAC_SECRET_PREVIOUS` | Space | Only used during a rotation; a wrong value just fails to verify the old signature | Two-step, below | Old and new calls both succeed during the window |
| `IP_HASH_SECRET` | Space | Nothing functional: log and abuse-record hashes change. In production with signing on, a **missing** value stops boot | Update Space → restart | Logs still show a hash, not an address |
| `RECEIPT_TOKEN_SECRET` | Space | Outstanding signed receipt URLs stop verifying; new ones are issued on demand. `JWT_SECRET` is the fallback when unset | Update Space → restart | Admin opens a bank-transfer receipt |
| `METRICS_TOKEN` | Space **and** GitHub | The scrape job gets `404`; an unset token turns the route off (fail closed) | Update Space and the GitHub secret together | `GET /metrics` with the bearer returns 200 |
| `STOREFRONT_REVALIDATE_SECRET` | Space **and** Vercel | The API's call that clears the storefront's catalogue cache when a sale starts or ends is refused (`401`). Nothing breaks: the storefront clears its cache on its own timer (up to a day) and hides an ended sale in the browser; a starting sale just shows later | Generate ≥ 32 random chars → set the same value on the Space and on Vercel → restart and redeploy. Brief mismatch is harmless (see "What breaks") | At the next sale boundary the Space logs show no "Storefront refused the cache-clearing call" |
| `STOREFRONT_REVALIDATE_URL` (not a secret) | Space | No call is made (logged as "not configured") | Set to the storefront's canonical https origin → restart | Same as above |

**Two-step rotation for the signed channel** (`INTERNAL_API_HMAC_SECRET`):

1. Backend: set `INTERNAL_API_HMAC_SECRET` to the new value and `INTERNAL_API_HMAC_SECRET_PREVIOUS` to the old one.
   Restart.
2. Storefront (Vercel): set `INTERNAL_API_HMAC_SECRET` to the new value. Redeploy.
3. Watch the Space logs until no `INVALID_INTERNAL_SIGNATURE` lines appear (at least one full traffic cycle).
4. Backend: remove `INTERNAL_API_HMAC_SECRET_PREVIOUS`. Restart.

### Backend — providers

| Secret | Set where | What breaks while it is wrong | Steps | Check |
|---|---|---|---|---|
| `DATABASE_URL` (pooled) | Space | The API cannot reach Postgres; every data route fails | Create a new role password in Neon → update **both** URLs → restart | `/health` reports the database up |
| `DIRECT_URL` (unpooled) | Space | Migrations fail; runtime prefers `DATABASE_URL`, so traffic may still work | Same as above | `npx prisma migrate status` from the deploy job |
| `PROD_DATABASE_DIRECT_URL` | GitHub secret | The deploy workflow cannot migrate production and stops before deploying | Update the GitHub secret after Neon | Run **Deploy production** and watch the migration step |
| `BREVO_API_KEY` | Space | Emails are logged and skipped; orders still save (email never blocks an order) | Create a new key in Brevo → update Space → restart | Place a test order and confirm the receipt email |
| `BREVO_WEBHOOK_SECRET` | Space **and** Brevo dashboard | Brevo events are rejected **fail closed**; delivery/bounce tracking stops | Update both sides in the same window → restart | Brevo sends a test event; the Space logs it as accepted |
| `EMAIL_USER`, `EMAIL_PASSWORD`, `EMAIL_HOST` | Space | The SMTP fallback cannot send; same non-blocking behaviour as Brevo | Rotate at the mail provider → update Space → restart | Send a test email through the fallback path |
| `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Space **and** Cloudinary | Uploads, receipt renames and tmp cleanup fail; already-stored images keep serving | Create a new key pair in Cloudinary → update Space → restart | Upload a product image; open a bank-transfer receipt |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Space **and** Google Cloud console | Google sign-in answers "Google OAuth is not configured" / fails the token exchange. Password login still works | Create a new OAuth client secret → update Space → restart | Complete one Google sign-in |
| `XPAY_API_KEY`, `XPAY_PUBLIC_KEY` | Space **and** XPay merchant portal | Payment intents fail; the breaker opens and checkout shows "try again later" | Coordinate with XPay; rotate in the portal → update Space → restart | One low-value staging checkout, then confirm the webhook |
| `XPAY_API_SIGNATURE_SECRET` | Space **and** XPay merchant portal | Our signed calls are rejected; payments stop | Same window as the API key | A successful intent call in the logs |
| `XPAY_API_WEBHOOK_SECRET` (older alias `XPAY_WEBHOOK_HMAC_SECRET`) | Space **and** XPay merchant portal | Webhooks are rejected; payments arrive only through the reconciliation sweep (slower, still recovered) | Update both sides → restart | A test webhook verifies; the sweep logs show no new unverified events |

### Storefront — Vercel

| Secret | Set where | What breaks while it is wrong | Steps | Check |
|---|---|---|---|---|
| `AUTH_SECRET` | Vercel | Every session cookie fails to decrypt: all customers are signed out and must log in again | Generate ≥ 32 random chars → update Vercel → redeploy | Sign in, open the account page, sign out |
| `INTERNAL_API_HMAC_SECRET` | Vercel | In `enforce`, every server action gets `403 INVALID_INTERNAL_SIGNATURE` | Two-step, above | A product page, a cart update and a checkout load |
| `STOREFRONT_REVALIDATE_SECRET` | Vercel | Requests from the API to `/api/revalidate-catalog` are refused (`401`); see the backend row above | Same value as the Space → redeploy | Same as above |
| `AUTH_URL` (not a secret) | Vercel | Session and callback URLs point at the wrong host; sign-in loops | Set to the canonical https origin → redeploy | Sign in and return to the same host |
| `NEXT_PUBLIC_API_URL` (not a secret) | Vercel | The browser calls the wrong API host | Update → redeploy (it is inlined at build time) | Network tab shows the expected API origin |

### Deploy and future keys

| Secret | Set where | What breaks while it is wrong | Steps | Check |
|---|---|---|---|---|
| `HF_TOKEN` | GitHub secret **and** the owner's `space` git remote | The deploy workflow cannot push to the Space. **The remote URL on the owner's machine contains this token** | Create a new write token in Hugging Face → update the GitHub secret → replace the remote with a credential-helper entry (never commit the URL) → verify a deploy | Run **Deploy production**; `git remote -v` must show no token |
| `TURNSTILE_SECRET_KEY` (bot check, deferred) | Space | With `BOT_CHECK_MODE=enforce`, protected forms fail; in `log`, failures are logged only | Create the Turnstile widget → copy the secret → update Space → restart | Submit one protected form in `log`, then `enforce` |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (bot check, deferred) | Vercel | The widget does not render, so no token is sent; `enforce` rejects the form | Create the site key → update Vercel → redeploy | The widget renders and solves on each listed form |

## 3. Order of operations for a full rotation

1. Database role password (Neon) → `DATABASE_URL`, `DIRECT_URL`, `PROD_DATABASE_DIRECT_URL`; verify `/health` and a deploy.
2. `JWT_REFRESH_SECRET` and `JWT_SECRET` in one window, then `CSRF_SECRET`; expect everyone to sign in again.
3. `INTERNAL_API_HMAC_SECRET` two-step; watch the logs for a full cycle before removing `_PREVIOUS`.
4. `IP_HASH_SECRET`, `RECEIPT_TOKEN_SECRET`, `METRICS_TOKEN`.
5. Provider keys: Brevo, email, Cloudinary, Google, XPay (one at a time, each with its check).
6. Storefront `AUTH_SECRET`, then `HF_TOKEN`.
7. Turnstile only when the bot-check phase is started.

## 4. Rollback

- Keep the previous value in a password manager for the length of the verification window. Reverting is: set the old
  value back, restart, re-run the check.
- `INTERNAL_API_HMAC_SECRET` is the only secret with a built-in overlap: keep `_PREVIOUS` set until both sides are on the
  new value. For every other secret the rollback is the old value on both sides at once.
- If a secret is believed leaked, rotate first and investigate second: the old value must be treated as public even if it
  was never seen in use.
