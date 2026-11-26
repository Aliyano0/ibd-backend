/**
 * XPay endpoints at the HTTP layer (spec 041 §14.2 — gap **G-6**).
 *
 * This suite covers the route/validator/middleware **wiring**, not the business
 * logic: the service-level guards are already pinned by the two DB-backed suites,
 * and what was never asserted is that a request actually reaches them with the right
 * status, error code and envelope — plus §12.5's `error.reference`, which only exists
 * once a real response is built.
 *
 * The real routers are mounted into a test app rather than using `createApp()`,
 * because `createApp()` calls `initializeJobs()` (app.ts:149) and starting cron jobs
 * inside a test process is how you get a suite that hangs instead of failing. That the
 * real app mounts these routers at these prefixes is locked by a source assertion
 * below, so the gap between this suite and production stays covered.
 *
 * Deliberately **out of scope**: the cases that need the XPay client to answer (a 200 carrying
 * `clientSecret`, a breaker-open 503, `?refresh=1` applying a success). There was no working
 * module-mock pattern for an `@services/*` alias in this Jest ESM setup (§6.1 of the progress
 * doc) when this suite was written, and a suite claiming to cover them would either have reached
 * the live gateway or asserted nothing. **Those rows are now covered** — the injectable transport
 * (`setXPayTransportForTests`) removed that constraint, and they live in
 * `xpay-intent-flow.http.test.ts` (same routes, same middleware, gateway enabled before the config
 * is imported). This suite keeps its own job: the disabled-gateway and ownership paths, which need
 * the default test environment.
 *
 * Two things this suite found while being written, both kept as assertions:
 *  · `optionalCsrfProtection` on the intent route still **rejects** a request without a
 *    valid CSRF pair (`403 CSRF token missing`), so every intent request here carries
 *    one — the first run had all seven intent tests failing on CSRF, with the 403 case
 *    passing for that reason instead of for the ownership guard.
 *  · The guest branch of the intent validator applies no default `paymentMethod`, so a
 *    guest body without one reaches the service and is refused with 400 (not 422).
 *    The frontend always sends the chosen method, so this is an API-robustness note
 *    rather than a launch issue — it is pinned by passing the method explicitly below.
 *
 * Jest reports "did not exit one second after the test run" for this file: the
 * rate-limiter stores keep an interval alive. It is a warning, not a hang — the suite
 * exits and the database pool is closed in `afterAll`.
 */

import fs from "fs";
import path from "path";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import { jest } from "@jest/globals";

import DatabaseClient, { prisma } from "@config/database.js";
import { XPAY_CONFIG } from "@config/xpay.js";
import {
  XPAY_WEBHOOK_EVENT_TYPE,
  XPAY_WEBHOOK_SIGNATURE_HEADER,
} from "@services/xpay.constants.js";
import { signXPayPayload } from "@services/xpay-signature.service.js";
import { ERROR_CODES } from "@utils/constants.js";
import { captureRawBody } from "@middleware/raw-body.middleware.js";
import { errorHandler, notFoundHandler } from "@middleware/error.middleware.js";
import { requestIdMiddleware } from "@middleware/logging.middleware.js";
import paymentRoutes from "@routes/payment.routes.js";
import csrfRoutes from "@routes/csrf.routes.js";
import webhookRoutes from "@routes/webhook.routes.js";
import {
  announceSkippedDbSuite,
  dbTestsAvailable,
  describeDb,
} from "../helpers/db-availability.js";
import { generateDisplayNumber } from "@utils/order-number.js";

jest.setTimeout(90_000);
announceSkippedDbSuite("xpay-endpoints.http");

const RUN = `xpayhttp${Date.now()}`;
const ORDER_PREFIX = `${RUN}-`;
const API = "/api/v1";

const address = {
  fullName: "HTTP Test Buyer",
  phoneNumber: "+923001112223",
  addressLine1: "1 Test Road",
  city: "Lahore",
  state: "Punjab",
  postalCode: "54000",
  country: "Pakistan",
};

let attemptCounter = 0;

