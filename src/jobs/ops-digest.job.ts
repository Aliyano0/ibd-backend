/**
 * Ops digest — the daily *state* of monitoring, as one email (spec 041 §13).
 *
 * **Currently paused — opt-in.** It reads Prometheus, and the monitoring stack is unwired:
 * built and verified, but not deployed (spec 041 changelog 2.2g). Set `OPS_DIGEST_ENABLED=true`
 * to turn it back on once the stack is hosted again. Nothing else has to change.
 *
 * Why this exists next to Alertmanager: Alertmanager's job is to **interrupt** a human, and
 * it does that per rule with its own timing (first email in ~1 min, then a repeat per
 * `repeat_interval`). This job is the opposite half of the same design — one scheduled
 * summary, at **03:00 Asia/Karachi**, the idle window the D5 report already uses, so that
 * everything which is *not* urgent still gets read in the morning instead of being muted at
 * night and forgotten. The two are deliberately not redundant:
 *
 *   · Alertmanager emails an **event**: "this just started, right now".
 *   · this digest emails a **state**: "here is everything still standing, and yesterday's
 *     numbers" — including `pending` rules that never reached the firing threshold, which
 *     Alertmanager will never send because they never fired.
 *
 * The honest limitation, stated up front: this job runs **inside the API process**, so it
 * cannot report an API that is down. That is exactly why the rule-driven email path exists
 * and why neither channel replaces the other.
 *
 * Three properties are inherited from the rest of the monitoring design:
 *   · **it never throws** — a reporting job must not be able to take the API down;
 *   · **it always logs**;
 *   · **unreachable Prometheus is reported as unreachable, never as zero.** A digest that
 *     prints "0 alerts" when it could not ask is worse than no digest at all.
 *
 * No new metric series: §13 has no row for this report, and inventing one would mean new
 * thresholds nobody asked for. Delivery is visible in the `EmailLog` row (status FAILED on
 * failure) and in this job's own `error`/`info` log lines.
 */

import { sendOpsAlertEmail } from "@services/email.service.js";
import { describeError } from "@utils/describe-error.js";
import logger from "@utils/logger.js";

/**
 * Where Prometheus answers. The monitoring stack publishes :9090 on the host
 * (monitoring/README.md); in a deployment where the API and the stack are on different
 * hosts this is the one value that changes.
 */
const PROMETHEUS_URL = process.env.PROMETHEUS_URL ?? "http://localhost:9090";

/** Per-request budget. The digest is a background convenience, not a hot path. */
const REQUEST_TIMEOUT_MS = 10_000;

export interface DigestRow {
  label: string;
  detail?: string;
}

export interface DigestSection {
  title: string;
  /** `clean` = nothing to do · `findings` = a human should look · `unreachable` = no answer */
  status: "clean" | "findings" | "unreachable";
  summary: string;
  rows: DigestRow[];
}

export interface DigestAlert {
  name: string;
  severity: string;
  state: string;
}

export interface DigestInput {
  /** Did Prometheus answer at all? Everything below is meaningless if it did not. */
  reachable: boolean;
  /** Why it did not answer, for the email body. */
  unreachableReason?: string;
  /** `up{job="ibd-backend"}` — 1 = being scraped, 0 = not. `null` = no data. */
  scrapeUp: number | null;
  /** Alerts Prometheus currently knows about, firing **and** pending. */
  alerts: DigestAlert[];
  /** The three §13 standing-condition gauges. */
  gauges: {
    breaker: number | null;
    stuck: number | null;
    deadLetter: number | null;
  };
  /** 24 h activity counters, already reduced to a number per label. */
  activity: { label: string; value: number | null }[];
}

interface PromVector {
  data: {
    result: { metric: Record<string, string>; value: [number, string] }[];
  };
}

interface PromAlert {
  labels: Record<string, string>;
  annotations?: Record<string, string>;
  state: string;
}

interface PromAlerts {
  data: { alerts: PromAlert[] };
}

// ── Prometheus access ────────────────────────────────────────────────────────────────────

