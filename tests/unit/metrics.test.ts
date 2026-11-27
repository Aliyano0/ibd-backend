/**
 * The Prometheus metrics endpoint (spec 041 §13).
 *
 * Two properties are worth pinning, and neither needs a database:
 *
 *  · **The §13 series exist under the names the alert rules will use.** A rename is a
 *    silently broken alert — the dashboard stays green because nothing is being
 *    recorded — which is the worst class of monitoring bug, so the names are asserted
 *    rather than trusted.
 *  · **The endpoint fails closed.** Without `METRICS_TOKEN` it must be indistinguishable
 *    from a route that does not exist, so a deployment that was never given the token
 *    cannot publish order counts, payment volumes and heap sizes to the internet.
 */

import express from "express";
import request from "supertest";
import { jest } from "@jest/globals";

jest.mock("@utils/logger.js");

import { renderMetrics, xpayMetrics } from "@utils/metrics.js";
import metricsRoutes from "@routes/metrics.routes.js";
// Importing the client is not incidental: it **registers** `xpay_breaker_state`, exactly
// as boot does when the router pulls in the controller → service → client graph. Without
// this import the gauge is absent from the scrape, which is how this was discovered.
import { xpayBreaker } from "@services/xpay.client.js";

const buildApp = () => {
  const app = express();
  app.use("/metrics", metricsRoutes);
  return app;
};

const app = buildApp();

/** Runs `fn` with `METRICS_TOKEN` set to `value` (or unset), then restores it. */
const withToken = async (value: string | undefined, fn: () => Promise<void>): Promise<void> => {
  const original = process.env.METRICS_TOKEN;

  if (value === undefined) delete process.env.METRICS_TOKEN;
  else process.env.METRICS_TOKEN = value;

  try {
    await fn();
  } finally {
    if (original === undefined) delete process.env.METRICS_TOKEN;
    else process.env.METRICS_TOKEN = original;
  }
};