/**
 * Mirrors `src/app.ts` middleware order for the parts this suite exercises: the
 * request id (which D2 needs), then the global JSON parser that retains the raw body
 * (§7.1 / H1 — the webhook HMAC is verified against exactly these bytes).
 */
const buildApp = () => {
  const app = express();
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: "10mb", verify: captureRawBody }));
  // `cookieParser()` is mounted before the routes in app.ts (line 84), and the intent
  // route runs `optionalCsrfProtection`, which reads `req.cookies`. Without it every
  // intent request 500s before reaching its guard — which is exactly how this suite
  // found the omission the first time it ran.
  app.use(cookieParser());
  // The CSRF endpoint must be mounted too: `optionalCsrfProtection` on the intent route
  // does NOT mean "CSRF-free" — a request without a valid pair is rejected with
  // `403 CSRF token missing`. Every intent POST below therefore obtains a fresh pair the
  // way the checkout does. (This is what the suite's first run got wrong: all seven
  // intent tests were failing on CSRF, and the 403 case was passing for that reason.)
  app.use(API, csrfRoutes);
  app.use(API, paymentRoutes);
  app.use(`${API}/webhooks`, webhookRoutes);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
};

const app = buildApp();

/** A signed webhook request, the way XPay sends one. */
const signedWebhook = (payload: Record<string, unknown>) => {
  const body = JSON.stringify(payload);
  return { body, signature: signXPayPayload(body, XPAY_CONFIG.webhookHmacSecret) };
};

const webhookPayload = (overrides: Record<string, unknown> = {}) => ({
  type: XPAY_WEBHOOK_EVENT_TYPE,
  payment_intent_id: `xpay_pi_${RUN}_unknown`,
  amount: 1649,
  currency: XPAY_CONFIG.currency,
  status: "succeeded",
  mode: XPAY_CONFIG.mode,
  metadata: { order_reference: `${ORDER_PREFIX}nope` },
  ...overrides,
});

/**
 * A CSRF pair, obtained the way the checkout does before a guest write.
 *
 * Held on a supertest **agent** so the cookie `provideCsrfToken` sets travels with the
 * intent requests too: headers alone satisfy the middleware today, but a future
 * tightening that required both would otherwise turn every test here into a 403 that
 * looks like the guard under test.
 *
 * Verification is a stateless HMAC check, so one pair serves the whole file.
 */
const agent = request.agent(app);
let csrf: Record<string, string> = {};

beforeAll(async () => {
  const issued = await agent.get(`${API}/csrf-token`).expect(200);

  csrf = {
    "X-XSRF-TOKEN": issued.body.csrfToken as string,
    "X-XSRF-SIGNATURE": issued.body.csrfSignature as string,
  };
});

/**
 * An intent POST that satisfies CSRF, so the status under assertion is the *guard's*
 * answer rather than a CSRF rejection. Returns the supertest Test, so callers keep
 * chaining `.expect(...)` — a promise here would silently lose that.
 */
const postIntent = (body: Record<string, unknown>) =>
  agent.post(`${API}/payments/xpay/intent`).set(csrf).send(body);

describe("XPay route wiring (spec 041 §14.2 / G-6)", () => {
  it("is mounted by the real app at the documented prefixes", () => {
    // `createApp()` cannot be booted here (it starts the cron jobs), so the mounting
    // itself is locked at the source level — otherwise this suite could stay green
    // while production served 404s.
    const source = fs.readFileSync(path.join(process.cwd(), "src/app.ts"), "utf8");

    expect(source).toMatch(/app\.use\(`\$\{apiPrefix\}`, paymentRoutes\)/);
    expect(source).toMatch(/app\.use\(`\$\{apiPrefix\}\/webhooks`, webhookRoutes\)/);
  });
});

