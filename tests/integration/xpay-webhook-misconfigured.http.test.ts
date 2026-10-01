/**
 * The XPay webhook with **no HMAC secret configured** (spec 041 §7.3, §14.2 — fail closed).
 *
 * `receiveWebhook` refuses to verify at all when `XPAY_CONFIG.webhookHmacSecret` is empty and
 * answers `503 GATEWAY_MISCONFIGURED`, on the reasoning that "verifying nothing and processing
 * nothing" is the only safe answer — XPay's retries mean nothing is lost once the secret is
 * restored. It is the security-critical endpoint's failure mode, and until now nothing asserted
 * it: the unit webhook suite never mentions `GATEWAY_MISCONFIGURED` or a 503.
 *
 * **Why this is a file of its own, with no `describeDb`.** The branch depends on a *config*
 * (no secret) that no other suite can have: `tests/setup.ts` supplies placeholder secrets for
 * every suite and `XPAY_CONFIG` is frozen at import. Each test file gets its own module registry,
 * so deleting the env vars here — before anything imports the config — is the whole mechanism,
 * and no `jest.resetModules()` is involved. The guard below asserts that premise, so this suite
 * can never pass for the wrong reason (a secret that somehow still exists).
 *
 * No database: the handler returns before it touches one.
 */

import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { jest } from "@jest/globals";

jest.setTimeout(30_000);

// BEFORE any import of the config. Both names are deleted: the config falls back from
// `XPAY_API_WEBHOOK_SECRET` to `XPAY_WEBHOOK_HMAC_SECRET`.
delete process.env.XPAY_API_WEBHOOK_SECRET;
delete process.env.XPAY_WEBHOOK_HMAC_SECRET;

const { XPAY_CONFIG } = await import("@config/xpay.js");
const { XPAY_WEBHOOK_SIGNATURE_HEADER } =
  await import("@services/xpay.constants.js");
const { signXPayPayload } = await import("@services/xpay-signature.service.js");
const { default: webhookRoutes } = await import("@routes/webhook.routes.js");
const { captureRawBody } = await import("@middleware/raw-body.middleware.js");
const { errorHandler, notFoundHandler } =
  await import("@middleware/error.middleware.js");
const { requestIdMiddleware } =
  await import("@middleware/logging.middleware.js");

const API = "/api/v1";

const buildApp = () => {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: "10mb", verify: captureRawBody }));
  app.use(cookieParser());
  app.use(`${API}/webhooks`, webhookRoutes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

const app = buildApp();

/** A plausible notification — the only thing wrong with it is that we cannot verify it. */
const payload = {
  type: "PAYMENT_INTENT",
  payment_intent_id: "xpay_pi_misconfigured_suite",
  amount: 1649,
  currency: "PKR",
  status: "succeeded",
  mode: "test",
  metadata: { order_reference: "not-a-real-order" },
};

describe("XPay webhook with no HMAC secret (spec 041 §7.3 — fail closed)", () => {
  it("answers 503 GATEWAY_MISCONFIGURED instead of verifying nothing", async () => {
    // The premise, asserted: with a secret present this suite would prove nothing at all.
    expect(XPAY_CONFIG.webhookHmacSecret).toBe("");

    const body = JSON.stringify(payload);
    const response = await request(app)
      .post(`${API}/webhooks/xpay`)
      .set("Content-Type", "application/json")
      .send(body)
      .expect(503);

    // XPay's own contract shape, not our API envelope — this is the provider-facing endpoint.
    expect(response.body).toEqual({
      success: false,
      error: "GATEWAY_MISCONFIGURED",
    });
  });

  it("refuses even a request carrying a signature it cannot check", async () => {
    // The failure mode this prevents: verifying with an empty secret would accept *anything*
    // whose signature happened to be computed from the same empty key — a forgeable webhook on
    // the one endpoint that moves money. So the refusal must not depend on the request at all.
    const body = JSON.stringify(payload);
    const forged = signXPayPayload(body, "");

    const response = await request(app)
      .post(`${API}/webhooks/xpay`)
      .set("Content-Type", "application/json")
      .set(XPAY_WEBHOOK_SIGNATURE_HEADER, forged)
      .send(body)
      .expect(503);

    expect(response.body).toEqual({
      success: false,
      error: "GATEWAY_MISCONFIGURED",
    });
    // Explicitly *not* the signature verdict: a `400 INVALID_SIGNATURE` here would mean the
    // request reached verification, which is the branch this suite exists to keep unreachable.
    expect(response.body.error).not.toBe("INVALID_SIGNATURE");
  });
});
