# 042 - Observability Infrastructure (Grafana Cloud, no collector)

> **Revision 1.1 (current).** 041 §13's monitoring stack was built and verified, then deliberately
> parked because the API ships to Hugging Face Spaces as a **single container** — there was no host for
> three sidecars. This spec replaces the stack with **Grafana Cloud's own hosted Prometheus (Mimir)**, which
> scrapes the API directly. **No Prometheus process, no Alertmanager and no Grafana container run anywhere.**
>
> **What this spec changes:** the deployment topology (§1), the scrape wiring (§4), where the 25 rules live
> (§5), where notification routing lives (§6), and the daily digest's HTTP client (§7). It also adds two
> things 041 §13 deferred: durable alert history in a second database (§8) and an external uptime check (§9).
>
> **What it deliberately does not change:** the 25 alert rules' PromQL, the `/metrics` endpoint, the digest's
> rendering, and every email template. The rules were the asset; the infrastructure was never the point.
>
> **Rev 1.1 (2026-10-02) — four decisions, all from the owner:**
> * **O-3 resolved.** The Space is `https://ibd-landhi-ibd-backend.hf.space`, served at the **root** (§4.2).
> * **O-2 neutralised.** Both scrape-guard rules become **label-independent** (§5.2) — they no longer depend
>   on Cloud's job label at all, which removes the only open item that could fail *silently*.
> * **O-4 deferred.** The keep-alive is now a **contingency, not a step** (§2): Cloud's 60 s scrape may
>   itself prevent sleep, so we observe for one window and add the workflow only if the Space actually sleeps.
> * **Sequencing changed.** XPay goes **live first**, Cloud is provisioned **after** (§13.1). Step 8 is no
>   longer blocking, and step 5 is no longer a blocker.
>
> **All four open items are now resolved or neutralised.** None blocks §13.

## Overview

Move monitoring of the live XPay backend off "a Docker Compose stack that has no host" and onto Grafana
Cloud's free tier, so that a firing alert reaches a human without anyone running a server.

**Status**: Specification — awaiting approval (no code written yet)
**Priority**: High — this is what makes XPay live safely (§14)
**Estimated Effort**: 1 day configuration (§2, §4, §5, §6, §9, §13) + 1 day code (§7, §8)
**Dependencies**: A Grafana Cloud free account (stack ID, region, Prometheus endpoint) and a second Neon
project for §8. Both are sign-ups, not engineering.
**Related**: `041-xpay-payment-gateway.md` §13, `specs/041-monitoring/` (the docs this spec supersedes),
`monitoring/ARCHITECTURE.md` §10 (this spec implements shape A and removes shape B)

### Verified facts at a glance

| Fact | Value | Why it matters |
|---|---|---|
| Hosted Prometheus in Cloud | **Mimir** | There is no `prometheus.yml` in Cloud to edit — you cannot add a `credentials_file` |
| Scrape method | **Metrics Endpoint** connection (no-collector scraping) | Cloud pulls our `/metrics` itself; no agent or container near the Space |
| Scrape auth | **Bearer** or **Basic**, set in the Cloud UI | Our `METRICS_TOKEN` is pasted into Cloud's secret store |
| Scrape interval | **60 s, fixed** | We cannot tune it. Better than the 15 s local default for a sleeping target |
| Self-monitoring | Cloud is **not** a target of itself — **no `up{job="prometheus"}` equivalent** | Dashboard panel 1 needs rework (§5.3, open item O-1) |
| Rule hosting | Grafana-managed alert rules, PromQL-compatible | The 25 rules transfer; 3 reference `job="ibd-backend"` (§5.2) |
| Notification policy | Re-authored in Grafana (Alertmanager is gone) | A **rewrite**, not a copy — quiet hours, inhibit rule and silences all move (§6) |
| Cloud query API | Prometheus-compatible, **basic auth required** | The digest must add credentials — and must **not** treat 401 as "no alerts" (§7.2) |
| Free-tier retention | 14 days | 041 assumed 30 days. No longer ours to configure |
| Free-tier active series | **10,000** | grafana.com/pricing, Metrics free. Budgeted in `043-monitoring-expansion.md` §2 |
| Space URL | `https://ibd-landhi-ibd-backend.hf.space` | Owner-confirmed 2026-10-02. Served at the **root**, no `/api/v1/spaces/` prefix |

---

## Table of Contents