describe("GET /payments/xpay/config (§5.8)", () => {
  it("returns the publishable config with the B5 cache header", async () => {
    const response = await request(app).get(`${API}/payments/xpay/config`).expect(200);

    expect(response.body.success).toBe(true);
    // B5: `private` matters during an incident — a shared cache would keep serving a
    // dead payment option for up to a minute after the kill switch is flipped.
    expect(response.headers["cache-control"]).toBe("private, max-age=60, must-revalidate");
    expect(response.body.data).toHaveProperty("enabled");
    expect(response.body.data).toHaveProperty("unavailable");
    expect(response.body.data.mode).toBe(XPAY_CONFIG.mode);
    expect(Array.isArray(response.body.data.methods)).toBe(true);
  });

  it("leaks no secret — every field on this endpoint is publishable by design", async () => {
    const response = await request(app).get(`${API}/payments/xpay/config`).expect(200);

    // The positive assertions above cannot catch a newly-added secret, so this
    // negative one is what protects the endpoint.
    const serialised = JSON.stringify(response.body);
    expect(serialised).not.toContain(XPAY_CONFIG.apiSignatureSecret);
    expect(serialised).not.toContain(XPAY_CONFIG.webhookHmacSecret);
    expect(response.body.data).not.toHaveProperty("apiKey");
    expect(response.body.data).not.toHaveProperty("webhookHmacSecret");
  });
});

