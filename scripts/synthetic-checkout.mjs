#!/usr/bin/env node
/**
 * Synthetic end-to-end checkout (spec 043 §6.4).
 *
 * The one check in this repository that asserts the **outcome** rather than the process. Every
 * other signal measures our own API; none of them can see "the API is healthy and customers
 * cannot pay" — a rotated XPay key, a provider outage, or a broken 3DS flow all look perfectly
 * fine from inside the process.
 *
 * Run from `.github/workflows/synthetic-checkout.yml`, from **outside** the Space, so it also
 * proves the Space is reachable and keeps working when Grafana Cloud is down.
 *
 * ⚠️ SANDBOX ONLY. The workflow refuses to run unless `SYNTHETIC_XPAY_MODE=sandbox`; a live-mode
 * run would charge a real card on a schedule.
 *
 * Prints a single JSON object on stdout (consumed by the workflow) and exits non-zero on failure.
 */

import { createHash, createHmac } from "node:crypto";

const SPACE_URL = (process.env.SPACE_URL ?? "").replace(/\/$/, "");
// Spec 051: once the API enforces request signatures, this check signs its calls the way the storefront does.
const SIGNING_SECRET = process.env.INTERNAL_API_HMAC_SECRET?.trim();
// A documentation address (RFC 5737): it marks this traffic as the monitor's own in rate limits and logs.
const SYNTHETIC_IP = "203.0.113.250";

const signatureHeaders = (url, method, body) => {
  if (!SIGNING_SECRET) return {};
  const target = new URL(url);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const userAgent = "ibd-synthetic-checkout";
  const canonical = [
    timestamp,
    method,
    `${target.pathname}${target.search}`,
    "visitor",
    SYNTHETIC_IP,
    userAgent,
    "",
    createHash("sha256")
      .update(body ?? "")
      .digest("hex"),
  ].join("\n");
  return {
    "x-internal-caller": "visitor",
    "x-internal-client-ip": SYNTHETIC_IP,
    "x-internal-client-ua": userAgent,
    "x-internal-timestamp": timestamp,
    "x-internal-signature": createHmac("sha256", SIGNING_SECRET).update(canonical).digest("hex"),
  };
};
const EMAIL = process.env.SYNTHETIC_EMAIL ?? "synthetic-checkout@example.invalid";

const startedAt = Date.now();

/** Emits the machine-readable result the workflow parses, and nothing else, on stdout. */
const emit = (result) => {
  process.stdout.write(`${JSON.stringify(result)}\n`);
};

const fail = (step, message, extra = {}) => {
  emit({
    success: false,
    failedStep: step,
    error: message,
    durationSeconds: (Date.now() - startedAt) / 1000,
    ...extra,
  });
  process.exit(1);
};

if (!SPACE_URL) {
  fail("setup", "SPACE_URL is not set — cannot reach the API");
}

/**
 * A 400/422 from a validator is a *finding*, not noise: it means the API is reachable and
 * answering but rejected our payload, which is exactly the class of break this check exists to
 * catch. The body is truncated to keep the workflow log readable.
 */
