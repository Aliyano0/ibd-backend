# Monitoring — Grafana Cloud only

**Specs:** [`042`](../specs/042-observability-infrastructure.md) (infrastructure), [`043`](../specs/043-monitoring-expansion.md) (metrics + rules), [`044`](../specs/044-xpay-production-rollout.md) (rollout)
**Updated:** 2026-10-08
**Status:** code ready; Grafana Cloud connection pending the first deploy of this backend to the Space.

## The one-paragraph version

The Space is free-tier (one container, no sidecars), so nothing monitoring-related runs on our side.
**Grafana Cloud's hosted Prometheus (Mimir)** scrapes `https://ibd-landhi-ibd-backend.hf.space/metrics`
every 60 s, evaluates the **42 alert rules**, and emails the ops mailbox. Browser-side errors go to
**Sentry** in the frontend (separate, not configured from this directory). The old local
Prometheus/Alertmanager/Grafana stack is parked in `reference/` for rollback only.

## What is in this directory

| Path | Tracked | Purpose |
|---|---|---|
| `prometheus/alert-rules.yml` | yes | **Source of truth** — 42 rules in 6 groups. Imported into Cloud |
| `grafana/dashboards/xpay-s13-overview.json` | yes | Dashboard. Import into Cloud (re-select the data source on import) |
| `secrets/metrics_token` | **no** (gitignored) | Local copy of `METRICS_TOKEN`. Cloud holds its own copy |
| `reference/` | **no** (gitignored + dockerignored) | Parked local stack, its docs and provisioning. Rollback only |

## Where each concern lives now

| Concern | Where |
|---|---|
| Metric storage | Grafana Cloud Mimir — 10,000 series, 14-day retention (free tier) |
| Scrape config | **Connections → Metrics Endpoint** (UI form); the `job` label is the name you give it → use `ibd-backend` |
| Scrape credential | Bearer token stored as a Cloud secret (paste **without** the word `Bearer`) |
| Alert rules | **Alerting → Alert rules**, imported from `alert-rules.yml` (see below) |
| Delivery | **Contact point** (email) + **Notification policy**; quiet hours = a **mute timing** with timezone `Asia/Karachi` set explicitly |
| Uptime from outside | UptimeRobot on `/api/v1/health` (the scrape cannot detect a Space that is down *and* asleep from the inside) |
| Frontend errors | Sentry (Next.js) |

## Things that will bite

1. **The Space sleeps.** A sleeping Space looks like a dead one: `IBDMetricsScrapeFailing` fires and inhibits
   the money alerts. Keep the keep-alive workflow enabled (GitHub disables scheduled workflows after 60 days
   of repo inactivity, silently).
2. **`/metrics` is on the public internet.** It answers 401 without the token (and 404 if no token is configured at all). Grafana Cloud requires the 401 challenge. Use a **fresh** 32-byte
   `METRICS_TOKEN` on the Space, not the local dev one: `openssl rand -hex 32`.
3. **The `job` label must be `ibd-backend`.** Rules that name a job do not error on a mismatch — they never
   fire. After connecting, confirm: `up{job="ibd-backend"}` returns `1` in Explore.
4. **The ops digest is off by default** (`OPS_DIGEST_ENABLED=false`). It reads Prometheus without auth and
   treats a 401 as "no alerts" (spec 042 §7, not implemented). Leave it off; Grafana Cloud emails replace it.
5. **Route labels.** HTTP rules use `route="checkout"` etc. These work only from the build containing the
   2026-10-08 route-group fix (spec 043); an older build labels everything `other`.

## Connect it

Pre-flight, from outside your LAN:

```bash
curl -s -o /dev/null -w 'no-token: %{http_code}\n' https://ibd-landhi-ibd-backend.hf.space/metrics        # 401 = protected (Grafana Cloud needs this challenge)
curl -s -o /dev/null -w 'health:   %{http_code}\n' https://ibd-landhi-ibd-backend.hf.space/api/v1/health  # 200
curl -s -o /dev/null -w 'token:    %{http_code}\n' -H "Authorization: Bearer $METRICS_TOKEN" https://ibd-landhi-ibd-backend.hf.space/metrics  # 200
```

Then **Connections → Add new connection → Metrics Endpoint**: URL = the `/metrics` URL, job name
`ibd-backend`, auth = Bearer + token → Test → Save. After ~2 minutes in **Explore**:
`count({__name__=~"xpay_.+"}) > 0` and `up{job="ibd-backend"} == 1`.

## Import the rules

```bash
export MIMIR_ADDRESS=<grafana-stack-url>/api/convert/
export MIMIR_AUTH_TOKEN=<service-account-token>      # role Admin
export MIMIR_TENANT_ID=1
# plus header X-Grafana-Alerting-Datasource-UID=<Prometheus data source UID>
mimirtool rules load monitoring/prometheus/alert-rules.yml
```

Validate the file first with `node scripts/verify-alert-rules.cjs`. Manual fallback: recreate each rule in the
UI from its `expr`. Then prove delivery with a throwaway rule `vector(1)` and delete it.

## Rollback to the local stack

```bash
docker compose -f monitoring/reference/docker-compose.monitoring.yml up -d
```

Re-create `monitoring/reference/smtp_password` and point the scrape at the API with
`monitoring/reference/scripts/point-prometheus-at-wsl.sh`. Deleting the Cloud Metrics Endpoint stops cloud
scraping on its own; nothing on the Space changes either way. The files in `reference/docs/` describe the old
stack and several claims in them are now false (30-day retention, `credentials_file`).
