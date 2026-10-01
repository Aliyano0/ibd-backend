/**
 * Daily monitoring digest (spec 041 §13).
 *
 * The digest is the one message an operator reads when nothing is on fire, so the property
 * that matters most is not formatting — it is that **silence only ever means good news**:
 *
 *  1. A quiet day must say so plainly, with every section present (an empty digest is still
 *     evidence the job ran).
 *  2. An **unreachable** Prometheus must never produce an "all clear" subject. If it could,
 *     the digest would be most reassuring exactly when it knows least.
 *  3. `pending` rules are listed but are not treated as incidents — they have not fired, and
 *     Alertmanager will never email about them, which is the half of the picture only this
 *     digest shows.
 */

import {
  buildOpsDigest,
  sendOpsDigest,
  type DigestInput,
} from "@jobs/ops-digest.job.js";

const quietInput = (overrides: Partial<DigestInput> = {}): DigestInput => ({
  reachable: true,
  scrapeUp: 1,
  alerts: [],
  gauges: { breaker: 0, stuck: 0, deadLetter: 0 },
  activity: [
    { label: "Webhooks received", value: 12 },
    { label: "Payments fulfilled", value: 3 },
  ],
  ...overrides,
});

describe("buildOpsDigest (spec 041 §13)", () => {
  describe("a quiet day", () => {
    it("says so plainly", () => {
      const digest = buildOpsDigest(quietInput());

      expect(digest.hasFindings).toBe(false);
      expect(digest.subject).toContain("all clear");
    });

    it("still carries every section, so a quiet digest is evidence the job ran", () => {
      const digest = buildOpsDigest(quietInput());

      expect(digest.sections.map((section) => section.title)).toEqual([
        "Monitoring",
        "Alerts right now",
        "Scrape",
        "Standing conditions",
        "Activity (last 24 h)",
      ]);
      expect(
        digest.sections.every((section) => section.status === "clean"),
      ).toBe(true);
    });

    it("renders the numbers rather than just counting them", () => {
      const digest = buildOpsDigest(quietInput());

      expect(digest.html).toContain("Daily monitoring digest");
      expect(digest.html).toContain("Webhooks received");
      expect(digest.html).toContain("12");
      expect(digest.html).toContain("3");
    });
  });

  describe("things that are standing", () => {
    it("a firing alert needs a look and is named in the subject", () => {
      const digest = buildOpsDigest(
        quietInput({
          alerts: [
            {
              name: "XPayAmountMismatch",
              severity: "critical",
              state: "firing",
            },
          ],
        }),
      );

      expect(digest.hasFindings).toBe(true);
      expect(digest.subject).toContain("Alerts right now");
      expect(digest.subject).not.toContain("all clear");

      const section = digest.sections.find(
        (entry) => entry.title === "Alerts right now",
      );
      expect(section?.status).toBe("findings");
      expect(section?.summary).toBe("1 firing · 0 pending");
      expect(section?.rows[0]?.label).toBe("XPayAmountMismatch [critical]");
      expect(digest.html).toContain("XPayAmountMismatch");
    });

    it("a pending rule is listed but is not treated as an incident", () => {
      // Pending has not crossed its `for:` yet — Alertmanager will never email about it,
      // which is exactly why the digest shows it.
      const digest = buildOpsDigest(
        quietInput({
          alerts: [
            {
              name: "XPayIntentCreateP95Slow",
              severity: "warning",
              state: "pending",
            },
          ],
        }),
      );

      expect(digest.hasFindings).toBe(false);
      expect(digest.subject).toContain("all clear");

      const section = digest.sections.find(
        (entry) => entry.title === "Alerts right now",
      );
      expect(section?.status).toBe("clean");
      expect(section?.summary).toBe("0 firing · 1 pending");
      expect(digest.html).toContain("XPayIntentCreateP95Slow");
    });

    it("an open breaker is a standing condition worth waking up for", () => {
      const digest = buildOpsDigest(
        quietInput({ gauges: { breaker: 2, stuck: 0, deadLetter: 0 } }),
      );

      expect(digest.hasFindings).toBe(true);
      expect(digest.subject).toContain("Standing conditions");

      const section = digest.sections.find(
        (entry) => entry.title === "Standing conditions",
      );
      expect(section?.status).toBe("findings");
      expect(digest.html).toContain("OPEN");
    });

    it("a stuck payment or a dead-letter backlog also counts", () => {
      const stuck = buildOpsDigest(
        quietInput({ gauges: { breaker: 0, stuck: 4, deadLetter: 0 } }),
      );
      const deadLetter = buildOpsDigest(
        quietInput({ gauges: { breaker: 0, stuck: 0, deadLetter: 1 } }),
      );

      expect(stuck.hasFindings).toBe(true);
      expect(deadLetter.hasFindings).toBe(true);
      expect(stuck.html).toContain("Payments stuck &gt; 2 h");
    });

    it("a scrape that is down is reported as stale, not as zero", () => {
      const digest = buildOpsDigest(quietInput({ scrapeUp: 0 }));

      const section = digest.sections.find((entry) => entry.title === "Scrape");
      expect(section?.status).toBe("findings");
      expect(section?.summary).toContain("stale");
      expect(digest.hasFindings).toBe(true);
    });
  });

  describe("when Prometheus does not answer", () => {
    const unreachable = buildOpsDigest({
      reachable: false,
      unreachableReason: "TypeError: fetch failed",
      scrapeUp: null,
      alerts: [],
      gauges: { breaker: null, stuck: null, deadLetter: null },
      activity: [{ label: "Webhooks received", value: null }],
    });

    it('never says "all clear" — the loudest failure mode of a digest', () => {
      expect(unreachable.hasFindings).toBe(true);
      expect(unreachable.subject).not.toContain("all clear");
      expect(unreachable.subject).toContain("Monitoring");
    });

    it("says the numbers are missing rather than zero", () => {
      const section = unreachable.sections.find(
        (entry) => entry.title === "Monitoring",
      );

      expect(section?.status).toBe("unreachable");
      expect(section?.summary).toContain("fetch failed");
      expect(section?.summary).toContain("missing, not zero");
    });

    it("marks the unanswerable sections as unreachable, not clean", () => {
      expect(
        unreachable.sections.find(
          (entry) => entry.title === "Activity (last 24 h)",
        )?.status,
      ).toBe("unreachable");
      expect(
        unreachable.sections.find(
          (entry) => entry.title === "Standing conditions",
        )?.status,
      ).toBe("unreachable");
    });

    it('prints "no data" per row instead of a misleading 0', () => {
      expect(unreachable.html).toContain("no data");
    });
  });

  it("escapes values that came from outside the process", () => {
    const digest = buildOpsDigest(
      quietInput({
        alerts: [
          {
            name: "<script>alert(1)</script>",
            severity: "warning",
            state: "firing",
          },
        ],
      }),
    );

    expect(digest.html).not.toContain("<script>");
    expect(digest.html).toContain("&lt;script&gt;");
  });

  describe("the links in the email", () => {
    const original = process.env.OPS_DIGEST_BASE_URL;

    afterEach(() => {
      process.env.OPS_DIGEST_BASE_URL = original;
    });

    it("defaults to the local stack", () => {
      delete process.env.OPS_DIGEST_BASE_URL;

      const digest = buildOpsDigest(quietInput());

      expect(digest.html).toContain("http://localhost:3001/d/xpay-s13");
      expect(digest.html).toContain("http://localhost:9090/alerts");
      expect(digest.html).toContain("http://localhost:9093");
    });

    it("follows OPS_DIGEST_BASE_URL, because the email is read away from the stack", () => {
      // The common case: the digest arrives on a phone, where `localhost` is the phone.
      process.env.OPS_DIGEST_BASE_URL = "http://192.168.0.109/";

      const digest = buildOpsDigest(quietInput());

      expect(digest.html).toContain("http://192.168.0.109:3001/d/xpay-s13");
      expect(digest.html).toContain("http://192.168.0.109:9090/alerts");
      expect(digest.html).toContain("http://192.168.0.109:9093");
      // A trailing slash must not leak into the link as a double slash.
      expect(digest.html).not.toContain("192.168.0.109/:3001");
    });
  });
});