1. [Target topology](#1-target-topology)
2. [Keep-alive — the Space sleeps](#2-keep-alive--the-space-sleeps)
3. [Why not a monitoring Space (settled)](#3-why-not-a-monitoring-space-settled)
4. [Connecting Grafana Cloud to the backend](#4-connecting-grafana-cloud-to-the-backend)
5. [Migrating the 25 rules](#5-migrating-the-25-rules)
6. [Notification policy rewrite](#6-notification-policy-rewrite)
7. [Daily digest re-wire](#7-daily-digest-re-wire)
8. [Durable alert history — `ops_alert_events`](#8-durable-alert-history--ops_alert_events)
9. [External uptime check](#9-external-uptime-check)
10. [Security — SEC-N1](#10-security--sec-n1)
11. [Repository changes](#11-repository-changes)
12. [What is no longer true](#12-what-is-no-longer-true)
13. [Implementation order](#13-implementation-order)
14. [Open items & verification](#14-open-items--verification)
15. [Change log](#15-change-log)

---

## 1. Target topology
## 1. Target topology

```
  ibd-backend  (Hugging Face Space, ONE container)
      │  GET /metrics   + Authorization: Bearer <METRICS_TOKEN>
      │  404 when token absent or wrong  (fails closed — unchanged)
      ▼
  Grafana Cloud / Mimir                          ◀── "Prometheus". Hosted, not ours.
      │   • scrapes the URL above every 60 s
      │   • TSDB persists 14 d (free tier)
      │   • the 25 alert rules, Grafana-managed
      │   • notification policy + contact point
      ▼
  email  (Brevo — same provider 041 §13 already uses)

  Neon #2  ── ops_alert_events  (durable alert history, §8)
  UptimeRobot ── GET /api/v1/health every 5 min      (§9)
  GH Actions  ── keep-alive ... CONTINGENCY ONLY, §2 deferred: add only if a sleep is observed
```

**The Space URL is `https://ibd-landhi-ibd-backend.hf.space`** (owner-confirmed 2026-10-02). The
`GH Actions` line is marked **contingency only** because that workflow may never be built — see §2.

**What is gone:** Prometheus (:9090), Alertmanager (:9093), Grafana (:3001) and their named volumes.
**What stays:** the app's `GET /metrics` route and all 25 rules' PromQL — untouched.

**Naming.** The TSDB is *Mimir* (Grafana's storage engine), and "Mimir" appears nowhere in the UI. In
Grafana Cloud you work in **Connections → Metrics Endpoint** and **Alerting → Alert rules**. Docs are
Mimir-flavoured; the product is "Grafana Cloud Metrics".

### 1.1 Consequences worth stating

* **Retention drops 30 d → 14 d.** Not configurable on the free tier. `monitoring/README.md` claims 30 days;
  that claim becomes false (§12).
* **No self-scrape.** The local stack scraped `prometheus:9090` too. There is no equivalent target, so the
  dashboard's "scrape" panel and `up{job="prometheus"}` have nothing to show — open item **O-1**.
* **A sleeping target is a target that fails.** §2 handles it.

---

## 2. Keep-alive — deferred, then decided by observation

> ### ⏸️ DEFERRED BY DECISION (2026-10-02) — read this before building anything in §2
> The keep-alive is **no longer a decided step in §13.** It is a *contingency*, to be added later only if
> observation shows it is needed. **Do not create `.github/workflows/keep-awake.yml` yet.**
>
> **Why this changed.** Rev 1.0 assumed a keep-alive was required because HF sleeps idle Spaces. But once
> Cloud is connected it scrapes `GET /metrics` **every 60 seconds** — the Space then receives a real
> request every minute, which should reset HF's idle timer on its own. **Cloud's scrape may *be* the
> keep-alive.** Rev 1.0 asserted the cron was needed without testing the assumption underneath it.
>
> **The owner's decision (2026-10-02):** push XPay live first, then connect Cloud, then **watch**. If the
> Space stays alive under Cloud's scrape, no workflow is ever added. If it sleeps, add the workflow then.
>
> **This is a better plan than the one it replaces** — it removes a permanent moving part (and the §2.2
> 60-day trap) in exchange for a one-time observation, and it cannot be wrong.

### 2.1 The observation — what to actually watch

A **GitHub Actions cron every 6 hours** hits `GET /api/v1/health` — the cheap health route, **not** `/metrics`.
It wakes the Space, so the sleeping case never reaches the alerting layer.

**⚠️ The workflow below is a FALLBACK, not a step. Do not create it unless §2.1 shows a real sleep.**

```yaml
# .github/workflows/keep-awake.yml — DO NOT CREATE unless §2.1 shows a sleep
name: keep-awake
on:
  schedule: [{ cron: '23 */6 * * *' }]   # :23 past every 6th hour — off the :00 spike
  workflow_dispatch: {}                   # see 2.2
jobs:
  ping:
    runs-on: ubuntu-latest
    steps:
      - name: Wake the Space
        run: curl -fsS --max-time 60 "${{ vars.SPACE_HEALTH_URL }}" -o /dev/null
```

After Cloud is connected, watch for **one full sleep window** (48 h is the conservative assumption; the
tier's real value is unknown — that was O-4, and it no longer matters, because we now *measure* rather
than *schedule against* it):

| Signal | Where | Reading |
|---|---|---|
| Scrape health | Connections → Metrics Endpoint | A failure that resolves within ~2 min is a **cold start**, not an outage |
| Gaps in `xpay_*` | Explore: `count_over_time(xpay_breaker_state[1h])` | `0` for a stretch = the Space was asleep |
| HF Space logs | Space → Logs | HF itself logs sleep/wake events |

**If no sleep is observed:** do nothing, and record "no keep-alive needed".
**If a sleep is observed:** the wake cost is real — add the workflow, and re-read §5.4 and §6.1, because a
sleep becomes a *known* state rather than a hypothetical one.

`/api/v1/health` is unauthenticated, so **no secret is needed in the workflow** — `vars` may hold the URL if
the Space is private.

### 2.2 The 60-day trap

GitHub disables scheduled workflows in public repos after **60 days of repository inactivity**, silently.
No cron, no error, no email. Two consequences:

* the **website** is unaffected (it only sleeps — a customer's checkout still wakes it), so this fails quietly;
* `workflow_dispatch` is therefore kept, so the job can be re-enabled from the UI in seconds. Pair it with a
  calendar reminder to `gh workflow enable keep-awake.yml` if commits ever go quiet.

### 2.3 Accepted costs

* ~144 cold starts/month — roughly 2–5 s each. HF sleeps and cold-starts are designed for this.
* **Cold-start latency still touches a real checkout.** A first visit after sleep pays the wake. This is a
  host constraint, not something monitoring fixes; §9's uptime check and the keep-alive together mean it is
  at least *observed*. If it proves material, the answer is HF's paid always-on tier — not a sidecar.

---

## 3. Why not a monitoring Space (settled)

Recorded because it was genuinely open at 041 §2.2g, and a reader of that changelog row will ask.

A second HF Space running Prometheus + Grafana fails on **storage**, not on compute. An HF Space is a
single container with an **ephemeral disk**: Prometheus' TSDB — the entire 30-day history — is wiped on every
restart, and a Space restarts on every image rebuild. A monitoring system whose memory is destroyed by its own
deploys is not a monitoring system.

Keeping the TSDB would mean external block/object storage, at which point a small VM with a real volume is
simpler and cheaper to reason about. Grafana Cloud gives a managed, persistent, free-tier TSDB with no
collector at all, so the question is settled: **this spec removes the "no host" problem entirely.**

---

## 4. Connecting Grafana Cloud to the backend

The whole connection is a form in the Cloud UI. There is no `prometheus.yml` to write — **this is why
`credentials_file` is a non-question**: Cloud never receives a config file, so there is nothing for it to
reference a file from. `METRICS_TOKEN` is stored as a Cloud secret and sent as `Authorization: Bearer`.

### 4.1 Pre-flight — must be true first

| # | Check | Where | Why it must precede the connection |
|---|---|---|---|
| 1 | `METRICS_TOKEN` set in the **Space** secrets | Space → Settings → Variables and secrets | Cloud cannot authenticate without it. **Unset ⇒ 404, and 404 looks exactly like a dead app** |
| 2 | `/metrics` reachable from the **public internet** | `curl` from **outside** the LAN | Cloud scrapes over the internet. If it fails there, it fails there |
| 3 | Wrong/absent token → **404**, not 403 | same `curl` without the header | Confirms fail-closed survived the deploy |
| 4 | `GET /api/v1/health` → 200 | `curl` | The keep-alive (§2) and uptime check (§9) depend on it |

```bash
# 2 & 3 — run from a machine that is NOT on the API's LAN
curl -s -o /dev/null -w '%{http_code}\n' https://<space-host>/metrics          # 401/404 expected
curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $METRICS_TOKEN" \
     https://<space-host>/metrics                                            # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<space-host>/api/v1/health   # 200
```

**SEC-N1 applies to check 2** — see §10. `/metrics` is now internet-facing; before, only a local Prometheus
could reach it.

### 4.2 Create the Metrics Endpoint connection

1. Grafana Cloud → **Home → Connections → Add connection** → search **Metrics Endpoint**.
2. **Scrape job URL**: `https://ibd-landhi-ibd-backend.hf.space/metrics`

   ✅ **RESOLVED (O-3, confirmed by the owner 2026-10-02).** `ibd-landhi` is the HF profile and
   `ibd-backend` the Space name, so the Space is served at the **root** of the host — no
   `/api/v1/spaces/<owner>/<space>/` prefix. The 4.1 curl still runs first, but the expected answer is
   `200`, and a `404` now means *the token is wrong*, not *the path is wrong*.
3. **Type of Authentication Credentials**: **Bearer** → paste `METRICS_TOKEN`.
   *(Choose **Basic** only if `Authorization: Basic <base64>` returns 200 in 4.1; our route speaks bearer.)*
4. **Test Connection** — must succeed and show a sample series. A failure here is nearly always the token
   (check 1) or the URL path, not Cloud.
5. **Save Scrape Job**.

### 4.3 Confirm data is arriving

Cloud scrapes every 60 s, so allow ~2 minutes. In Grafana **Explore**, datasource **Prometheus**:

```promql
count({__name__=~"xpay_.+"})     # > 0 means our series landed
xpay_breaker_state                # standing-condition gauge — should read 0 (closed)
```

Then verify the scrape is *healthy*, not merely producing data. Cloud's series naming for the Metrics Endpoint
job must be read from your instance (**O-1**) — look for an `up`-like series in Explore and record what it is
called. Do **not** assume it is `up{job="ibd-backend"}`; see §5.2.

### 4.4 Rollback

Trivial, and a feature of this design: deleting the Metrics Endpoint connection stops all scraping. Nothing in
the Space changes, and `monitoring/reference/` (§11) restores the full local stack.

---

## 5. Migrating the 25 rules

`monitoring/prometheus/alert-rules.yml` holds all 25, each with a `severity` label and an `investigate:`
annotation. PromQL is portable, so these become **Grafana-managed alert rules**: Alerting → Alert rules →
Create. Copy the `expr`, `for` and `labels`; keep each `investigate:` text, which Grafana shows in the
notification and which the §7 digest renders.

### 5.1 Labels and annotations that must carry over

| From (Prometheus rule) | To (Grafana rule) |
|---|---|
| `labels.severity` | a **label** — this is what §6 routes on. **Do not drop it.** |
| `labels.alertname` | the rule's **name** in Grafana |
| `annotations.investigate` | an **annotation** — required, or the email has no "what to do" |
| `for:` | keep, subject to §5.4 |

### 5.2 Only 3 lines reference `job=` — measured, not assumed

```
up{job="ibd-backend"} == 1                       (inside an annotation)
expr: up{job="ibd-backend"} == 0                  IBDMetricsScrapeFailing
expr: absent(up{job="ibd-backend"})               XPayMetricsFamiliesMissing
```

The other 22 rules aggregate on `xpay_*` series and are unaffected — the migration is far less coupled than
"25 rules must be rewritten" suggests. The entire `job` question is confined to the scrape-guard family.

**O-2 — the recommended fix, decided in advance so it is not decided under pressure:** do **not** depend on
the job label at all. Both guard rules become **label-independent** by testing whether our own data is
fresh, which is a strictly better question than "did the scrape succeed":

```promql
# IBDMetricsScrapeFailing  — replace the `up == 0` form
time() - max(timestamp(xpay_breaker_state)) > 300      # no fresh data for 5 min

# XPayMetricsFamiliesMissing — replace the `absent(up{...})` form
count({__name__=~"xpay_.+"}) < 20                      # our own families, not Cloud's scrape job
```

Why this is better, not merely safer: it is correct under **every** answer to O-1 and O-2. If Cloud emits
`up{job="ibd-backend"}` it still works; if it emits `up{job="metrics-endpoint-abc123"}` it still works;
if there is no `up`-equivalent at all, it still works. It also removes a whole class of silent failure —
a `job` mismatch produces **no error**, the rule simply never fires, and a monitoring guard that never
fires is worse than no guard because it is believed to be working.

**Still do the discovery** (O-1) — `count by (job) ({__name__=~".+"})` in Explore, ~2 minutes — and record
the real label in this spec, because the dashboard (§5.3) benefits from knowing it and because a future
rule may legitimately want it. **But do not gate correctness on it.**

**Two inviolable rules, restated from 042 §14:**

* **Never drop the `job` matcher to make a rule "work".** An unguarded `up == 0` matches every target Cloud
  has, including ones that are not ours — strictly worse than silence.
* **Never loosen a matcher to dodge a label mismatch.** A rule that matches zero series looks identical
  to a healthy rule in the UI. Both forms of this failure are invisible; the freshness form above cannot
  fail that way, because it queries our own metrics rather than Cloud's scrape bookkeeping.

### 5.3 The dashboard

`monitoring/grafana/dashboards/xpay-s13-overview.json` imports into Cloud (Dashboards → New → Import). Two
changes: the datasource `uid` must match Cloud's Prometheus datasource, and **panel 1 ("scrape") has no data
source** — see §1.1 / O-1. Replace it with the `xpay_*` series count, or with Cloud's own scrape-health
series once identified.

### 5.4 The `for:` values were tuned for a server that never sleeps

`IBDMetricsScrapeFailing` is `for: 5m`, `severity: critical`, and it is the **source matcher of the §6
inhibit rule**. On a long-running host, 5 minutes down is a real outage. On a Space, 5 minutes can be a
scheduled sleep.

With the §2 keep-alive this should never fire. And if it *does* fire while the keep-alive is successfully
pinging `/api/v1/health`, that is **genuinely informative**: the process is alive but `/metrics` is broken.
So rather than lengthening `for` blindly:

* keep `for: 5m`, but re-examine the §6 inhibit rule so a sleep can never mask money alerts;
* optionally add a heartbeat gauge, so "asleep" becomes a *readable state* rather than an absence.

**Do not raise `for` past the wake window without a reason** — it would delay a real outage alert by minutes
to defend against a case the keep-alive already prevents.

---

## 6. Notification policy rewrite

Alertmanager is gone, so `monitoring/alertmanager/alertmanager.yml` and `templates/ops.tmpl` have no
executor. Their logic is re-created in Grafana Cloud under **Alerting → Contact points** and **Notification
policies**. **This is a rewrite, not a copy** — the YAML keys do not transfer.

| Alertmanager construct | Grafana equivalent | Notes |
|---|---|---|
| `route` by `severity` | notification policy tree, match `severity` | Same intent |
| `group_wait` / `group_interval` | policy **Group wait** / **Group interval** | Same semantics |
| `repeat_interval` | **Repeat interval** | Start conservative — 12 h, not 4 h |
| `inhibit_rules` | Grafana **inhibit rules** | Portable — see 6.1 |
| `mute_time_intervals` (quiet hours) | notification policy **mute timings** | **A trap — see 6.2** |
| `templates/ops.tmpl` | notification **template** | Grafana templates use Go templating too |
| SMTP + Brevo key | contact point, **Brevo** integration | Same provider 041 §13 already uses |

### 6.1 The inhibit rule must be re-thought, not copied

`alertmanager.yml` inhibits `XPayMetricsFamiliesMissing`, `IBDEventLoopLagHigh` and
`XPayReconcileReportMissing` whenever `IBDMetricsScrapeFailing` fires. The reasoning was sound: if the
scrape is broken, the other three are just noise.

On a Space it becomes actively harmful, because a **sleep triggers the inhibitor**. While the app sleeps,
`IBDMetricsScrapeFailing` fires — and with it `XPayBreakerOpen`, `XPayWebhookDeadLetterBacklog` and
`XPayPendingStale` are masked for the whole duration. Two days asleep, two days of silence on the money
alerts.

**Decision:** keep an inhibit rule, but scoped so a sleep can never mask money alerts. Two acceptable shapes:

* **Preferred** — inhibit only the *derived-from-scrape* alerts (the three above), and leave the `XPay*`
  money rules independent of scrape health.
* **Alternative** — drop the inhibit rule entirely and accept three extra emails per sleep. Simpler, noisier.

Keeping it **unexamined** is not an option.

### 6.2 Quiet hours are not timezone-pinned by default

Alertmanager set `TZ=Asia/Karachi` **on the container** and separately named `location` in `quiet-hours`. In
Grafana, mute timings carry their own timezone field, and the default is the *viewer's* timezone, not the
operator's. An operator in another timezone would silently be muted at the wrong hours. Set the timezone
**explicitly on the mute timing**.

### 6.3 Delivery proof — weaker than 041 §13 had

`monitoring/scripts/test-alert.sh` posts a self-resolving synthetic alert to prove routing, template, SMTP
auth and inbox delivery **through the real policy chain**. Cloud's **Send test notification** button does not
exercise a real firing rule.

**Recommendation:** after wiring the contact point, create one throwaway rule that fires on a guaranteed-true
expression and resolves on its own (e.g. `vector(1)`, `for: 1m`), so a full round trip is observed. Keep it
until delivery is proven, then delete it. The local `test-alert.sh` remains in `monitoring/reference/` if
Cloud's routing ever needs re-testing offline.

---

## 7. Daily digest re-wire

The digest (`src/jobs/ops-digest.job.ts`, 03:05 Asia/Karachi) reads `PROMETHEUS_URL` and reports firing *and*
pending alerts, the three gauges, and 24 h counters. Its rendering, HTML and emails **do not change**. Only the
HTTP client does.

### 7.1 Two distinct auth problems — do not conflate them

| Direction | From | To | Auth |
|---|---|---|---|
| Scrape | Grafana Cloud | Space `/metrics` | **Bearer** `METRICS_TOKEN`, stored in the Cloud UI (§4) |
| Digest | API Space | Cloud's query API | **Basic** — Cloud's `prometheus-<region>.grafana.net` requires it |

### 7.2 The bug this migration exposes

Confirmed in the current source:

* **line 44** — `const PROMETHEUS_URL = process.env.PROMETHEUS_URL ?? "http://localhost:9090";`
* **line 178** — a bare `fetch()` with **no `Authorization` header**
* **lines 183-185** — any non-OK response returns `[]`

So `prometheusGet` cannot distinguish **"HTTP 401"** from **"no alerts are firing."** Against
`localhost:9090` this never surfaced, because that endpoint is unauthenticated. Against Cloud it is
guaranteed to surface, and the failure is silent and *plausible-looking*: the digest would report
`scrapeUp: 0`, email "monitoring unreachable" every morning, and name **nothing** — not credentials, not
Cloud, not auth — as the cause.

This directly violates the job's own documented invariant, stated at line 27: *"unreachable Prometheus is
reported as unreachable, never as zero."* A 401 currently becomes zero.

### 7.3 Required change

Add basic auth, sourced from two new variables:

```bash
PROMETHEUS_BASIC_AUTH_USER=<Cloud Prometheus user ID>   # numeric, from Cloud's "Prometheus" page
PROMETHEUS_BASIC_AUTH_PASS=<Cloud metrics API token>
```

And **make auth failure throw** rather than degrade:

```ts
const prometheusGet = async (path: string): Promise<unknown> => {
  const response = await fetch(`${PROMETHEUS_URL}${path}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: buildPrometheusAuthHeader(),   // undefined when unset → unchanged local behaviour
  });
  // 401/403 are CONFIGURATION errors and must never read as "no alerts".
  if (response.status === 401 || response.status === 403) {
    throw new Error(`Prometheus auth failed (${response.status}) — check PROMETHEUS_BASIC_AUTH_*`);
  }
  if (!response.ok) return [];
  return response.json();
};
```

The header is omitted when the two variables are unset, so the existing local behaviour and the existing 18
unit tests keep passing.

### 7.4 Tests

`tests/unit/ops-digest.test.ts` currently covers the unreachable path. Add:

| Test | Asserts |
|---|---|
| 401 → `reachable: false` | **not** `alerts: []` with `reachable: true` — this is the regression that matters |
| 403 → `reachable: false` | same, and the reason mentions the auth variables |
| Auth header sent | `Authorization: Basic <base64>` present when both vars set |
| Header omitted when unset | no `Authorization` header; local behaviour unchanged |
| 500 → still `[]` | a genuine server error keeps its existing degrade-to-`[]` behaviour |

Also update `monitoring/README.md` and `ENVIRONMENT.md`, which both assert the digest "needs nothing" against
`:9090`.

---

## 8. Durable alert history — `ops_alert_events`

The digest reports Prometheus's *current* state. It has no memory: when an alert resolves and the TSDB ages
out, the record is gone. With free-tier retention at **14 days** (§1.1) rather than 30, that window is
shorter too. For a payment gateway, "did this alert fire last Tuesday, and did anyone act on it?" is a
question we currently cannot answer.

### 8.1 Decision

Record every ops alert in a **second Neon project**, so monitoring history is independent of both the API
database and the 14-day TSDB.

* **New project, not a new table in the existing DB.** Alert history must survive losing the API database;
  sharing a project means one drop takes out both. It also gives an independent backup boundary.
* **This is the one piece of real code in this spec.** Everything else is configuration.

### 8.2 Model

Follows the `EmailLog` conventions already in `prisma/schema.prisma` (cuid PK, `Json?` metadata, `@@map` to
plural snake_case, explicit `@@index`):

```prisma
model OpsAlertEvent {
  id          String   @id @default(cuid())
  alertName   String
  severity    String
  state       String   // firing | resolved
  source      String   @default("grafana")   // see 8.4
  startedAt   DateTime
  resolvedAt  DateTime?
  labels      Json?
  annotations Json?    // carries `investigate`
  notified    Boolean  @default(false)       // did email actually send?
  error       String?

  @@index([alertName, startedAt])
  @@index([state])
  @@index([startedAt])
  @@map("ops_alert_events")
}
```

### 8.3 Hard requirements

* **Write alongside email, never instead of it.** If the second DB is down, the email still sends. A lost
  alert is strictly worse than a lost log.
* **Never throws into the alert path.** A monitoring-history write must not break alerting or the request
  path. Log and continue.
* **`source` is a field, not an assumption.** Today alerts originate in-process via
  `src/services/ops-alert.service.ts`; after §5 they originate in Grafana. See 8.4.

### 8.4 The honest limitation — decide it explicitly

Once the 25 rules are Grafana-managed, **firing happens in Cloud, not in our process.** Our code no longer
sees those alerts, so it cannot write this table for them. Two options:

| Option | Trade-off |
|---|---|
| **A. Cloud → webhook → our endpoint** | Cloud POSTs each alert state change to `/api/v1/ops/alerts`; we record it. Full coverage, but adds a public authenticated ingress route and can be **noisy on flap**. **Recommended**, with the route verifying a shared secret and storing idempotently on `(alertName, startedAt)` |
| **B. Family A only** | Record just the in-process `ops-alert.service.ts` alerts. No new route, no flap noise, but the 25 rules are **not** covered — and they are the interesting ones |

Option A is recommended *only if* the ingress route is worth it. B is a legitimate "we accept partial
history" decision and should be recorded as such rather than left ambiguous.

---

## 9. External uptime check

**Non-optional.** Both monitoring channels live inside one vendor. If Grafana Cloud is unreachable, has an
incident, or the connection is misconfigured, nothing tells us the API is down — the watcher is blind, and
the digest (which runs *inside* the API) cannot report on a dead API. This is the second, independent signal
that `monitoring/ARCHITECTURE.md` §10 already identified as a prerequisite.

* **Service:** UptimeRobot (or BetterStack) free tier — monitor `GET /api/v1/health` every 5 min.
* **Why not `/metrics`:** it is bearer-protected, and a monitor that depends on our own token can fail
  closed and look like an outage. `/api/v1/health` is unauthenticated and cheap.
* **Alerts to:** email, same address as ops. A phone push is worth adding later.

---

## 10. Security — SEC-N1

`GET /metrics` was designed for a **localhost** Prometheus on a private network. On a Space it is
**internet-facing**, which changes its threat model.

| Requirement | Detail |
|---|---|
| **Fresh 32-byte token** | `openssl rand -hex 32`. The local dev token must **not** be promoted — it has lived in a gitignored file on one machine and should be treated as compromised |
| **Space secret, not `.env`** | Set via Space → Variables and secrets, so it is never in a committed file or a build log |
| **No reuse** | `METRICS_TOKEN` must not equal `JWT_SECRET`, `XPAY_*`, or any other secret |
| **Rotate on suspicion** | Update the Space secret **and** the Cloud connection together; a mismatch is a silent 404 → `up` 0 |

The exposure is bounded and acceptable: `/metrics` exposes counters, gauges and histogram buckets — no PII,
no card data, no secrets. A 32-byte bearer token on a public endpoint is a normal, well-understood posture.

**Terminology.** These are **secrets**, not "encrypted headers". TLS encrypts them in transit; Cloud and the
Space store them as named secrets. Stated precisely so this spec makes no claim it cannot back.

---

## 11. Repository changes

`/monitoring/` is **gitignored** and `.dockerignore`d, so none of this is in git history and nothing here
changes the deployed image. The restructure is about making the next reader's state unambiguous: *moved* vs
*forgotten*.

```
monitoring/
  CLOUD-MIGRATION.md        NEW — what moved where, what broke, how to verify
  alert-rules.yml          kept — source of truth for the 25 rules
  grafana/dashboards/      kept — imports into Cloud
  secrets/                 kept — METRICS_TOKEN still needed (pasted into Cloud)
  README.md, ARCHITECTURE.md   updated — see §12
  reference/               PARKED, not deleted
    prometheus.yml · alertmanager/ · docker-compose.monitoring.yml · scripts/
```

**Park, do not delete.** If Cloud's alerting disappoints, `reference/` restores the full local stack in
minutes. Deletion is irreversible in a way this migration does not need to be. Each parked file gets a header
stating why it is parked and when it may be deleted.

`specs/041-monitoring/` stays as the historical record; this spec supersedes its *Re-wiring* section, which
describes bringing the local stack back to life — the opposite of what we are doing. Add a pointer rather than
editing 041's history.

---

## 12. What is no longer true

Stated explicitly so nobody trusts a stale sentence later.

| Claim | Where | Now |
|---|---|---|
| "Prometheus keeps samples 30 days" | `monitoring/README.md` | **14 days**, free tier, not configurable |
| "Prometheus → Status → Targets tells you which it is" | `monitoring/README.md` | No such UI; use Cloud's connection test / Explore (§4.3) |
| "The digest needs nothing" / unauthenticated `:9090` | `monitoring/README.md`, `ENVIRONMENT.md` §7 | Cloud requires **basic auth** (§7) |
| "Grafana Cloud URL / token — not needed" | `ENVIRONMENT.md` §7 | **Now required** — §7.1 |
| "`prometheus.yml` as the scrape job config" | `ARCHITECTURE.md` §10 | No config file exists; Metrics Endpoint (§4) |
| `up == 0` diagnostic | `monitoring/README.md` | The guard rules are now **label-independent** (§5.2); the `up`-equivalent is recorded for the dashboard only — O-1 |
| `credentials_file` as the mechanism | `prometheus.yml` | No file; Cloud stores the token (§4) |

---

## 13. Implementation order

Configuration first — it is cheap, and it de-risks the code work.

| # | Step | § | Blocking? |
|---|---|---|---|
| 1 | Create the Grafana Cloud free instance; note stack ID, region, Prometheus endpoint | 4 | yes |
| 2 | Set a **fresh** `METRICS_TOKEN` in the Space secrets | 10 | yes |
| 3 | Run the 4.1 pre-flight curls from outside the LAN | 4.1 | yes |
| 4 | Create the Metrics Endpoint connection; verify series arrive | 4.2-4.3 | yes |
| 5 | Record the real job label in this spec (O-1) — for the dashboard only, not for correctness | 5.2 | no |
| 6 | Migrate the 25 rules — **both guard rules in the §5.2 freshness form, not the `up` form**; import the dashboard | 5 | yes |
| 7 | Create the Brevo contact point + notification policies + mute timings (**explicit TZ**) + scoped inhibit | 6 | yes |
| 8 | ~~Add the keep-alive workflow~~ → **DEFERRED. Observe for one full sleep window; add only if it sleeps** | 2 | **no** |
| 9 | Add the UptimeRobot monitor; confirm a test failure emails | 9 | yes |
| 10 | Prove delivery with a throwaway `vector(1)` rule, then delete it | 6.3 | yes |
| 11 | Add digest basic auth + the 401/403 throw + tests | 7 | no |
| 12 | `OPS_DIGEST_ENABLED=true`; watch one 03:05 digest | 7 | no |
| 13 | Stand up Neon #2, add `ops_alert_events` (§8.4 A or B) | 8 | no |
| 14 | Restructure `monitoring/`; write `CLOUD-MIGRATION.md` | 11 | no |
| 15 | Re-tune thresholds from real traffic (still *authored*, per 041) | 14 | no |
| 16 | **Tier 1-4 observability expansion** — see `043-monitoring-expansion.md` | 043 | no |

**Steps 1-10 are all configuration and are what make alerts work.** 11-13 improve them. Do not let 11-13
delay go-live.

### 13.1 Sequencing — XPay live first, then Cloud (owner decision, 2026-10-02)

**This ordering is a deliberate change from rev 1.0, which front-loaded the Cloud setup.** Live XPay
credentials are expected in 1-2 days; the Cloud instance is provisioned *after* the backend is live.

| Phase | What | Gate |
|---|---|---|
| **A** | Push XPay live with **live** credentials. Staging CSP origin stays until a green staging test, then `NEXT_PUBLIC_XPAY_MODE=live` | Staging + live credential test green |
| **B** | Provision Cloud, fresh `METRICS_TOKEN`, pre-flight curls, Metrics Endpoint, 25 rules, policies | §13 steps 1-10 |
| **C** | Observe the Space for a sleep window | §2.1 — keep-alive added only if needed |
| **D** | Tier 1-4 expansion | 043 §12 |

**The honest cost of phase A, stated plainly:** between pushing live and completing phase B, the app is
accepting real money with **no scrape-based alerting at all**. During that window the only protections are
the §9 UptimeRobot check and human eyes. Two things reduce the risk without reordering anything:

* **Set `METRICS_TOKEN` and add the UptimeRobot monitor in phase A, not phase B.** Both are ~10 minutes of
  work, neither requires the Cloud instance, and the uptime monitor then covers the gap in phase B.
* **Keep `OPS_DIGEST_ENABLED=false`.** With no Prometheus behind it, the digest would report
  "monitoring unreachable" every morning — noise that trains you to ignore the channel that is about to
  become important.

⚠️ **Do not push live and Cloud in the same sitting.** The single most likely bad outcome of this ordering
is a half-configured Cloud instance discovered at the same time as a production problem. Phase B is
configuration, not deployment — it can safely happen the day after go-live, with a working system already
taking payments in front of it.

---

## 14. Open items & verification

**Open — must be answered from your instance, not from documentation:**

| # | Question | Status | Resolution / fallback |
|---|---|---|---|
| **O-1** | What series does Cloud expose for scrape health? Is there an `up`-equivalent? | **OPEN — 2 min, non-blocking** | Discovery: `count by (job) ({__name__=~".+"})` in Explore. *Record* the result for the dashboard. **Correctness no longer depends on it** — §5.2 re-points both guard rules at our own data's freshness |
| **O-2** | Can the Metrics Endpoint job label be set to `ibd-backend`? | **RESOLVED by design** | The question is now moot: §5.2 makes both rules **label-independent**, which is correct under every possible answer. This was the most dangerous open item — a mismatch fails *silently* — and the fix removes the dependency rather than guessing it |
| **O-3** | Does a Docker Space serve the app at `/` or under `/api/v1/spaces/<owner>/<space>/`? | ✅ **RESOLVED 2026-10-02** | Owner confirmed: `https://ibd-landhi-ibd-backend.hf.space` (profile `ibd-landhi`, Space `ibd-backend`) — served at the **root**, no prefix. §4.2 updated |
| **O-4** | Exact keep-alive window HF applies to this Space's tier | **MOOT — deferred by decision** | §2 is now a *contingency*, not a step. Cloud's 60 s scrape may itself prevent sleep; we observe for one full window and add the workflow only if a sleep actually occurs |

**All four open items are now either resolved or neutralised.** None of them blocks §13, and O-1 is
reduced to a 2-minute recording task rather than a design dependency.

**One item that is NOT an open question and is easy to miss:** the `job` label discovery (O-1) is still
worth doing, but **the two guard rules must not be created in their original `up`-based form first**,
"just to have them", and then fixed later. Create them in the §5.2 freshness form on the first attempt.

**Verification — copy-paste, in order:**

```bash
# 1. Pre-flight, from outside the LAN
curl -s -o /dev/null -w 'no-token: %{http_code}\n'  https://<space-host>/metrics    # 401/404
curl -s -o /dev/null -w 'health:   %{http_code}\n'  https://<space-host>/api/v1/health  # 200

# 2. After step 4 — in Grafana Explore (Prometheus datasource)
count({__name__=~"xpay_.+"})     # > 0
xpay_breaker_state                # 0

# 3. Rules actually loaded — Alerting → Alert rules should list 25, all with severity
# 4. One real email end-to-end — the throwaway vector(1) rule (6.3), then delete it
# 5. Digest — after step 12, confirm the 03:05 email shows alerts, NOT "unreachable"
```

**The check that matters most:** after step 5, a digest reporting `scrapeUp: 0` and "monitoring unreachable"
means the §7.2 bug is still present. It must report *reachable with real alerts*, or *unreachable for a named
reason*.

**Still carried over from 041 §13, unchanged:** the thresholds are **authored, not validated**. They need real
traffic, and the first weeks of production scraping are when that gets tuned.

---

## 15. Change log

| Rev | Date | Change |
|---|---|---|
| **1.0** | 2026-10-01 | Initial. Moves §13 monitoring from a parked local Compose stack to Grafana Cloud's hosted Prometheus; adds keep-alive (§2), durable alert history in a second Neon project (§8), an external uptime check (§9), and the digest auth fix (§7). Supersedes `specs/041-monitoring/` → *Re-wiring*. |
| **1.1** | 2026-10-02 | Owner decisions on all four open items. **O-3 resolved** — Space URL confirmed as `https://ibd-landhi-ibd-backend.hf.space` at the root (§4.2). **O-2 neutralised** — both scrape-guard rules rewritten label-independent, testing our own data's freshness instead of Cloud's `up` (§5.2); removes the only open item that could fail silently. **O-4 deferred** — keep-alive demoted from step to contingency, since Cloud's 60 s scrape may itself prevent sleep (§2). **Sequencing changed** — XPay live first, Cloud after (§13.1); §13 steps 5 and 8 are no longer blocking. Adds the verified free-tier limits (10,000 active series, 14 d). **No code.** |

### 15.1 Relationship to 041

* **Supersedes** `specs/041-monitoring/README.md` → *Re-wiring (the day the stack gets a host)*, which
  describes the opposite migration (local stack → a host). Kept as history, with a pointer added.
* **Implements** `monitoring/ARCHITECTURE.md` §10 **shape A** and removes shape B; the §10 "four
  production-specific traps" are all addressed — trap 2 by §7.3, trap 3 by §9, trap 4 by §14.
* **Amends** 041 §13 only in *where things run*. The 25 rules, the `/metrics` contract, the gauges, the
  digest's rendering and every email template are untouched.
* **Frontend**: none. This spec is backend/infra only.