describe("POST /payments/xpay/intent — validators (§5.7) and D2 (§12.5)", () => {
  it("rejects an empty body with 422 and a support reference", async () => {
    const response = await postIntent({}).expect(422);

    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    // D2 at the route level: this is the field the frontend failure view renders, and
    // it must be the request id — the same value the log line carries.
    expect(response.body.error.reference).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  it("rejects a payment method the checkout does not offer", async () => {
    const response = await postIntent({ orderId: "ord_1", paymentMethod: "paypal" }).expect(422);

    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects half-supplied guest proof — an email without the order number", async () => {
    // Ownership is proven with BOTH (§5.1); the schema refuses the partial pair rather
    // than letting it reach the service and fail as a 403 the customer cannot act on.
    await postIntent({ orderId: "ord_1", guestEmail: "guest@example.test" }).expect(422);
  });
});

describe("POST /webhooks/xpay — the provider contract (§5.3)", () => {
  const post = (payload: Record<string, unknown>, signature?: string) => {
    const { body, signature: valid } = signedWebhook(payload);
    return request(app)
      .post(`${API}/webhooks/xpay`)
      .set("Content-Type", "application/json")
      .set(XPAY_WEBHOOK_SIGNATURE_HEADER, signature ?? valid)
      .send(body);
  };

  it("rejects a missing signature with 400 and the documented shape", async () => {
    const { body } = signedWebhook(webhookPayload());

    const response = await request(app)
      .post(`${API}/webhooks/xpay`)
      .set("Content-Type", "application/json")
      .send(body)
      .expect(400);

    // These bodies are the contract with XPay, not our API envelope.
    expect(response.body).toEqual({ success: false, error: "INVALID_SIGNATURE" });
  });

  it("rejects a wrong signature with 400", async () => {
    const response = await post(webhookPayload(), "f".repeat(64)).expect(400);

    expect(response.body.error).toBe("INVALID_SIGNATURE");
  });

  it("B3: accepts an UPPERCASE hex signature", async () => {
    // A case-sensitive compare would reject every webhook — a total fulfilment outage
    // that looks exactly like an attack. An unknown type keeps this out of the DB.
    const { body, signature } = signedWebhook(webhookPayload({ type: "PAYMENT_INTENT_UNKNOWN" }));

    const response = await request(app)
      .post(`${API}/webhooks/xpay`)
      .set("Content-Type", "application/json")
      .set(XPAY_WEBHOOK_SIGNATURE_HEADER, signature.toUpperCase())
      .send(body)
      .expect(200);

    expect(response.body).toEqual({ received: true });
  });

  it("refuses an event from the other environment with 400 ENVIRONMENT_MISMATCH", async () => {
    const otherMode = XPAY_CONFIG.mode === "live" ? "test" : "live";
    const response = await post(webhookPayload({ mode: otherMode })).expect(400);

    expect(response.body).toEqual({ success: false, error: "ENVIRONMENT_MISMATCH" });
  });

  it("accepts an unknown event type with 200 and ignores it", async () => {
    // Forward-compatible: a type we do not know yet must never 5xx (XPay would retry
    // for ever) and must never move money.
    const response = await post(webhookPayload({ type: "PAYMENT_INTENT_SOMETHING_NEW" })).expect(
      200,
    );

    expect(response.body).toEqual({ received: true });
  });

  it("B6: rejects an oversized body with 413 and never parses it", async () => {
    const oversized = JSON.stringify({
      ...webhookPayload(),
      pad: "x".repeat(XPAY_CONFIG.webhookMaxBodyBytes + 1024),
    });

    const response = await request(app)
      .post(`${API}/webhooks/xpay`)
      .set("Content-Type", "application/json")
      // Signed, so a 413 can only come from the size guard — never from a signature
      // rejection that would let this test pass for the wrong reason.
      .set(XPAY_WEBHOOK_SIGNATURE_HEADER, signXPayPayload(oversized, XPAY_CONFIG.webhookHmacSecret))
      .send(oversized)
      .expect(413);

    expect(response.body.error.code).toBe("PAYLOAD_TOO_LARGE");
    // NOTE: this envelope is hand-rolled by `enforceBodySizeLimit` instead of going
    // through `sendError`, so it carries no `error.reference`. A 413 here is a
    // provider/monitoring concern rather than a support conversation with a customer,
    // so it is a deliberate exclusion from D2 — recorded in 041-Progress.md.
  });
});

/**
 * An order the XPay flow can act on: `XPAY_ONLINE`, a guest email to prove ownership
 * with, and a Payment row with one attempt already used (so `attemptsRemaining` has a
 * value to assert on). No items — nothing in these guards reads them, and creating
 * them would drag a product fixture in for no coverage.
 */
const createOrderFixture = async (
  options: { orderStatus?: "PENDING" | "CONFIRMED"; paymentStatus?: "PENDING" | "PAID" } = {},
) => {
  const { orderStatus = "PENDING", paymentStatus = "PENDING" } = options;

  attemptCounter += 1;
  const guestEmail = `${RUN}-${attemptCounter}@example.test`;
  const paymentIntentId = `xpay_pi_${RUN}_${attemptCounter}`;

  const order = await prisma.order.create({
    data: {
      displayNumber: generateDisplayNumber(),
      orderNumber: `${ORDER_PREFIX}${attemptCounter}`,
      status: orderStatus,
      paymentStatus,
      paymentMethod: "XPAY_ONLINE",
      subtotal: "1649.00",
      shippingCost: "0",
      taxAmount: "0",
      total: "1649.00",
      billingAddress: address,
      shippingAddress: address,
      guestEmail,
      guestPhone: "+923001112223",
    },
  });

  const payment = await prisma.payment.create({
    data: {
      orderId: order.id,
      paymentMethod: "XPAY_ONLINE",
      paymentStatus,
      amount: "1649.00",
      xpayPaymentIntentId: paymentIntentId,
      xpayPiStatus: "requires_payment_method",
      xpayPaymentMethod: "card",
      xpayAmountSent: 1649,
      xpayAttemptCount: 1,
    },
  });

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentId: payment.id,
    paymentIntentId,
    guestEmail,
  };
};

/**
 * The §14.2 rows that need real rows to be authoritative: ownership, the payable
 * guard, and the order-scoped status the payment panel recovers from after a refresh.
 */
describeDb("XPay guards over HTTP against real rows (§5.1, §5.2b, A5)", () => {
  beforeAll(async () => {
    if (!dbTestsAvailable()) return;
    await DatabaseClient.connect();
  }, 90_000);

  afterAll(async () => {
    if (!dbTestsAvailable()) return;

    // Explicit, ordered deletes: relying on FK cascade would make a failed cleanup
    // hard to diagnose and could leak rows into a shared database.
    const orders = await prisma.order.findMany({
      where: { orderNumber: { startsWith: ORDER_PREFIX } },
      select: { id: true },
    });
    const orderIds = orders.map((order) => order.id);

    if (orderIds.length > 0) {
      await prisma.xPayPaymentAttempt.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.payment.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    }

    // The un-correlatable webhook writes a ledger row; it must not outlive the run.
    await prisma.processedWebhookEvent.deleteMany({ where: { eventKey: { contains: RUN } } });

    const leaked = await prisma.order.count({
      where: { orderNumber: { startsWith: ORDER_PREFIX } },
    });
    if (leaked > 0) throw new Error(`Cleanup left ${leaked} test order(s) behind`);

    await DatabaseClient.disconnect();
  }, 90_000);

  it("403s a guest whose email does not match the order, and creates no attempt", async () => {
    const fixture = await createOrderFixture();

    const response = await postIntent({
      orderId: fixture.orderId,
      orderNumber: fixture.orderNumber,
      guestEmail: "someone.else@example.test",
    }).expect(403);

    expect(response.body.error.code).toBe(ERROR_CODES.FORBIDDEN);
    // Pins that this is the *ownership* rejection and not a CSRF one — both are 403,
    // and the first run of this suite had the CSRF rejection satisfy this expectation.
    expect(response.body.message).toMatch(/email does not match/i);
    // D2 holds on a guard rejection too — this is the response a customer would quote
    // to support, so it must carry the reference.
    expect(response.body.error.reference).toBeTruthy();
    expect(await prisma.xPayPaymentAttempt.count({ where: { orderId: fixture.orderId } })).toBe(0);
  });

  it("lets the owning guest past ownership, then answers with the kill switch", async () => {
    // `XPAY_ENABLED` is false in this environment (tests/setup.ts), so the gateway is
    // unavailable by design. What this pins is the *difference* from the 403 above:
    // ownership passed and the next guard answered. A 200 here would need the live
    // gateway, which is the sandbox matrix's job (M1–M20, gap G-7).
    const fixture = await createOrderFixture();

    const response = await postIntent({
      orderId: fixture.orderId,
      orderNumber: fixture.orderNumber,
      guestEmail: fixture.guestEmail,
      // Sent explicitly, like the checkout panel does. Omitting it is *not* equivalent:
      // the guest branch of the validator has no `card` default, so the service receives
      // an undefined method and answers 400 "That payment method is not available"
      // (spec §5.1) — which would make this test pass for the wrong guard.
      paymentMethod: "card",
    }).expect(503);

    expect(response.body.error.code).toBe(ERROR_CODES.PAYMENT_GATEWAY_DISABLED);
    expect(await prisma.xPayPaymentAttempt.count({ where: { orderId: fixture.orderId } })).toBe(0);
  });

  it("409s a second intent for an order that is already paid (A1/A6)", async () => {
    const fixture = await createOrderFixture({ orderStatus: "CONFIRMED", paymentStatus: "PAID" });

    const response = await postIntent({
      orderId: fixture.orderId,
      orderNumber: fixture.orderNumber,
      guestEmail: fixture.guestEmail,
    }).expect(409);

    expect(response.body.error.code).toBe(ERROR_CODES.ALREADY_PAID);
  });

  it("404s an unknown order and still returns a support reference", async () => {
    const response = await postIntent({ orderId: "clx_does_not_exist" }).expect(404);

    expect(response.body.error.reference).toBeTruthy();
  });

  it("422s an order-scoped status request that carries only half the guest proof", async () => {
    // §5.2b/§9.4: this route requires `guestEmail` **and** `orderNumber`. A half-proof is
    // a client bug, so it is rejected at the edge with the offending field named — rather
    // than reaching the ownership check, where a missing half would read as "proof does
    // not match" and hand the client a 403 it cannot act on.
    const fixture = await createOrderFixture();

    const response = await request(app)
      .get(`${API}/payments/xpay/order/${fixture.orderId}/status`)
      .query({ guestEmail: fixture.guestEmail })
      .expect(422);

    expect(response.body.error.code).toBe(ERROR_CODES.VALIDATION_ERROR);
  });

  it("403s order-scoped status when the order number belongs to a different order (A5)", async () => {
    // The email half is correct here, which is the point: the pair *identifies* the guest,
    // so a matching email must not be enough on its own.
    const fixture = await createOrderFixture();

    const response = await request(app)
      .get(`${API}/payments/xpay/order/${fixture.orderId}/status`)
      .query({ guestEmail: fixture.guestEmail, orderNumber: `${ORDER_PREFIX}999999` })
      .expect(403);

    expect(response.body.error.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it("403s order-scoped status for the wrong guest email (A5)", async () => {
    const fixture = await createOrderFixture();

    const response = await request(app)
      .get(`${API}/payments/xpay/order/${fixture.orderId}/status`)
      .query({ guestEmail: "someone.else@example.test", orderNumber: fixture.orderNumber })
      .expect(403);

    expect(response.body.error.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it("returns the recoverable status view to the owning guest (A5/C1)", async () => {
    const fixture = await createOrderFixture();

    const response = await request(app)
      .get(`${API}/payments/xpay/order/${fixture.orderId}/status`)
      // Both halves of the §5.2b guest proof, exactly as the checkout panel sends them.
      .query({ guestEmail: fixture.guestEmail, orderNumber: fixture.orderNumber })
      .expect(200);

    const view = response.body.data;
    expect(view.orderId).toBe(fixture.orderId);
    expect(view.orderStatus).toBe("PENDING");
    expect(view.paymentStatus).toBe("PENDING");
    // A live (non-terminal) attempt: the panel must NOT offer a second "Pay Now" while
    // one may still be in flight — that is how a customer pays twice.
    expect(view.hasLiveAttempt).toBe(true);
    expect(view.canRetry).toBe(false);
    expect(view.attempts).toBe(1);
    expect(view.attemptsRemaining).toBeGreaterThan(0);
    expect(JSON.stringify(response.body)).not.toContain(XPAY_CONFIG.apiSignatureSecret);
  });

  it("still answers the PI-keyed status route with the guest email alone (§5.2)", async () => {
    // The two status routes prove ownership differently on purpose: the PI id is a
    // capability that never left the tab that created it (A5), so `guestEmail` is a second
    // factor there — pinning it keeps a future "unify the queries" refactor from turning
    // §5.2 into a stricter contract the frontend does not satisfy.
    const fixture = await createOrderFixture();

    // This route resolves **through the attempt ledger** (§5.2), and the intent path always
    // writes a ledger row. It is created here rather than inside `createOrderFixture`, whose
    // other callers assert that a rejected request left the ledger untouched.
    await prisma.xPayPaymentAttempt.create({
      data: {
        orderId: fixture.orderId,
        paymentId: fixture.paymentId,
        xpayPaymentIntentId: fixture.paymentIntentId,
        paymentMethod: "card",
        amountSent: 1649,
        currency: XPAY_CONFIG.currency,
        piStatus: "requires_payment_method",
      },
    });

    const response = await request(app)
      .get(`${API}/payments/xpay/${fixture.paymentIntentId}/status`)
      .query({ guestEmail: fixture.guestEmail })
      .expect(200);

    expect(response.body.data.orderId).toBe(fixture.orderId);
  });

  it("accepts an un-correlatable notification with 200 and records it, never 5xx", async () => {
    // §12.3 #2: we can never apply this event, so 5xx-ing would only invite XPay to
    // retry for ever. It is accepted and stored for the reconciliation job instead.
    const payload = webhookPayload({
      event_id: `${RUN}-evt-1`,
      metadata: { order_reference: `${ORDER_PREFIX}does-not-exist` },
    });

    const { body, signature } = signedWebhook(payload);

    const response = await request(app)
      .post(`${API}/webhooks/xpay`)
      .set("Content-Type", "application/json")
      .set(XPAY_WEBHOOK_SIGNATURE_HEADER, signature)
      .send(body)
      .expect(200);

    expect(response.body).toEqual({ received: true });

    // The ledger row is what the reconciler works from; without it the event would be
    // lost entirely. The key format is pinned here as well as in the unit suite.
    const ledger = await prisma.processedWebhookEvent.findFirst({
      where: { eventKey: `xpay:event:${RUN}-evt-1` },
    });
    expect(ledger).not.toBeNull();
  });
});
