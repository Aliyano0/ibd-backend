# spec 041 §13 — monitoring, alerts and the daily digest

> ### ⚠️ SUPERSEDED IN PART by spec 042 (2026-10-01)
> The *Re-wiring* section at the bottom of this file describes the **opposite** migration — bringing the
> local Compose stack back to life on a host. We did the reverse: monitoring now runs on **Grafana Cloud's
> hosted Prometheus (Mimir)**, which scrapes the HF Space's `/metrics` endpoint directly. No Prometheus,
> Alertmanager or Grafana container runs anywhere, and no host is needed.
>
> **Current docs:** [`../specs/042-observability-infrastructure.md`](../specs/042-observability-infrastructure.md)
> and [`../../monitoring/CLOUD-MIGRATION.md`](../../monitoring/CLOUD-MIGRATION.md).
> This directory remains the **historical record** of the 25 rules, the notification design and the
> decision to park the stack — all still accurate as history.

**The map for this work.** Everything built for §13's consumer half (Prometheus, Alertmanager, Grafana,
the 25 rules, the notification policy) and its notification half (event emails, the daily digest),
plus the environment/secret reference.

| | |
|---|---|
| **Environment & secrets** | [`ENVIRONMENT.md`](./ENVIRONMENT.md) — every variable, which file it belongs in, what is still to be pasted |
| **How to run / verify the stack** | [`../../monitoring/README.md`](../../monitoring/README.md) |
| **Why it is built this way** | [`../../monitoring/ARCHITECTURE.md`](../../monitoring/ARCHITECTURE.md) — including §10, the production shape |
| **The spec itself** | [`../041-xpay-payment-gateway.md`](../041-xpay-payment-gateway.md) — §13, §13.1, changelog rows 2.2a–2.2g |
| **One-folder snapshot** | `bash bundle.sh` → `bundle/` (generated, gitignored — see the end of this file) |

## Where every file lives

This directory holds **documents, not copies**. The code and configuration stay at their canonical
paths, because each one is load-bearing for the build, the test runner or Docker's relative mounts —
`bundle.sh` produces a snapshot when you need everything in one folder (for review or a handover).

### The application (inside `src/**`, which `tsc` compiles)

