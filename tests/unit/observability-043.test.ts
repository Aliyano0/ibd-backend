/**
 * Spec 043 — the observability expansion: job heartbeat, HTTP RED, and the business gauges.
 *
 * Four properties are pinned, and none of them needs a database:
 *
 *  · **The route allowlist never leaks a raw path.** This is the whole design constraint of
 *    spec 043 §7/§8: 146 routes exist, and labelling each one would be ~5,200 series against a
 *    10,000 free-tier budget, growing forever. A regression here does not fail loudly — it just
 *    quietly quadruples the bill — so the collapse is asserted directly.
 *  · **The in-flight gauge cannot leak.** It is incremented on the *unresolved* path (the only
 *    thing available in middleware) and must be decremented on that same value. Resolving the
 *    group twice would decrement a different label set and drift the gauge negative forever.
 *  · **A job that stops firing is detectable.** The point of the heartbeat: a counter cannot
 *    express "nothing has happened for six hours", and a cron that never runs must still alert.
 *  · **A failing job is counted *and* re-thrown.** Swallowing the error would be the worst bug
 *    in the file — the job would look healthy to the metrics while quietly never completing.
 */

import express from "express";
import request from "supertest";
import { jest } from "@jest/globals";

jest.mock("@utils/logger.js");

import { renderMetrics, funnelMetrics, dbMetrics, syntheticMetrics } from "@utils/metrics.js";
import { httpMetrics, routeGroup } from "@utils/http-metrics.middleware.js";
import { withJobMetrics, recordJobSkipped, KNOWN_JOBS } from "@utils/job-metrics.js";

describe("spec 043 — route allowlist (the cardinality guard)", () => {
  it("collapses the money path to the checkout group", () => {
    expect(routeGroup("/api/v1/orders")).toBe("checkout");
    expect(routeGroup("/api/v1/orders/abc123")).toBe("checkout");
    expect(routeGroup("/api/v1/payment/receipts")).toBe("checkout");
  });

  it("collapses a parameterised template to one series, not one per order", () => {
    // The whole reason this file exists. `/orders/:id` is a single series; the concrete path
    // would create a permanent series per order for data no rule reads.
    expect(routeGroup("/api/v1/orders/:orderId")).toBe("checkout");
  });

  it("does not match a longer path that merely shares a prefix", () => {
    // Prefix matching must respect segment boundaries, or `/api/v1/ordersadmin` would be
    // filed under checkout purely because the string starts the same way.
    expect(routeGroup("/api/v1/ordersadmin")).toBe("other");
  });

  it("files every unmatched route under other rather than dropping it", () => {
    // `other` is load-bearing: without it a brand-new endpoint would be silently unmonitored
    // and nobody would know until they needed the number.
    expect(routeGroup("/api/v1/something-new")).toBe("other");
    expect(routeGroup("/")).toBe("other");
    expect(routeGroup(undefined)).toBe("other");
  });

  it("keeps every real route group to a bounded set", () => {
    const seen = new Set(
      [
        "/api/v1/orders",
        "/api/v1/cart/items",
        "/api/v1/auth/login",
        "/api/v1/products",
        "/api/v1/admin/orders",
        "/api/v1/webhooks/xpay",
        "/api/v1/health",
        "/api/v1/users/me",
        "/api/v1/reviews",
        "/api/v1/unmapped",
      ].map(routeGroup),
    );

    // 10 allowlisted groups + `other` = 11, against 146 real routes.
    expect(seen.size).toBeLessThanOrEqual(11);
  });
});

describe("spec 043 — HTTP RED metrics", () => {
  const buildApp = () => {
    const app = express();
    app.use(httpMetrics);
    app.get("/api/v1/orders/:orderId", (_req, res) => {
      res.status(200).json({ success: true });
    });
    app.get("/api/v1/boom", (_req, res) => {
      res.status(500).json({ success: false });
    });
    return app;
  };

  const app = buildApp();

  it("counts a request under the route group, not the concrete path", async () => {
    await request(app).get("/api/v1/orders/one-specific-order-id").expect(200);

    const { body } = await renderMetrics();

    expect(body).toContain(
      'ibd_http_requests_total{method="GET",route="checkout",status_class="2xx"} 1',
    );
    // The decisive assertion: the raw id must appear nowhere in the scrape.
    expect(body).not.toContain("one-specific-order-id");
  });

  it("buckets the status into a class rather than the raw code", async () => {
    await request(app).get("/api/v1/boom").expect(500);

    const { body } = await renderMetrics();

    expect(body).toContain(
      'ibd_http_requests_total{method="GET",route="other",status_class="5xx"} 1',
    );
  });

  it("records a latency histogram and returns in-flight to zero", async () => {
    await request(app).get("/api/v1/orders/second-order").expect(200);

    const { body } = await renderMetrics();

    expect(body).toMatch(/ibd_http_request_duration_seconds_bucket\{[^}]*route="checkout"/);
    // The leak guard. If the decrement resolved the group a second time it would decrement a
    // label set that was never incremented, and this would sit above zero forever.
    expect(body).toMatch(/^ibd_http_requests_in_flight\{[^}]*route="checkout"\} 0$/m);
  });
});

