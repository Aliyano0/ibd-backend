# Environment variables & secrets — spec 041 §13 monitoring

Everything that has to be **set**, **matched** or **pasted** for the monitoring stack, the alert
emails and the daily digest to work. Companion to [`README.md`](./README.md) in this directory.

**The rule this file exists to enforce:** a value that is a secret lives in **exactly one file that
git ignores**, and every other file *references* it. Nothing here is a copy that can drift silently —
where two places must hold the same value, this file says so and gives you the check.

Legend: 🟢 set in this checkout · 🟡 optional, defaults are fine · 🔴 **you must add this**

---

## 1. Application variables — `ibd-backend/.env` (template: `.env.example`)

Read by the API process. The digest, the D5 report and the alert mail all run inside it.

| Variable | State | Default if unset | What it does · who reads it |
|---|---|---|---|
| `METRICS_TOKEN` | 🟢 set (32-byte hex) | none — the route answers **404** | Bearer token for `GET /metrics`. Read by `src/routes/metrics.routes.ts`. **Must equal `monitoring/secrets/metrics_token`** (see §5) |
| `PROMETHEUS_URL` | 🟡 | `http://localhost:9090` | Where the digest reads alerts/queries from. Read by `src/jobs/ops-digest.job.ts`. In production: the monitoring host |
| `OPS_DIGEST_ENABLED` | 🟡 | **`false` — opt-in since 2026-09-26** | Set to `true` to send the 03:05 digest. It must be **enabled explicitly**, because the digest reports the state of Prometheus and the monitoring stack is **parked** (spec changelog 2.2g): with the old enabled-by-default behaviour, an unwired deployment would email "Prometheus unreachable" every morning. Re-wiring it is this one variable |
| `OPS_DIGEST_RECIPIENTS` | 🟡 | falls back to `ADMIN_EMAIL` | Comma-separated recipients of the digest. In production: an ops mailbox, not one person's inbox |
| `OPS_DIGEST_BASE_URL` | 🔴 for phone reading | `http://localhost` | Base for the digest's links; `:3001`/`:9090`/`:9093` are appended. Set it to the machine's LAN address (e.g. `http://192.168.0.109`) — on a phone, `localhost` is *the phone* |
| `ADMIN_EMAIL` | 🟢 `iqbalbookdepot06@gmail.com` | none — alerts log an error and do not send | Fallback recipient for ops alerts, the digest **and** the D5 report (read by `src/services/ops-alert.service.ts`) |
| `JOBS_ENABLED` | 🟢 `true` | enabled | Master switch for the in-process cron jobs. `false` means **no digest and no D5 report at all** |
| `XPAY_RECONCILE_REPORT_ENABLED` | 🟡 | `true` | The D5 money report the `XPayReconcileReportMissing` alert watches |
| `XPAY_RECONCILE_REPORT_RECIPIENTS` | 🟡 | falls back to `ADMIN_EMAIL` | D5 report recipients |
| `EMAIL_SERVICE` | 🟢 `brevo` | `nodemailer` | Which mailer the app uses. `brevo` needs `BREVO_API_KEY`; `nodemailer` needs `EMAIL_HOST` / `EMAIL_USER` / `EMAIL_PASSWORD` |
| `BREVO_API_KEY` | 🟢 set | none — no mail | The app's Brevo **HTTP API** key. **This is not the SMTP credential Alertmanager needs** (§3) |

Nothing else in `.env` is monitoring-specific: the XPay, database, JWT and CSRF variables are spec 041's
own subject matter, not this section's.

---

## 2. Compose variables — `monitoring/docker-compose.monitoring.yml`

Read by Docker Compose at `up` time, not by the app.

| Variable | State | Default | What it does |
|---|---|---|---|
| `GRAFANA_ADMIN_USER` | 🟡 | `admin` | Grafana login |
| `GRAFANA_ADMIN_PASSWORD` | 🔴 before exposure | `admin` | Grafana password. Change it before 3001 is reachable by anyone else |

Ports and timezone are **not** variables here: the ports are pinned in the compose file, and
`TZ: Asia/Karachi` is set on the Alertmanager service on purpose (it decides what "23:00–07:00" means
for quiet hours and how timestamps read in the email). Change it in the compose file if the operator
moves timezone — and change `location:` in `alertmanager.yml` to match.

---

## 3. Secret **files** — `monitoring/secrets/` (gitignored, mounted read-only)

| File | State | Contents | Read by |
|---|---|---|---|
| `metrics_token` | 🟢 set | The same value as `METRICS_TOKEN` | Prometheus: `credentials_file` in `prometheus.yml` |
| `smtp_password` | 🔴 **placeholder** | The **Brevo SMTP key** (Brevo → SMTP & API → SMTP → "SMTP key") | Alertmanager: `smtp_auth_password_file`. Note: *not* `BREVO_API_KEY` — Brevo's SMTP relay uses separate credentials |
| `discord_webhook_url` | ⚪ not present | Reserved for the deferred Discord channel; the `.gitignore` entry already exists | — (future: `discord_configs`) |

Each has a committed `*.example` twin with a placeholder and nothing else. The real files are in
`.gitignore`, so they cannot be committed by accident.

---

## 4. Values that **must** live in a config file (because the tool cannot read env)

These are the exceptions to "everything is a variable". Each one is a tool limitation, stated so nobody
hunts for a variable that will never exist.