| File | Role |
|---|---|
| `src/utils/metrics.ts` | The §13 series: counters, two histograms, and the **three gauges derived at scrape time** (`xpay_pending_older_than_2h`, `xpay_webhook_dead_letter_backlog`, `xpay_breaker_state`) |
| `src/routes/metrics.routes.ts` | `GET /metrics` — Prometheus text format behind a constant-time bearer token; **404** when the token is absent or wrong (fails closed) |
| `src/jobs/ops-digest.job.ts` | **The daily digest** (03:05 Asia/Karachi): firing *and* pending alerts, the three gauges, 24 h counters; reports an unreachable Prometheus as unreachable, never as zero |
| `src/jobs/index.ts` | Schedules it (`5 3 * * *`, five minutes after the D5 report so that report's own counter reads deterministically) |
| `src/services/ops-alert.service.ts` | **Family A** — the rare-event alerts that already existed (dead letter, invalid signature, env mismatch, out-of-order, breaker open); unchanged by this work |
| `src/services/email.service.ts` | The provider-agnostic mailer both families go through (Brevo today) |

### Repo-level tools (`scripts/`)

| File | Role |
|---|---|
| `scripts/send-ops-digest.ts` | Send the digest now instead of waiting for 03:05 |
| `scripts/send-xpay-reconcile-report.ts` | Send the D5 money report now (needs the DB; **cannot** clear `XPayReconcileReportMissing` — see its header) |
| `.gitattributes` | `*.sh text eol=lf` — added after a CRLF script broke under bash |

### Tests

| File | Role |
|---|---|
| `tests/unit/ops-digest.test.ts` | 18 tests: quiet day, firing vs pending, gauges, unreachable-Prometheus behaviour, HTML escaping, link configuration, and the three guard paths (explicit `false`, **unset** — it is opt-in now, and no recipient) |

### The monitoring stack (`monitoring/` — the deployable unit)

| File | Role |
|---|---|
| `docker-compose.monitoring.yml` | Prometheus `v3.6.0` (:9090) + Alertmanager `v0.34.1` (:9093, `TZ=Asia/Karachi`) + Grafana `12.3.0` (:3001) |
| `prometheus/prometheus.yml` | Two scrape jobs (self-scrape + `ibd-backend`), the bearer token file, the `alerting:` block, and the rewrite-marked `# TARGET_LINE` |
| `prometheus/alert-rules.yml` | **All 25 rules** with `severity` labels and an `investigate:` annotation each |
| `alertmanager/alertmanager.yml` | The notification policy: severity routes, repeat timing, quiet hours, one inhibit rule, both receivers, Brevo SMTP |
| `alertmanager/templates/ops.tmpl` | Email subject/HTML/text — renders that `investigate:` line, which the built-in template would discard |
| `grafana/dashboards/xpay-s13-overview.json` | 14 panels: standing conditions first, then rates |
| `grafana/provisioning/**` | Datasource (fixed `uid: prometheus`) + dashboard provider |
| `scripts/point-prometheus-at-wsl.sh` | Re-points the scrape target after a WSL restart (`--reset` restores the committed default) |
| `scripts/test-alert.sh` | Posts a self-resolving synthetic alert so delivery can be proven end to end |
| `secrets/` | `metrics_token` (gitignored, set) · `smtp_password` (gitignored, **placeholder**) · `*.example` twins |
| `README.md` · `ARCHITECTURE.md` | How to run · why, what it costs, and the production shape |

## Why these files are not *in* this directory

Each one is load-bearing where it is. This table is the reason the hub is documentation rather than a
copy — and the reason `bundle.sh` exists.

| If it moved here… | What breaks |
|---|---|
| `src/**` | `tsc` (`"include": ["src/**/*"]`), the build, every `@jobs/*` / `@services/*` path alias, jest's module mapping |
| `tests/**` | jest's roots and `testMatch`; the suites' relative imports |
| `scripts/*.ts` | the repo's own convention (`scripts/` already holds every ad-hoc tool) and the documented commands |
| `monitoring/**` | Docker Compose mounts (`./prometheus/prometheus.yml:…` resolve **against the compose file**), the `.gitignore` secret paths, `point-prometheus-at-wsl.sh`'s repo-root discovery, and ~10 documented `docker compose -f monitoring/…` commands across the spec, `DOCUMENTATION.md` and the progress trackers |
| `specs/041-xpay-payment-gateway.md` | it is the spec package the rest of the repo links to |

## Quick start

```bash
cd ibd-backend
docker compose -f monitoring/docker-compose.monitoring.yml up -d   # 1. the stack (3 containers)
npm run dev                                                        # 2. the API in WSL, :5000
wsl -d Ubuntu-22.04 -- bash monitoring/scripts/point-prometheus-at-wsl.sh   # 3. once per WSL restart
curl -s 'http://localhost:9090/api/v1/query?query=up{job="ibd-backend"}'    # 4. expect 1
```

UIs: **9090** Prometheus · **9093** Alertmanager · **3001** Grafana (`admin`/`admin`) ·
dashboard at `/d/xpay-s13`.

## What "working" looks like

| Check | Command | Expected |
|---|---|---|
| Stack | `docker compose -f monitoring/docker-compose.monitoring.yml ps` | three containers `healthy` |
| Scrape | `curl -s 'localhost:9090/api/v1/query?query=up{job="ibd-backend"}'` | `1` (`0` = app down **or** bad token — *Status → Targets* tells you which) |
| Rules | `… exec -T prometheus promtool check rules /etc/prometheus/alert-rules.yml` | `SUCCESS: 25 rules found` |
| Policy | `… exec -T alertmanager amtool check-config /etc/alertmanager/alertmanager.yml` | `SUCCESS` (route, 1 inhibit rule, 2 receivers, 1 template) |
| Routing | `… amtool config routes test --config.file=/etc/alertmanager/alertmanager.yml alertname=XPayAmountMismatch severity=critical` | `ops-email-critical` |
| Inhibition | Alertmanager UI / `curl -s localhost:9093/api/v2/alerts` | `XPayMetricsFamiliesMissing` shows **suppressed** while the scrape fails |
| Delivery | `bash monitoring/scripts/test-alert.sh` | an email arrives (after the credentials in `ENVIRONMENT.md` §6) |
| Digest | `npx tsx scripts/send-ops-digest.ts` | one email; never says "all clear" when Prometheus is unreachable |
| Tests | `npm test -- ops-digest` | 18 passed |

## Current state (2026-09-26) — ⚠️ PARKED

**Everything below was built and verified on a dev box, and is now unwired (spec 041 §2.2g).**

Why: the API deploys to **Hugging Face Spaces as a single container**. This stack is three
containers, so there is nowhere for it to run there, and the Digital Ocean host meant to carry it
does not exist yet. Rather than leave a stack that looks deployed but is not, it is parked intact —
`/monitoring/` is gitignored, `.dockerignore` excludes it, and the compose file opens with a
PARKED banner.

**What that changes in practice:**

| | |
|---|---|
| The containers | not running (`restart: unless-stopped` would otherwise resurrect them whenever Docker Desktop starts) |
| The daily digest | **silent** — `OPS_DIGEST_ENABLED` is now opt-in, so an unwired deployment sends no "Prometheus unreachable" email at 03:05. The cron entry stays in `src/jobs/index.ts` |
| The deploy | unaffected: `git push space main` cannot carry `/monitoring/`, and the image is built without it |
| The 25 rules, the policy, the dashboard, `ENVIRONMENT.md`, `test-alert.sh`, `bundle.sh` | **unchanged** — still the source of truth, ready for the day the stack is hosted |

**Verified before parking:** 3 containers healthy · 25 rules loaded · dashboard `xpay-s13` provisioned ·
severity routing and the inhibit rule proven with `amtool` · Prometheus listed Alertmanager as an active
receiver (0 dropped) · the digest delivered a real email through Brevo · the D5 report ran on demand
against the real database · 18 unit tests, `tsc` clean, `promtool`/`amtool` SUCCESS, both reloads 200.

## Re-wiring (the day the stack gets a host)

Estimated: ~10 minutes plus the two pasted credentials. Nothing in the code needs to change.

1. **Bring the stack up.** From `ibd-backend/`:
   `docker compose -f monitoring/docker-compose.monitoring.yml up -d`
2. **Real secrets** — copy each `*.example` twin and paste a value
   (`monitoring/secrets/metrics_token`, `smtp_password`, optionally `discord_webhook_url`).
   The token must be **byte-identical** to `METRICS_TOKEN` in the API's `.env`, or every scrape is a
   404 that looks exactly like a downed backend. Full list: [`ENVIRONMENT.md`](./ENVIRONMENT.md).
3. **Point Prometheus at the API.** Set the marked `# TARGET_LINE` in
   `monitoring/prometheus/prometheus.yml` to the address the API actually listens on. On a dev box
   that is the WSL distro's own IP, **not** `host.docker.internal` — see the note in
   `monitoring/README.md`; `monitoring/scripts/point-prometheus-at-wsl.sh` does the rewrite (run it
   once per WSL restart, since the address changes).
4. **Tell the API where Prometheus is** — `PROMETHEUS_URL` in `.env` (default
   `http://localhost:9090`; in a deployment it is the monitoring host).
5. **Turn the digest back on** — `OPS_DIGEST_ENABLED=true`. That is the only change needed for the
   03:05 email to resume; the schedule was left in place for exactly this reason.
6. **Verify** with the table in *What "working" looks like* above: `up{job="ibd-backend"} = 1`,
   `promtool` 25 rules, `amtool check-config`, then `bash monitoring/scripts/test-alert.sh` for a real
   email.
7. **Remote/cloud deployment** (when the host exists): the same `prometheus.yml` scrape block and the
   same `alert-rules.yml` apply, but the token lives in that host's secret store rather than
   `monitoring/secrets/`, and `METRICS_TOKEN` must be set in staging/prod — it is currently unset
   there, and no cloud scrape job exists. `monitoring/ARCHITECTURE.md` §10 is written for this shape.

**Still open after re-wiring:** the §13 thresholds are *authored, not validated* — they need real
traffic, which is what the first staging scrape provides. Discord and Sentry remain deferred; the
two-receiver seam and the gitignored secret path are already in place.

## One-folder snapshot: `bundle.sh`

```bash
bash specs/041-monitoring/bundle.sh                  # → specs/041-monitoring/bundle/<date>/
bash specs/041-monitoring/bundle.sh /tmp/handover    # → any destination
```

It copies the ~30 files listed in its manifest (application, tools, tests, the whole stack, the docs and
the spec) preserving their relative paths, writes a `MANIFEST.txt` with sizes, and **refuses to copy
real secrets** — only the `*.example` twins are in the manifest, and the script fails loudly if that ever
changes. The output is gitignored (`bundle/`): it is a snapshot, so regenerate it after any change
rather than editing inside it.

## Trackers outside this repo

| File | Role |
|---|---|
| `c:\Study\041-Progress.md` | The overall 041 progress board (G-1…G-7, phase status) |
| `c:\Study\ibd-frontend\specs\041-Progress.md` | The frontend-side copy of the same board |