describe("GET /metrics (spec 041 §13)", () => {
  it("is indistinguishable from a missing route when no token is configured", async () => {
    await withToken(undefined, async () => {
      const response = await request(app).get("/metrics").expect(404);

      // With no token configured the route does not announce itself (404, not 401). Once a token
      // exists, missing/wrong credentials get a 401 challenge — see the next test.
      expect(response.body.success).toBe(false);
    });
  });

  it("challenges a wrong or missing token with 401 and WWW-Authenticate", async () => {
    await withToken("a-long-test-token", async () => {
      const challenge = await request(app).get("/metrics").expect(401);
      expect(challenge.headers["www-authenticate"]).toContain("Basic");
      await request(app).get("/metrics").set("Authorization", "Bearer wrong-token").expect(401);
      await request(app).get("/metrics").set("Authorization", "Basic abc").expect(401);
      await request(app).get("/metrics").auth("grafana", "wrong-token").expect(401);
    });
  });

  it("serves Prometheus text format to the configured token", async () => {
    await withToken("a-long-test-token", async () => {
      const response = await request(app)
        .get("/metrics")
        .set("Authorization", "Bearer a-long-test-token")
        .expect(200);

      expect(response.headers["content-type"]).toContain("text/plain");
      expect(response.text).toContain("# HELP");
      // Default runtime metrics ride along on the same scrape (prefixed `ibd_`).
      expect(response.text).toContain("ibd_process_cpu_seconds_total");
    });
  });

  it("tolerates a lower-case scheme and surrounding whitespace, but never a wrong token", async () => {
    await withToken("a-long-test-token", async () => {
      await request(app)
        .get("/metrics")
        .set("Authorization", "bearer a-long-test-token")
        .expect(200);
      await request(app)
        .get("/metrics")
        .set("Authorization", "Bearer  a-long-test-token ")
        .expect(200);
      await request(app)
        .get("/metrics")
        .set("Authorization", "Bearer Bearer a-long-test-token")
        .expect(401);
      await request(app)
        .get("/metrics")
        .set("Authorization", "Bearer a-long-test-toke")
        .expect(401);
    });
  });

  it("accepts the token as the Basic-auth password, whatever the username", async () => {
    await withToken("a-long-test-token", async () => {
      await request(app).get("/metrics").auth("grafana", "a-long-test-token").expect(200);
      await request(app).get("/metrics").auth("", "a-long-test-token").expect(200);
      await request(app).get("/metrics").auth("a-long-test-token", "").expect(401);
    });
  });

  it("exports the §13 series names the alert rules depend on", async () => {
    const { body } = await renderMetrics();

    // If one of these is renamed, the corresponding Grafana alert silently stops
    // firing — hence an explicit list rather than a spot check.
    for (const name of [
      "xpay_intent_create_total",
      "xpay_intent_create_duration_seconds",
      "xpay_webhook_received_total",
      "xpay_webhook_duplicate_total",
      "xpay_webhook_failed_total",
      "xpay_webhook_invalid_signature_total",
      "xpay_webhook_environment_mismatch_total",
      "xpay_webhook_out_of_order_total",
      "xpay_webhook_unknown_order_ref_total",
      "xpay_webhook_dead_letter_total",
      "xpay_webhook_apply_attempts",
      "xpay_payment_paid_total",
      "xpay_payment_failed_total",
      "xpay_payment_abandoned_total",
      "xpay_amount_mismatch_total",
      "xpay_paid_after_cancel_total",
      "xpay_order_total_changed_total",
      "xpay_indeterminate_total",
      "xpay_attempt_cap_hit_total",
      "xpay_intent_lock_contention_total",
      "xpay_reconcile_applied_total",
      "xpay_reconcile_errors_total",
      "xpay_reconcile_report_sent_total",
      "xpay_breaker_state",
      "xpay_pending_older_than_2h",
      "xpay_webhook_dead_letter_backlog",
    ]) {
      // Matched against the `# TYPE` declaration rather than a data line, because a
      // labelled family emits **no** data line until its first observation — on a fresh
      // process `xpay_intent_create_total` has no series at all, only this declaration.
      // The name still anchors to the start of a line and is followed by a space, so
      // `xpay_webhook_failed` cannot be satisfied by `xpay_webhook_failed_total`.
      expect(body).toMatch(new RegExp(`^# TYPE ${name} `, "m"));
    }

    // The declared type matters as much as the name: `rate()` is only valid on a counter
    // and `histogram_quantile` only on a histogram, so a type change breaks an alert
    // expression even though the series name still exists.
    expect(body).toMatch(/^# TYPE xpay_intent_create_total counter$/m);
    expect(body).toMatch(/^# TYPE xpay_intent_create_duration_seconds histogram$/m);
    expect(body).toMatch(/^# TYPE xpay_webhook_apply_attempts histogram$/m);
    expect(body).toMatch(/^# TYPE xpay_breaker_state gauge$/m);
    expect(body).toMatch(/^# TYPE xpay_pending_older_than_2h gauge$/m);
    expect(body).toMatch(/^# TYPE xpay_webhook_dead_letter_backlog gauge$/m);
  });

  it("records intent-create outcomes under one series with a result label", async () => {
    xpayMetrics.intentCreate.inc({ result: "success" });
    xpayMetrics.intentCreate.inc({ result: "failure" }, 2);

    const { body } = await renderMetrics();

    expect(body).toContain('xpay_intent_create_total{result="success"} 1');
    expect(body).toContain('xpay_intent_create_total{result="failure"} 2');
  });

  it("exposes the breaker state as a number Grafana can alert on", async () => {
    const { body } = await renderMetrics();

    // A number, not a label value, because an alert expression must be able to compare
    // it: 0 = CLOSED, 1 = HALF_OPEN, 2 = OPEN. The gauge reads the breaker on scrape, so
    // it stays truthful for the whole duration of an outage.
    expect(xpayBreaker.snapshot().state).toBe("CLOSED");
    expect(body).toMatch(/^xpay_breaker_state 0$/m);
  });
});