| Value | File · where | Why not an env var | State |
|---|---|---|---|
| Brevo SMTP **login** | `monitoring/alertmanager/alertmanager.yml` → `global.smtp_auth_username` | Alertmanager has `smtp_auth_password_file` but **no** `smtp_auth_username_file` | 🔴 `CHANGE_ME_BREVO_SMTP_LOGIN` |
| Sender address | same file → `global.smtp_from` | Alertmanager does not expand `${VARS}` (verified: `promtool` rejects them) | 🟢 `noreply@iqbalbookdepot.com` (a verified Brevo sender) |
| Email recipient | same file → `receivers[].email_configs[].to` | Same: no env expansion, and there is no `to_file` | 🟢 `ADMIN_EMAIL`'s address |
| UI links in the alert email | `monitoring/alertmanager/templates/ops.tmpl` | Go templates cannot read the environment | 🟡 local defaults; edit when real addresses exist |
| Prometheus → Alertmanager target | `monitoring/prometheus/prometheus.yml` → `alerting.alertmanagers` | — | 🟢 `alertmanager:9093` |
| Scrape target | same file → the line marked `# TARGET_LINE` | Rewritten by `monitoring/scripts/point-prometheus-at-wsl.sh`; committed default is `host.docker.internal:5000` | 🟢 |

---

## 5. The one value that must exist twice: the scrape token

`METRICS_TOKEN` (app) and `monitoring/secrets/metrics_token` (scraper) are two files holding one secret.
If they drift, every scrape is a **404**, which Prometheus reports as `up = 0` — indistinguishable from
a downed app, which is precisely why this check exists:

```bash
cd ibd-backend
# no output = the two files match
diff <(tr -d '\r\n' < monitoring/secrets/metrics_token) \
     <(grep -E '^METRICS_TOKEN=' .env | cut -d= -f2- | tr -d '\r\n') && echo "token matches"
```

Functional confirmation (either tells you the truth regardless of the files):

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5000/metrics      # 404 = fails closed (no/wrong token)
curl -s 'http://localhost:9090/api/v1/query?query=up{job="ibd-backend"}'    # 1 = being scraped, 0 = not
```

## 6. What to add right now

| # | Add | Where exactly | Why |
|---|---|---|---|
| 1 | Brevo **SMTP key** | `monitoring/secrets/smtp_password` (replace the placeholder line) | Alertmanager's email delivery — Brevo → **SMTP & API → SMTP → "SMTP key"** |
| 2 | Brevo **SMTP login** | `monitoring/alertmanager/alertmanager.yml`, `global.smtp_auth_username`, replacing `CHANGE_ME_BREVO_SMTP_LOGIN` | same page, the "Login" field. Alertmanager has no `*_file` variant for a username |
| 3 | Digest links for a phone | `ibd-backend/.env` → `OPS_DIGEST_BASE_URL=http://192.168.0.109` | otherwise the digest's links point at `localhost`, which on a phone is the phone itself |
| 4 | (before exposing anything) Grafana password | `monitoring/docker-compose.monitoring.yml` → `GRAFANA_ADMIN_PASSWORD` | the default is `admin`/`admin` |

After 1–2, prove delivery instead of assuming it:

```bash
bash monitoring/scripts/test-alert.sh            # critical route → an email should arrive
bash monitoring/scripts/test-alert.sh warning    # warning route → silent during quiet hours by design
docker compose -f monitoring/docker-compose.monitoring.yml exec -T alertmanager \
  amtool check-config /etc/alertmanager/alertmanager.yml
```

If the email does not arrive, the log says why: `… err="535 5.7.8 Authentication failed"` means the
login/key pair is wrong or half-pasted — a *successful* SMTP handshake that Brevo refused, not a
networking problem.

## 7. Deliberately **not** needed

| Not needed | Why |
|---|---|
| `RESEND_API_KEY` (or any Resend value) | Resend is the planned later swap for Alertmanager's SMTP; nothing reads it today |
| Any Hugging Face bucket / token | The images are public on Docker Hub (see [`../../monitoring/ARCHITECTURE.md`](../../monitoring/ARCHITECTURE.md) §1) |
| `SENTRY_DSN` | Sentry is not integrated in either project |
| Grafana Cloud URL / token | No cloud scrape exists yet; the local stack is self-contained |
| Auth for the local UIs | 9090/9093/3001 are localhost-only by default; only Grafana has a login |
| A Discord webhook | Deferred; the seam and the `.gitignore` entry exist |

## 8. Rotation

| Secret | Steps | Then |
|---|---|---|
| `METRICS_TOKEN` | `openssl rand -hex 32` → write the same value to `ibd-backend/.env` and `monitoring/secrets/metrics_token` | restart the API; Prometheus picks it up on the next scrape (the file is read per scrape) → confirm `up = 1` |
| Brevo SMTP key | regenerate in Brevo → replace `monitoring/secrets/smtp_password` | `curl -X POST http://localhost:9093/-/reload` (Alertmanager reads the file when it loads its config) |
| Grafana admin password | change `GRAFANA_ADMIN_PASSWORD` in the compose file | `docker compose -f monitoring/docker-compose.monitoring.yml up -d grafana` |

## 9. What must never be committed

`ibd-backend/.env`, `monitoring/secrets/metrics_token`, `monitoring/secrets/smtp_password`,
`monitoring/secrets/discord_webhook_url` — all four are covered by `.gitignore`, and their committed
`*.example` twins contain placeholders only. The `smtp_auth_username` placeholder in
`alertmanager.yml` is deliberately a **non-secret string**: committing the config must not leak the
Brevo account's login.

Confirm the guard rather than trusting it:

```bash
git -C ibd-backend check-ignore -v monitoring/secrets/smtp_password   # must print the .gitignore rule
git -C ibd-backend status --short                                     # must never list .env or a real secret
```

