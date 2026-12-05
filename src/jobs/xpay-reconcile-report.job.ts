/**
 * D5 — daily money-reconciliation report (spec 041 §12.7).
 *
 * One email a day that answers *"is any money unaccounted for?"* — the catch-all
 * for anything the guards, the ledger and the sweeps failed to catch. Empty
 * sections print "0 — clean", so a quiet report is meaningful, and the **absence**
 * of the report is itself a signal.
 *
 * The section list is built by a pure function, so the report logic is testable
 * without a database and its wording is reviewable in one place.
 */

import { prisma } from "@config/database.js";
import { XPAY_CONFIG } from "@config/xpay.js";
import { sendXPayReconcileReportEmail } from "@services/email.service.js";
import {
  reportEmailHtml,
  type ReportEmailSection,
} from "@services/email/templates/staff-report.js";
import { karachiDateTime } from "@services/email/templates/shared.js";
import { describeError } from "@utils/describe-error.js";
import { xpayMetrics } from "@utils/metrics.js";
import logger from "@utils/logger.js";

export interface ReportRow {
  label: string;
  detail?: string;
}

export interface ReportSection {
  title: string;
  /** `clean` = nothing found · `findings` = needs a human · `untracked` = no data source */
  status: "clean" | "findings" | "untracked";
  summary: string;
  rows: ReportRow[];
}

export interface ReconcileReportInput {
  strandedIntents: ReportRow[];
  amountMismatches: ReportRow[];
  paidAfterCancel: ReportRow[];
  orderTotalChanged: ReportRow[];
  deadLettered: ReportRow[];
  acceptedUnapplied: ReportRow[];
}

const STATUS: Record<ReportSection["status"], Pick<ReportEmailSection, "state" | "tone">> = {
  clean: { state: "clean", tone: "ok" },
  findings: { state: "NEEDS REVIEW", tone: "attention" },
  untracked: { state: "not tracked", tone: "unknown" },
};

const section = (title: string, rows: ReportRow[], cleanSummary: string): ReportSection =>
  rows.length > 0
    ? { title, status: "findings", summary: `${rows.length} to review`, rows }
    : { title, status: "clean", summary: cleanSummary, rows: [] };

/**
 * Builds the digest from already-queried rows.
 *
 * Pure on purpose: "what counts as needing attention" is a judgement call that
 * should be reviewable in one place and testable without a database.
 */
export const buildReconcileReport = (
  input: ReconcileReportInput,
): { subject: string; html: string; hasFindings: boolean; sections: ReportSection[] } => {
  const sections: ReportSection[] = [
    section(
      "Non-terminal PaymentIntents older than 1 h",
      input.strandedIntents,
      "0 — clean (every attempt has reached a final state)",
    ),
    section("AMOUNT_MISMATCH — refund owed", input.amountMismatches, "0 — clean"),
    section("PAID_AFTER_CANCEL — refund or re-fulfil decision", input.paidAfterCancel, "0 — clean"),
    section("ORDER_TOTAL_CHANGED — review before shipping", input.orderTotalChanged, "0 — clean"),
    section(
      "Dead-lettered webhook events (never applied)",
      input.deadLettered,
      "0 — clean (every delivered event was applied)",
    ),
    section(
      "Accepted-but-unapplied webhook events",
      input.acceptedUnapplied,
      "0 — clean (nothing queued)",
    ),
    {
      title: "Out-of-order webhook anomalies (xpay.webhook.out_of_order)",
      status: "untracked",
      summary:
        "not tracked by this report (it has no queryable source) — it is counted by the " +
        "metrics endpoint instead: query `increase(xpay_webhook_out_of_order_total[1d])` " +
        "in Grafana. The log line (`metric: xpay.webhook.out_of_order`) stays the forensic " +
        "record.",
      rows: [],
    },
  ];

  const attention = sections.filter((entry) => entry.status === "findings");
  const generatedAt = new Date();
  // The shop's own date: the job runs at night in Karachi, when the server (on UTC) is still on the day before
  const day = generatedAt.toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });

  // The subject is what gets triaged from a phone lock screen, so a single problem
  // is named outright. With several, a count keeps it readable — the body has the
  // detail either way.
  const subject =
    attention.length === 0
      ? `[IBD] XPay daily reconciliation — all clean (${day})`
      : attention.length === 1
        ? `[IBD] XPay daily reconciliation — needs review: ${attention[0]!.title} (${day})`
        : `[IBD] XPay daily reconciliation — ${attention.length} sections need review (${day})`;

  return {
    subject,
    html: reportEmailHtml({
      title: subject,
      heading: "Online payment reconciliation",
      intro: `Generated ${karachiDateTime(generatedAt)} (Karachi time).${
        attention.length ? "" : " No money is unaccounted for."
      }`,
      attention: attention.length
        ? `Needs review: ${attention.map((entry) => entry.title).join(" · ")}`
        : undefined,
      sections: sections.map((entry) => ({
        title: entry.title,
        summary: entry.summary,
        rows: entry.rows,
        ...STATUS[entry.status],
      })),
    }),
    hasFindings: attention.length > 0,
    sections,
  };
};