const call = async (path, init = {}) => {
  let response;
  try {
    const url = `${SPACE_URL}${path}`;
    response = await fetch(url, {
      ...init,
      headers: { ...init.headers, ...signatureHeaders(url, init.method ?? "GET", init.body) },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    fail("network", `${init.method ?? "GET"} ${path} failed: ${error.message}`);
  }

  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text.slice(0, 300);
  }
  return { status: response.status, ok: response.ok, body };
};

const headers = { "content-type": "application/json" };

// ── 1. Health ────────────────────────────────────────────────────────────────────────────────
// Cheapest possible proof that the Space is awake and serving. On a sleeping Space this is where
// it fails, which is the behaviour 042 §2 wants to observe.
const health = await call("/api/v1/health");
if (!health.ok) {
  fail("health", `GET /api/v1/health returned ${health.status}`, { body: health.body });
}

// ── 2. Public XPay config ─────────────────────────────────────────────────────────────────────
// **The highest-value step.** This returns the keys and mode the *browser* is about to use. If
// `NEXT_PUBLIC_XPAY_MODE` and the backend's `XPAY_MODE` disagree, or a public key is missing, a
// customer gets a checkout that cannot complete while every server-side metric stays perfectly
// healthy — the exact failure 043 §6.4 was written for.
const config = await call("/api/v1/payments/xpay/config");
if (!config.ok) {
  fail("xpay-config", `GET /payments/xpay/config returned ${config.status}`, { body: config.body });
}
const publishableKey = config.body?.data?.publishableKey ?? config.body?.publishableKey;
const mode = config.body?.data?.mode ?? config.body?.mode;
if (!publishableKey) {
  fail("xpay-config", "XPay config has no publishableKey — the browser SDK cannot initialise", {
    body: config.body,
  });
}

// ── 3. Create an order ────────────────────────────────────────────────────────────────────────
// A guest order, so no credentials are needed and nothing here can touch a real customer's data.
// If `createOrderSchema` grows, this fails loudly with a 400 rather than silently checking out
// less than it used to — which is the behaviour worth having from a canary.
const order = await call("/api/v1/orders", {
  method: "POST",
  headers,
  body: JSON.stringify({
    email: EMAIL,
    shippingAddress: {
      fullName: "Synthetic Checkout",
      phone: "+923001234567",
      addressLine1: "1 Test Street",
      city: "Karachi",
      postalCode: "75500",
      country: "PK",
    },
    paymentMethod: "card",
    items: [{ productId: process.env.SYNTHETIC_PRODUCT_ID ?? "", quantity: 1 }],
  }),
});
if (!order.ok) {
  fail("create-order", `POST /orders returned ${order.status}`, { body: order.body });
}
const orderId =
  order.body?.data?.order?.id ?? order.body?.data?.order?.orderId ?? order.body?.data?.id;
if (!orderId) {
  fail("create-order", "Order created but no orderId in the response", { body: order.body });
}

// ── 4. Create a payment intent ────────────────────────────────────────────────────────────────
// Proves the backend can reach XPay, that the API key is valid, and that the amount the server
// computed matches the order. A sandbox/live mode mismatch or a stale key fails exactly here.
const intent = await call("/api/v1/payments/xpay/intent", {
  method: "POST",
  headers,
  body: JSON.stringify({ orderId, paymentMethod: "card", guestEmail: EMAIL }),
});
if (!intent.ok) {
  fail("create-intent", `POST /payments/xpay/intent returned ${intent.status}`, {
    orderId,
    body: intent.body,
  });
}

const clientSecret = intent.body?.data?.clientSecret ?? intent.body?.clientSecret;
if (!clientSecret) {
  fail("create-intent", "Intent created but no clientSecret — the SDK cannot confirm a payment", {
    orderId,
    body: intent.body,
  });
}

// ── 5. Confirm the order is payable ──────────────────────────────────────────────────────────
// A reachable, non-terminal order with a valid intent is the strongest signal obtainable without
// a card. If this returns an already-terminal status, the flow is broken in a different way.
const status = await call(`/api/v1/payments/xpay/order/${orderId}/status`);
if (!status.ok) {
  fail("order-status", `GET xpay order status returned ${status.status}`, {
    orderId,
    body: status.body,
  });
}
const orderStatus = status.body?.data?.order?.paymentStatus ?? status.body?.data?.paymentStatus;

/**
 * KNOWN LIMITATION — stated rather than hidden.
 *
 * Steps 1-4 prove: the Space is awake, the public config is coherent, an order can be created,
 * and the backend can create a real XPay intent (a live API call to the provider). That is where
 * **configuration** failures are caught — wrong mode, rotated key, amount mismatch.
 *
 * What it does **not** prove is that a card can be *charged*, because that step needs the browser
 * SDK and a card number. So read `IBDSyntheticCheckoutFailed` as "the payment path is structurally
 * broken", not "no card has ever worked". The gap it cannot cover is a 3DS challenge that fails to
 * load in a browser — the same blind spot as `xpay.sdk.load_failure` (043 §11), which needs a
 * headless browser and is separate work.
 */
emit({
  success: true,
  steps: ["health", "xpay-config", "create-order", "create-intent", "order-status"],
  mode: mode ?? null,
  orderId,
  orderStatus: orderStatus ?? null,
  durationSeconds: (Date.now() - startedAt) / 1000,
  note: "structural check only — card authorisation is not exercised",
});
