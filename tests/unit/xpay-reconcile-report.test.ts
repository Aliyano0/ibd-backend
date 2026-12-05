/**
 * D5 daily reconciliation report (spec 041 §12.7).
 *
 * The report is the last line of defence for money that the guards, the ledger and
 * the sweeps all missed, so two properties matter beyond formatting:
 *
 *  1. A **quiet day must look quiet** — every section reports "0 — clean" rather
 *     than disappearing, so an empty report is still evidence that the job ran.
 *  2. An **untracked section must never raise a false alarm** — out-of-order
 *     anomalies have no data source without a metrics backend, and labelling that
 *     as "needs review" every single day would train everyone to ignore the report.
 */

import { jest } from "@jest/globals";
import {
  buildReconcileReport,
  type ReconcileReportInput,
} from "@jobs/xpay-reconcile-report.job.js";

const emptyInput = (): ReconcileReportInput => ({
  strandedIntents: [],
  amountMismatches: [],
  paidAfterCancel: [],
  orderTotalChanged: [],
  deadLettered: [],
  acceptedUnapplied: [],
});

describe("buildReconcileReport (spec 041 §12.7 / D5)", () => {
  describe("a clean day", () => {
    it("dates the report by the shop's calendar, in the subject and the body alike", () => {
      jest.useFakeTimers().setSystemTime(new Date("2026-12-05T22:00:00Z"));
      try {
        const report = buildReconcileReport({
          strandedIntents: [],
          amountMismatches: [],
          paidAfterCancel: [],
          orderTotalChanged: [],
          deadLettered: [],
          acceptedUnapplied: [],
        });
        expect(report.subject).toContain("(2026-12-06)");
        expect(report.html).toContain("6 December 2026 at 3:00 am");
      } finally {
        jest.useRealTimers();
      }
    });

    it("reports no findings and says so plainly", () => {
      const report = buildReconcileReport(emptyInput());

      expect(report.hasFindings).toBe(false);
      expect(report.subject).toContain("all clean");
      expect(report.html).toContain("No money is unaccounted for");
    });

    it("still lists every section, so a quiet report is evidence the job ran", () => {
      const report = buildReconcileReport(emptyInput());
      const titles = report.sections.map((entry) => entry.title);

      expect(titles).toContain("AMOUNT_MISMATCH — refund owed");
      expect(titles).toContain("PAID_AFTER_CANCEL — refund or re-fulfil decision");
      expect(titles).toContain("Dead-lettered webhook events (never applied)");
      expect(report.sections.every((entry) => entry.rows.length === 0)).toBe(true);
    });

    it("marks the sections it has data for as clean, with a readable summary", () => {
      const report = buildReconcileReport(emptyInput());
      const payable = report.sections.find((entry) => entry.title.startsWith("AMOUNT_MISMATCH"));

      expect(payable?.status).toBe("clean");
      expect(payable?.summary).toBe("0 — clean");
    });
  });

  describe("a day with money at risk", () => {
    it("flags an amount mismatch and includes the detail an operator needs", () => {
      const report = buildReconcileReport({
        ...emptyInput(),
        amountMismatches: [{ label: "order=ord_1", detail: "sent=1649 charged=1650" }],
      });

      expect(report.hasFindings).toBe(true);
      // Single finding → named in the subject so it can be triaged at a glance.
      expect(report.subject).toContain("needs review: AMOUNT_MISMATCH");
      expect(report.subject).not.toContain("all clean");

      const section = report.sections.find((entry) => entry.title.startsWith("AMOUNT_MISMATCH"));
      expect(section?.status).toBe("findings");
      expect(section?.rows[0]?.label).toBe("order=ord_1");
      expect(section?.rows[0]?.detail).toBe("sent=1649 charged=1650");

      // The rendered email must actually contain the row, not just count it.
      expect(report.html).toContain("order=ord_1");
      expect(report.html).toContain("sent=1649 charged=1650");
      expect(report.html).toContain("AMOUNT_MISMATCH");
    });

    it("treats a dead-lettered event as the most serious finding", () => {
      // This is the only section that can reveal a paid order sitting unfulfilled.
      const report = buildReconcileReport({
        ...emptyInput(),
        deadLettered: [
          {
            label: "composed:abc",
            detail: "PAYMENT_INTENT_NOTIFICATION order=ord_9 attempts=8 err=timeout",
          },
        ],
      });

      const section = report.sections.find((entry) => entry.title.startsWith("Dead-lettered"));
      expect(section?.status).toBe("findings");
      expect(report.html).toContain("composed:abc");
      expect(report.hasFindings).toBe(true);
    });

    it("counts findings across multiple sections in the subject", () => {
      const report = buildReconcileReport({
        ...emptyInput(),
        amountMismatches: [{ label: "order=a" }],
        paidAfterCancel: [{ label: "order=b" }],
        orderTotalChanged: [{ label: "order=c" }],
      });

      // Several problems → count in the subject; the body carries the detail.
      expect(report.subject).toContain("3 sections need review");
      expect(report.subject).not.toContain("all clean");
    });

    it("names the single problem in the subject, because that is what gets triaged", () => {
      const report = buildReconcileReport({
        ...emptyInput(),
        orderTotalChanged: [{ label: "order=only_one" }],
      });

      expect(report.subject).toContain("ORDER_TOTAL_CHANGED");
      expect(report.subject).toContain("needs review");
    });

    it("downgrades a section back to clean when its findings are resolved", () => {
      const withFinding = buildReconcileReport({
        ...emptyInput(),
        paidAfterCancel: [{ label: "order=a" }],
      });
      const resolved = buildReconcileReport(emptyInput());

      expect(withFinding.hasFindings).toBe(true);
      expect(resolved.hasFindings).toBe(false);
    });
  });

  describe("the untracked section", () => {
    it("never counts as a finding", () => {
      // Out-of-order anomalies have no queryable source (logs only). Reporting them
      // as "needs review" daily would train operators to ignore the digest.
      const report = buildReconcileReport(emptyInput());
      const section = report.sections.find((entry) => entry.title.startsWith("Out-of-order"));

      expect(section?.status).toBe("untracked");
      expect(report.hasFindings).toBe(false);
      expect(report.subject).toContain("all clean");
    });

    it("says how to find the data instead of implying zero", () => {
      const report = buildReconcileReport(emptyInput());
      const section = report.sections.find((entry) => entry.title.startsWith("Out-of-order"));

      expect(section?.summary).toContain("not tracked");
      expect(section?.summary).toContain("out_of_order");
      // Since the counter now exists (§13), the summary must hand the operator the exact
      // query to run — "not tracked" alone would still leave them with nothing to click.
      expect(section?.summary).toContain("increase(xpay_webhook_out_of_order_total[1d])");
    });
  });
});