describe("sendOpsDigest guards", () => {
  const original = {
    enabled: process.env.OPS_DIGEST_ENABLED,
    recipients: process.env.OPS_DIGEST_RECIPIENTS,
    admin: process.env.ADMIN_EMAIL,
  };

  afterEach(() => {
    process.env.OPS_DIGEST_ENABLED = original.enabled;
    process.env.OPS_DIGEST_RECIPIENTS = original.recipients;
    process.env.ADMIN_EMAIL = original.admin;
  });

  it("returns quietly when explicitly disabled, without touching Prometheus", async () => {
    process.env.OPS_DIGEST_ENABLED = "false";

    await expect(sendOpsDigest()).resolves.toBeUndefined();
  });

  it("stays silent when OPS_DIGEST_ENABLED is unset — it is opt-in while the stack is unwired", async () => {
    // The regression this pins: treating "unset" as enabled would email "Prometheus unreachable"
    // every morning at 03:05 in any deployment without the monitoring stack (spec 041, 2.2g).
    delete process.env.OPS_DIGEST_ENABLED;
    process.env.OPS_DIGEST_RECIPIENTS = "ops@example.com";

    await expect(sendOpsDigest()).resolves.toBeUndefined();
  });

  it("logs an error instead of throwing when no recipient is configured", async () => {
    // An ops safety net that quietly stops existing is worse than none, so this path is an
    // explicit error log — and it still must not throw into the scheduler.
    process.env.OPS_DIGEST_ENABLED = "true";
    process.env.OPS_DIGEST_RECIPIENTS = "";
    delete process.env.ADMIN_EMAIL;

    await expect(sendOpsDigest()).resolves.toBeUndefined();
  });
});