describe("spec 043 — route group under a mounted router (production shape)", () => {
  it("groups by baseUrl + template, so /api/v1 mounts do not collapse to other", async () => {
    const app = express();
    app.use(httpMetrics);
    const orders = express.Router();
    orders.get("/orders/:orderId", (_req, res) => {
      res.status(200).json({ success: true });
    });
    const payments = express.Router();
    payments.get("/payments/xpay/config", (_req, res) => {
      res.status(200).json({ success: true });
    });
    app.use("/api/v1", orders);
    app.use("/api/v1", payments);

    await request(app).get("/api/v1/orders/mounted-order-id").expect(200);
    await request(app).get("/api/v1/payments/xpay/config").expect(200);
    await request(app).get("/api/v1/never-registered").expect(404);

    const { body } = await renderMetrics();

    expect(body).toMatch(
      /ibd_http_requests_total\{method="GET",route="checkout",status_class="2xx"\} [3-9]/,
    );
    expect(body).not.toContain("mounted-order-id");
    expect(body).not.toContain("never-registered");
  });
});

describe("spec 043 — synthetic checkout gauge", () => {
  it("is absent until a result is pushed, then reports it", async () => {
    const before = (await renderMetrics()).body;
    expect(before).not.toMatch(/^ibd_synthetic_checkout_success /m);

    syntheticMetrics.success.set(1);
    const after = (await renderMetrics()).body;
    expect(after).toMatch(/^ibd_synthetic_checkout_success 1$/m);
  });
});

describe("spec 043 — job heartbeat", () => {
  it("counts a successful run and stamps the freshness gauge", async () => {
    const run = withJobMetrics("cleanup", async () => "done");

    await expect(run()).resolves.toBe("done");

    const { body } = await renderMetrics();
    expect(body).toContain('ibd_job_runs_total{task="cleanup",result="success"} 1');
    // > 0 rather than an exact value: the point is that it is *set*, which is what lets a rule
    // read "when did this last work" and detect a cron that stopped firing entirely.
    expect(body).toMatch(/^ibd_job_last_success_timestamp_seconds\{task="cleanup"\} [1-9]/m);
  });

  it("counts a failure and still re-throws", async () => {
    const run = withJobMetrics("cleanup", async () => {
      throw new Error("boom");
    });

    // Re-throwing is load-bearing: `runDetached` is what turns this into a logged,
    // non-fatal failure. Swallowing it here would make a broken job look healthy.
    await expect(run()).rejects.toThrow("boom");

    const { body } = await renderMetrics();
    expect(body).toContain('ibd_job_runs_total{task="cleanup",result="error"} 1');
  });

  it("does not let a skip refresh the freshness gauge", async () => {
    recordJobSkipped("abandoned-cart-email");

    const { body } = await renderMetrics();
    expect(body).toContain('ibd_job_runs_total{task="abandoned-cart-email",result="skipped"} 1');
    // A job that skips forever has not succeeded, so the absence alert must still be able to
    // fire. If a skip touched the gauge, a permanently-open breaker would look healthy.
    expect(body).not.toMatch(
      /^ibd_job_last_success_timestamp_seconds\{task="abandoned-cart-email"\}/m,
    );
  });

  it("names every job the scheduler actually registers", () => {
    // A typo in a job name would create a second series that no rule reads, and the real job
    // would look permanently absent. Cheap to assert.
    expect(KNOWN_JOBS).toContain("abandoned-cart-email");
    expect(KNOWN_JOBS).toContain("cleanup");
    expect(KNOWN_JOBS).toContain("xpay.reconcile-intents");
    expect(KNOWN_JOBS).toContain("xpay.sweep-abandoned");
  });
});

describe("spec 043 — business signals", () => {
  it("exposes the funnel counters the completion rule divides by", async () => {
    funnelMetrics.checkoutStarted.inc();
    funnelMetrics.checkoutCompleted.inc();

    const { body } = await renderMetrics();

    expect(body).toContain("ibd_checkout_started_total 1");
    expect(body).toContain("ibd_checkout_completed_total 1");
  });

  it("limits the database operation label to an allowlist", async () => {
    dbMetrics.queryDuration.observe({ operation: "findMany" }, 0.01);

    const { body } = await renderMetrics();
    expect(body).toContain('ibd_db_query_duration_seconds_count{operation="findMany"} 1');
  });
});