const getJson = async <T>(path: string): Promise<T> => {
  const response = await fetch(`${PROMETHEUS_URL}${path}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { accept: "application/json" },
  });

  if (!response.ok) {
    throw new Error(`GET ${path} → HTTP ${response.status}`);
  }

  return (await response.json()) as T;
};

/** First sample of an instant query, or `null` when the expression has no data. */
const instantValue = async (expr: string): Promise<number | null> => {
  const body = await getJson<PromVector>(
    `/api/v1/query?query=${encodeURIComponent(expr)}`,
  );
  const sample = body.data.result[0];

  if (!sample) return null;

  const value = Number.parseFloat(sample.value[1]);
  return Number.isFinite(value) ? value : null;
};

/**
 * Same, but a missing series becomes `null` instead of emptying the whole digest. A single
 * un-scraped metric (the app was down all night) must not cost the operator the other eleven
 * numbers.
 */
const instantValueOrNull = (expr: string): Promise<number | null> =>
  instantValue(expr).catch(() => null);

/**
 * One readable line for the email body. The structured shape goes to the log through
 * `describeError` (the project convention, and it redacts provider secrets); an email reader
 * wants a sentence, not a JSON blob.
 */
const errorLine = (error: unknown): string => {
  const described = describeError(error);
  const name = typeof described.name === "string" ? described.name : "Error";
  const message =
    typeof described.message === "string" ? described.message : "";

  return message ? `${name}: ${message}` : name;
};

/**
 * The 24 h numbers, in the order a human reads them: traffic first, then outcomes, then the
 * things that mean someone has to act. Every expression is `sum(increase(...))` because the
 * registry is per process — under pm2 cluster mode each worker exposes its own series.
 */
const ACTIVITY_QUERIES: { label: string; expr: string }[] = [
  {
    label: "Webhooks received",
    expr: "sum(increase(xpay_webhook_received_total[24h]))",
  },
  {
    label: "Webhooks not applied",
    expr: "sum(increase(xpay_webhook_failed_total[24h]))",
  },
  {
    label: "Webhook replays deduped",
    expr: "sum(increase(xpay_webhook_duplicate_total[24h]))",
  },
  {
    label: "Events dead-lettered",
    expr: "sum(increase(xpay_webhook_dead_letter_total[24h]))",
  },
  {
    label: "Intents attempted",
    expr: "sum(increase(xpay_intent_create_total[24h]))",
  },
  {
    label: "Intents failed",
    expr: 'sum(increase(xpay_intent_create_total{result="failure"}[24h]))',
  },
  {
    label: "Payments fulfilled",
    expr: "sum(increase(xpay_payment_paid_total[24h]))",
  },
  {
    label: "Payments failed",
    expr: "sum(increase(xpay_payment_failed_total[24h]))",
  },
  {
    label: "Orders abandoned",
    expr: "sum(increase(xpay_payment_abandoned_total[24h]))",
  },
  {
    label: "Amount mismatches",
    expr: "sum(increase(xpay_amount_mismatch_total[24h]))",
  },
  {
    label: "Reconcile errors",
    expr: "sum(increase(xpay_reconcile_errors_total[24h]))",
  },
  {
    label: "D5 reports sent",
    expr: "sum(increase(xpay_reconcile_report_sent_total[24h]))",
  },
];

/**
 * Reads everything the digest needs. The alert list is the one call that must succeed —
 * without it there is nothing worth sending — while the gauges and counters degrade to
 * `null` one by one, and an unreachable Prometheus is returned as `reachable: false` rather
 * than as zeroes.
 */
export const collectDigestInput = async (): Promise<DigestInput> => {
  try {
    const alertsResponse = await getJson<PromAlerts>("/api/v1/alerts");
    const alerts: DigestAlert[] = alertsResponse.data.alerts.map((alert) => ({
      name: alert.labels.alertname ?? "unknown",
      severity: alert.labels.severity ?? "none",
      state: alert.state,
    }));

    const [scrapeUp, breaker, stuck, deadLetter, ...activityValues] =
      await Promise.all([
        instantValueOrNull('max(up{job="ibd-backend"})'),
        instantValueOrNull("max(xpay_breaker_state)"),
        instantValueOrNull("max(xpay_pending_older_than_2h)"),
        instantValueOrNull("max(xpay_webhook_dead_letter_backlog)"),
        ...ACTIVITY_QUERIES.map((query) => instantValueOrNull(query.expr)),
      ]);

    return {
      reachable: true,
      scrapeUp,
      alerts,
      gauges: { breaker, stuck, deadLetter },
      activity: ACTIVITY_QUERIES.map((query, index) => ({
        label: query.label,
        value: activityValues[index] ?? null,
      })),
    };
  } catch (error) {
    return {
      reachable: false,
      unreachableReason: errorLine(error),
      scrapeUp: null,
      alerts: [],
      gauges: { breaker: null, stuck: null, deadLetter: null },
      activity: ACTIVITY_QUERIES.map((query) => ({
        label: query.label,
        value: null,
      })),
    };
  }
};

// ── The digest itself (pure, so it is reviewable in one place and testable offline) ──────

/** `xpay_breaker_state`: 0 CLOSED, 1 HALF_OPEN, 2 OPEN (§13 row, `XPayBreakerOpen`). */
const breakerLabel = (value: number): string =>
  value >= 2
    ? "OPEN — the gateway is not being called"
    : value >= 1
      ? "HALF-OPEN — probing for recovery"
      : "CLOSED — normal";

/** `increase()` returns floats; counts are integral. Both should read naturally. */
const formatCount = (value: number): string =>
  Number.isInteger(value) ? value.toLocaleString("en-PK") : value.toFixed(2);

/**
 * Builds the digest from an already-collected input.
 *
 * Pure on purpose, mirroring the D5 report builder: "what counts as needing a human" is a
 * judgement call that belongs in one reviewable place and must be testable without a running
 * Prometheus. Every section always appears — a quiet digest is evidence the job ran.
 */
export const buildOpsDigest = (
  input: DigestInput,
): {
  subject: string;
  html: string;
  sections: DigestSection[];
  hasFindings: boolean;
} => {
  const sections: DigestSection[] = [];

  // 1. Reachability frames everything after it, so it goes first.
  sections.push(
    input.reachable
      ? {
          title: "Monitoring",
          status: "clean",
          summary: `reachable — ${PROMETHEUS_URL} answered`,
          rows: [],
        }
      : {
          title: "Monitoring",
          status: "unreachable",
          summary: `NOT reachable (${
            input.unreachableReason ?? "reason unknown"
          }) — every number below is missing, not zero`,
          rows: [],
        },
  );

  // 2. What is standing right now, firing and pending alike. `pending` is the half
  //    Alertmanager can never show, because a pending rule has not fired yet.
  const firing = input.alerts.filter((alert) => alert.state === "firing");
  const pending = input.alerts.filter((alert) => alert.state !== "firing");

  sections.push({
    title: "Alerts right now",
    status: firing.length > 0 ? "findings" : "clean",
    summary: input.alerts.length
      ? `${firing.length} firing · ${pending.length} pending`
      : "0 — nothing firing and nothing pending",
    rows: input.alerts.map((alert) => ({
      label: `${alert.name} [${alert.severity}]`,
      detail: alert.state,
    })),
  });

  // 3. Without a working scrape every other number is stale, which is worth saying loudly.
  sections.push(
    input.scrapeUp === null
      ? {
          title: "Scrape",
          status: "unreachable",
          summary: "no `up` series — nothing has been scraped yet",
          rows: [],
        }
      : input.scrapeUp >= 1
        ? {
            title: "Scrape",
            status: "clean",
            summary: "being scraped (up = 1)",
            rows: [],
          }
        : {
            title: "Scrape",
            status: "findings",
            summary:
              "NOT being scraped (up = 0) — the numbers below are stale, not zero",
            rows: [],
          },
  );

  // 4. The three §13 standing conditions, plus the §4 honesty about *why* they exist: a
  //    pushed gauge would go stale here, a derived one cannot.
  const conditionRows: DigestRow[] = [];

  if (input.gauges.breaker !== null) {
    conditionRows.push({
      label: "Circuit breaker",
      detail: breakerLabel(input.gauges.breaker),
    });
  }
  if (input.gauges.stuck !== null) {
    conditionRows.push({
      label: "Payments stuck > 2 h",
      detail: formatCount(input.gauges.stuck),
    });
  }
  if (input.gauges.deadLetter !== null) {
    conditionRows.push({
      label: "Webhook dead-letter backlog",
      detail: formatCount(input.gauges.deadLetter),
    });
  }

  const conditionsNeedAttention =
    (input.gauges.breaker ?? 0) >= 2 ||
    (input.gauges.stuck ?? 0) > 0 ||
    (input.gauges.deadLetter ?? 0) > 0;

  sections.push({
    title: "Standing conditions",
    status:
      conditionRows.length === 0
        ? "unreachable"
        : conditionsNeedAttention
          ? "findings"
          : "clean",
    summary:
      conditionRows.length === 0
        ? "no data from Prometheus"
        : conditionsNeedAttention
          ? "something is standing that should not be"
          : "all normal — breaker closed, nothing stuck, nothing dead-lettered",
    rows: conditionRows,
  });

  // 5. Yesterday, in twelve numbers.
  sections.push({
    title: "Activity (last 24 h)",
    // Deliberately NOT `clean` when Prometheus did not answer: a section full of "no data"
    // must not look like a section of zeroes.
    status: input.reachable ? "clean" : "unreachable",
    summary: input.reachable
      ? "counts over the last 24 hours"
      : "unavailable — Prometheus did not answer",
    rows: input.activity.map((entry) => ({
      label: entry.label,
      detail: entry.value === null ? "no data" : formatCount(entry.value),
    })),
  });

  // `unreachable` counts as needing attention, together with `findings`. This is the whole
  // point of the design: "I could not ask" must never arrive under a subject line that says
  // "all clear" — an ops digest is only worth reading if silence only ever means good news.
  const attention = sections.filter((entry) => entry.status !== "clean");
  const named = attention.slice(0, 2).map((entry) => entry.title);
  const extra =
    attention.length > named.length
      ? ` +${attention.length - named.length} more`
      : "";

  return {
    subject: attention.length
      ? `[IBD ops] daily digest — needs a look: ${named.join(", ")}${extra}`
      : "[IBD ops] daily digest — all clear",
    html: renderDigestHtml(sections),
    sections,
    hasFindings: attention.length > 0,
  };
};

// ── Rendering ────────────────────────────────────────────────────────────────────────────

const STATUS_STYLE: Record<
  DigestSection["status"],
  { color: string; text: string }
> = {
  clean: { color: "#15803d", text: "clean" },
  findings: { color: "#b91c1c", text: "needs a look" },
  unreachable: { color: "#6b7280", text: "no data" },
};

/**
 * Escapes the dynamic strings. Section titles and counts are internal, but the unreachable
 * reason is a message from the network stack and the alert names come from Prometheus —
 * neither should be able to inject markup into an email.
 */
const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Where the stack's UIs answer, for the links in the email.
 *
 * Defaults to the local stack. The email is usually read *away* from the machine that runs it
 * (a phone, another laptop), so `OPS_DIGEST_BASE_URL` is what makes those links useful —
 * e.g. `http://192.168.0.109` on a LAN, or a real hostname once the stack has one.
 *
 * Read at call time rather than module load, so a change takes effect without a rebuild and
 * the behaviour is testable. Note the ports are appended: with a reverse proxy on standard
 * ports the links would need to be overridden here.
 */
const digestLinks = (): {
  dashboard: string;
  prometheus: string;
  alertmanager: string;
} => {
  const base = (process.env.OPS_DIGEST_BASE_URL ?? "http://localhost").replace(
    /\/+$/,
    "",
  );

  return {
    dashboard: `${base}:3001/d/xpay-s13`,
    prometheus: `${base}:9090/alerts`,
    alertmanager: `${base}:9093`,
  };
};

const renderDigestHtml = (sections: DigestSection[]): string => {
  const links = digestLinks();
  const blocks = sections
    .map((section) => {
      const badge = STATUS_STYLE[section.status];
      const rows = section.rows
        .map(
          (row) => `
            <tr>
              <td style="padding:3px 12px 3px 0;font-size:13px;color:#333;white-space:nowrap;">${escapeHtml(
                row.label,
              )}</td>
              <td style="padding:3px 0;font-size:13px;color:#555;">${escapeHtml(row.detail ?? "")}</td>
            </tr>`,
        )
        .join("");

      return `
      <div style="margin:0 0 18px;">
        <h3 style="margin:0 0 4px;font-size:15px;color:#111;">
          ${escapeHtml(section.title)}
          <span style="font-size:11px;font-weight:normal;color:${badge.color};border:1px solid ${badge.color};border-radius:10px;padding:1px 7px;margin-left:6px;">${badge.text}</span>
        </h3>
        <p style="margin:0 0 6px;font-size:13px;color:#555;">${escapeHtml(section.summary)}</p>
        ${rows ? `<table style="border-collapse:collapse;">${rows}</table>` : ""}
      </div>`;
    })
    .join("");

  return `
  <!DOCTYPE html>
  <html lang="en">
  <head><meta charset="UTF-8"><title>IBD ops digest</title></head>
  <body style="margin:0;padding:16px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#333;">
    <div style="max-width:680px;margin:0 auto;background:#fff;border-radius:8px;padding:24px 20px;">
      <h2 style="margin:0 0 2px;font-size:19px;">Daily monitoring digest</h2>
      <p style="margin:0 0 18px;font-size:12px;color:#888;">
        spec 041 §13 · one snapshot a day, sent at 03:00 Asia/Karachi. Alerts that matter
        *now* are emailed separately by Alertmanager the moment they fire.
      </p>
      ${blocks}
      <p style="font-size:12px;color:#999;line-height:1.6;">
        <a href="${links.dashboard}">Dashboard</a> ·
        <a href="${links.prometheus}">Prometheus alerts</a> ·
        <a href="${links.alertmanager}">Alertmanager (silences)</a>
      </p>
    </div>
  </body>
  </html>`;
};

// ── The job ──────────────────────────────────────────────────────────────────────────────

/**
 * Collects, renders and emails the digest.
 *
 * Recipients come from `OPS_DIGEST_RECIPIENTS`, falling back to `ADMIN_EMAIL` — the same
 * precedence the D5 report uses. Missing recipients is an explicit `error` log rather than a
 * silent skip: an ops safety net that quietly stops existing is worse than none.
 *
 * Never throws, and sends **even when Prometheus is unreachable** — a digest that says
 * "I could not ask" is the whole point of not trusting `0`.
 */
export const sendOpsDigest = async (): Promise<void> => {
  // **Opt-in, and off by default since 2026-09-26.** The digest reads Prometheus, and the
  // monitoring stack is unwired (built and verified, but not deployed — spec 041 changelog
  // 2.2g), so leaving it enabled would email "monitoring unreachable" every morning at 03:05.
  // Re-enabling it is one variable (`OPS_DIGEST_ENABLED=true`) once the stack is hosted again;
  // nothing in this file has to change.
  if (process.env.OPS_DIGEST_ENABLED !== "true") {
    logger.info(
      "[OpsDigest] Daily digest not enabled (set OPS_DIGEST_ENABLED=true to send it)",
    );
    return;
  }

  const configured = (process.env.OPS_DIGEST_RECIPIENTS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const recipients = configured.length
    ? configured
    : [process.env.ADMIN_EMAIL].filter((value): value is string =>
        Boolean(value),
      );

  if (recipients.length === 0) {
    logger.error(
      "[OpsDigest] No recipients configured (OPS_DIGEST_RECIPIENTS / ADMIN_EMAIL)",
    );
    return;
  }

  try {
    const input = await collectDigestInput();
    const digest = buildOpsDigest(input);

    if (!input.reachable) {
      logger.error(
        "[OpsDigest] Prometheus did not answer — sending a digest that says so",
        {
          reason: input.unreachableReason,
        },
      );
    } else if (digest.hasFindings) {
      logger.error("[OpsDigest] Digest needs a look", {
        sections: digest.sections
          .filter((entry) => entry.status === "findings")
          .map((entry) => `${entry.title}: ${entry.summary}`),
      });
    }

    for (const recipient of recipients) {
      await sendOpsAlertEmail(recipient, digest.subject, digest.html);
    }

    logger.info("[OpsDigest] Daily digest sent", {
      recipients: recipients.length,
      hasFindings: digest.hasFindings,
      alerts: input.alerts.length,
      prometheusReachable: input.reachable,
    });
  } catch (error) {
    // The mailer itself failed — logged with the same shape every other job uses.
    logger.error("[OpsDigest] Daily digest failed", {
      error: describeError(error),
    });
  }
};