/** Queries the report's source data. Bounded so a bad day cannot stall the job. */
const collectReportInput = async (): Promise<ReconcileReportInput> => {
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const take = XPAY_CONFIG.reconcileBatchSize;

  const [stranded, mismatches, paidAfterCancel, totalChanged, deadLettered, unapplied] =
    await Promise.all([
      prisma.xPayPaymentAttempt.findMany({
        where: {
          piStatus: { in: ["requires_payment_method", "requires_action", "requires_capture"] },
          createdAt: { lt: hourAgo },
        },
        take,
        select: { xpayPaymentIntentId: true, orderId: true, piStatus: true, createdAt: true },
      }),
      prisma.payment.findMany({
        where: { xpayReviewFlag: "AMOUNT_MISMATCH" },
        take,
        select: { orderId: true, xpayAmountSent: true, xpayFailureMessage: true },
      }),
      prisma.payment.findMany({
        where: { xpayReviewFlag: "PAID_AFTER_CANCEL" },
        take,
        select: { orderId: true, xpayAmountSent: true },
      }),
      prisma.payment.findMany({
        where: { xpayReviewFlag: "ORDER_TOTAL_CHANGED" },
        take,
        select: { orderId: true },
      }),
      // The dead-letter view: an event XPay delivered that we never managed to
      // apply. This is the single most important section — it is the only place a
      // silently-lost fulfilment becomes visible.
      prisma.processedWebhookEvent.findMany({
        where: { processedAt: null, attempts: { gte: XPAY_CONFIG.webhookMaxAttempts } },
        take,
        select: { eventKey: true, eventType: true, orderId: true, lastError: true, attempts: true },
      }),
      prisma.processedWebhookEvent.findMany({
        where: { processedAt: null, attempts: { lt: XPAY_CONFIG.webhookMaxAttempts } },
        take,
        select: { eventKey: true, eventType: true, orderId: true, attempts: true },
      }),
    ]);

  return {
    strandedIntents: stranded.map((attempt) => ({
      label: attempt.xpayPaymentIntentId,
      detail: `order=${attempt.orderId} status=${attempt.piStatus} age=${Math.round(
        (Date.now() - attempt.createdAt.getTime()) / 60_000,
      )}m`,
    })),
    amountMismatches: mismatches.map((payment) => ({
      label: `order=${payment.orderId}`,
      detail: payment.xpayFailureMessage ?? `sent=${String(payment.xpayAmountSent)}`,
    })),
    paidAfterCancel: paidAfterCancel.map((payment) => ({
      label: `order=${payment.orderId}`,
      detail: `charged=${String(payment.xpayAmountSent)} — refund or re-fulfil`,
    })),
    orderTotalChanged: totalChanged.map((payment) => ({ label: `order=${payment.orderId}` })),
    deadLettered: deadLettered.map((event) => ({
      label: event.eventKey,
      detail: `${event.eventType} order=${event.orderId ?? "n/a"} attempts=${event.attempts} err=${
        event.lastError ?? "n/a"
      }`,
    })),
    acceptedUnapplied: unapplied.map((event) => ({
      label: event.eventKey,
      detail: `${event.eventType} order=${event.orderId ?? "n/a"} attempts=${event.attempts}`,
    })),
  };
};

/**
 * Runs the digest and emails it.
 *
 * Recipients come from `XPAY_RECONCILE_REPORT_RECIPIENTS`, falling back to
 * `ADMIN_EMAIL`. Missing recipients is an explicit `error` log rather than a
 * silent skip — an ops safety net that quietly stops existing is worse than none.
 */
export const sendXPayReconciliationReport = async (): Promise<void> => {
  if (!XPAY_CONFIG.reconcileReport.enabled) {
    logger.info("[XPayReport] Daily reconciliation report disabled");
    return;
  }

  const recipients = XPAY_CONFIG.reconcileReport.recipients.length
    ? XPAY_CONFIG.reconcileReport.recipients
    : [process.env.ADMIN_EMAIL].filter((value): value is string => Boolean(value));

  if (recipients.length === 0) {
    logger.error(
      "[XPayReport] No recipients configured (XPAY_RECONCILE_REPORT_RECIPIENTS / ADMIN_EMAIL)",
    );
    return;
  }

  try {
    const report = buildReconcileReport(await collectReportInput());

    if (report.hasFindings) {
      logger.error("[XPayReport] Reconciliation report needs review", {
        sections: report.sections
          .filter((entry) => entry.status === "findings")
          .map((entry) => `${entry.title}: ${entry.summary}`),
      });
    }

    for (const recipient of recipients) {
      await sendXPayReconcileReportEmail(recipient, report.subject, report.html);
    }

    logger.info("[XPayReport] Daily reconciliation report sent", {
      recipients: recipients.length,
      hasFindings: report.hasFindings,
      metric: "xpay.reconcile_report.sent",
    });
    // §13 (D5) alerts on the **absence** of an increase in this counter, so every sent
    // report increments it — findings or not. A report with nothing to say is exactly
    // the healthy case that must still be visible.
    xpayMetrics.reportSent.inc();
  } catch (error) {
    logger.error("[XPayReport] Daily reconciliation report failed", {
      error: describeError(error),
    });

    // §13 `xpay.reconcile.errors` — the digest is the D5 control ("the absence of the report is
    // the alarm"), so a failed send must also be visible as a counter rather than only in logs.
    xpayMetrics.reconcileErrors.inc();
  }
};
