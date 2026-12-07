/**
 * The signed storefront-to-API channel (spec 051).
 *
 * A real Express app with the same middleware order as src/app.ts (raw-body capture, then the signature check), served
 * over HTTP. No database.
 */
import { describe, it, expect, beforeAll, afterAll } from "@jest/globals";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { getInternalApiConfig, type InternalApiConfig } from "../../src/config/internal-api.js";
import { internalSignature } from "../../src/middleware/internal-signature.middleware.js";
import { captureRawBody } from "../../src/middleware/raw-body.middleware.js";
import { ipForLog } from "../../src/utils/ip-for-log.js";
import {
  canonicalString,
  hashIp,
  isPublicIp,
  normalizeIp,
  sign,
  verifySignature,
  verifyStaticSignature,
} from "../../src/utils/internal-signing.js";

const SECRET = "unit-test-signing-secret-aaaaaaaaaaaaaaaa";
const OLD_SECRET = "unit-test-signing-secret-bbbbbbbbbbbbbbbb";
const NOW = 1_766_000_000;

const vectors = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "tests/fixtures/internal-signing-vectors.json"), "utf8"),
) as {
  secret: string;
  vectors: Array<Record<string, string> & { name: string; signature: string }>;
};

const config = (overrides: Partial<InternalApiConfig> = {}): InternalApiConfig => ({
  mode: "enforce",
  secrets: [SECRET],
  ipHashSecret: "unit-test-ip-hash-secret-cccccccccccccccc",
  production: true,
  ...overrides,
});

function buildApp(cfg: InternalApiConfig): Express {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ verify: captureRawBody }));
  app.use(internalSignature({ apiPrefix: "/api/v1", config: cfg, nowSec: () => NOW }));
  app.use((req: Request, res: Response) => {
    res.json({ ip: req.ip, caller: req.callerContext ?? null });
  });
  app.use(
    (err: { statusCode?: number; code?: string }, _q: Request, res: Response, _n: NextFunction) => {
      res.status(err.statusCode ?? 500).json({ code: err.code });
    },
  );
  return app;
}

interface SignOptions {
  method?: string;
  path?: string;
  caller?: string;
  ip?: string;
  ua?: string;
  requestId?: string;
  body?: string;
  timestamp?: string;
  secret?: string;
}

/** The headers a correct storefront sends for a timestamped call. */
function signed(o: SignOptions = {}): Record<string, string> {
  const caller = o.caller ?? "visitor";
  const visitor = caller === "visitor";
  const ip = o.ip ?? (visitor ? "8.8.8.8" : "");
  const ua = o.ua ?? (visitor ? "jest-agent" : "");
  const timestamp = o.timestamp ?? String(NOW);
  const requestId = o.requestId ?? "req-1";
  const signature = sign(
    o.secret ?? SECRET,
    canonicalString({
      timestamp,
      method: o.method ?? "GET",
      pathWithQuery: o.path ?? "/api/v1/cart",
      caller,
      clientIp: ip,
      userAgent: ua,
      requestId,
      body: o.body ?? "",
    }),
  );
  return {
    "x-internal-signature": signature,
    "x-internal-timestamp": timestamp,
    "x-internal-caller": caller,
    "x-internal-request-id": requestId,
    ...(visitor ? { "x-internal-client-ip": ip, "x-internal-client-ua": ua } : {}),
  };
}

/** The headers for a cached catalogue read: no timestamp. */
function staticHeaders(pathWithQuery: string, method = "GET"): Record<string, string> {
  return {
    "x-internal-caller": "service:web",
    "x-internal-signature": sign(
      SECRET,
      canonicalString({
        timestamp: "",
        method,
        pathWithQuery,
        caller: "service:web",
        clientIp: "",
        userAgent: "",
        requestId: "",
        body: "",
      }),
    ),
  };
}

describe("signing vectors shared with the storefront", () => {
  it.each(vectors.vectors.map((v) => [v.name, v] as const))("%s", (_name, v) => {
    const input = {
      timestamp: v.timestamp!,
      method: v.method!,
      pathWithQuery: v.pathWithQuery!,
      caller: v.caller!,
      clientIp: v.clientIp!,
      userAgent: v.userAgent!,
      requestId: v.requestId!,
      body: v.body!,
    };
    expect(sign(vectors.secret, canonicalString(input))).toBe(v.signature);
  });

  it("keeps the two signature shapes apart", () => {
    const stat = vectors.vectors[0]!;
    expect(
      verifySignature(
        { ...(stat as never as Parameters<typeof verifySignature>[0]) },
        [vectors.secret],
        NOW,
      ),
    ).toBe("bad_signature");
    const timed = vectors.vectors[4]!;
    expect(
      verifyStaticSignature(
        {
          method: timed.method!,
          pathWithQuery: timed.pathWithQuery!,
          caller: timed.caller!,
          signature: timed.signature,
        },
        [vectors.secret],
      ),
    ).toBe(false);
  });
});

describe("enforce mode — visitor calls", () => {
  const app = buildApp(config());

  it("accepts a signed call and makes req.ip the visitor's address", async () => {
    const res = await request(app).get("/api/v1/cart").set(signed());
    expect(res.status).toBe(200);
    expect(res.body.ip).toBe("8.8.8.8");
    expect(res.body.caller.kind).toBe("visitor");
    expect(res.body.caller.ipHash).toMatch(/^[0-9a-f]{32}$/);
  });

  it("covers the exact body bytes", async () => {
    const body = '{"a": 1,  "b":"اردو"}';
    const headers = signed({ method: "POST", path: "/api/v1/orders", body });
    const ok = await request(app)
      .post("/api/v1/orders")
      .set(headers)
      .set("content-type", "application/json")
      .send(body);
    expect(ok.status).toBe(200);

    const tampered = await request(app)
      .post("/api/v1/orders")
      .set(headers)
      .set("content-type", "application/json")
      .send(body.replace("1", "9"));
    expect(tampered.status).toBe(403);
  });

  it("accepts a multipart upload signed over an empty body", async () => {
    const res = await request(app)
      .post("/api/v1/payment/receipts")
      .set(signed({ method: "POST", path: "/api/v1/payment/receipts" }))
      .attach("receipt", Buffer.from("x"), "r.png");
    expect(res.status).toBe(200);
  });

  it.each([
    ["no signature at all", {}],
    ["a wrong secret", signed({ secret: OLD_SECRET })],
    ["a signature for another path", signed({ path: "/api/v1/orders" })],
    ["a signature for another method", signed({ method: "DELETE" })],
    ["a stale timestamp", signed({ timestamp: String(NOW - 61) })],
    ["a timestamp from the future", signed({ timestamp: String(NOW + 61) })],
    ["a swapped client IP", { ...signed(), "x-internal-client-ip": "9.9.9.9" }],
    ["an unknown caller", signed({ caller: "admin" })],
    ["a private client IP in production", signed({ ip: "10.0.0.1" })],
    ["a client IP that is not an IP", signed({ ip: "nonsense" })],
    ["a malformed signature", { ...signed(), "x-internal-signature": "abc" }],
  ])("refuses %s", async (_label, headers) => {
    const res = await request(app)
      .get("/api/v1/cart")
      .set(headers as Record<string, string>);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("INVALID_INTERNAL_SIGNATURE");
  });

  it("accepts a timestamp at the edge of the window", async () => {
    const res = await request(app)
      .get("/api/v1/cart")
      .set(signed({ timestamp: String(NOW - 60) }));
    expect(res.status).toBe(200);
  });

  it("accepts the previous secret during a rotation", async () => {
    const rotating = buildApp(config({ secrets: [SECRET, OLD_SECRET] }));
    const res = await request(rotating)
      .get("/api/v1/cart")
      .set(signed({ secret: OLD_SECRET }));
    expect(res.status).toBe(200);
  });

  it("allows a private client IP outside production", async () => {
    const dev = buildApp(config({ production: false }));
    const res = await request(dev)
      .get("/api/v1/cart")
      .set(signed({ ip: "127.0.0.1" }));
    expect(res.status).toBe(200);
  });

  it("is not bypassed by changing the case of the path", async () => {
    const res = await request(app).get("/API/V1/Admin/users");
    expect(res.status).toBe(403);
  });
});

describe("enforce mode — storefront service calls", () => {
  const app = buildApp(config());

  it.each([
    "/api/v1/products?page=1&search=blue%20pen",
    "/api/v1/products/slug/dollar-pen",
    "/api/v1/categories/tree-view",
    "/api/v1/brands?categoryIds=abc",
    "/api/v1/shipping-methods",
    "/api/v1/store-settings",
    "/api/v1/variants/v1/images",
    "/api/v1/payments/xpay/config",
    "/api/v1/campaigns/slugs",
    "/api/v1/campaigns/slug/back-to-school/products",
    "/api/v1/kits",
    "/api/v1/kits/slug/study-starter",
  ])("serves the public read %s with a static signature", async (url) => {
    const res = await request(app).get(url).set(staticHeaders(url));
    expect(res.status).toBe(200);
    expect(res.body.caller.kind).toBe("service");
  });

  it("gives the same URL the same signature every time (Next's cache key stays stable)", () => {
    expect(staticHeaders("/api/v1/products")).toEqual(staticHeaders("/api/v1/products"));
  });

  it.each([
    "/api/v1/cart",
    "/api/v1/admin/users",
    "/api/v1/admin/brands",
    "/api/v1/orders/abc",
    "/api/v1/shipping-methods/admin/all",
    "/api/v1/productsx",
    "/api/v1/payments/xpay/order/1/status",
  ])("refuses a static signature on %s", async (url) => {
    const res = await request(app).get(url).set(staticHeaders(url));
    expect(res.status).toBe(403);
  });

  it("refuses a static signature replayed on another URL", async () => {
    const res = await request(app)
      .get("/api/v1/products?page=2")
      .set(staticHeaders("/api/v1/products?page=1"));
    expect(res.status).toBe(403);
  });

  it("refuses a static signature on a write", async () => {
    const res = await request(app)
      .post("/api/v1/products")
      .set(staticHeaders("/api/v1/products", "POST"));
    expect(res.status).toBe(403);
  });

  it("refuses a static read that carries a user token, client headers or a body", async () => {
    const url = "/api/v1/products";
    const withToken = await request(app)
      .get(url)
      .set({ ...staticHeaders(url), authorization: "Bearer x" });
    const withIp = await request(app)
      .get(url)
      .set({ ...staticHeaders(url), "x-internal-client-ip": "8.8.8.8" });
    const withBody = await request(app)
      .get(url)
      .set(staticHeaders(url))
      .set("content-type", "application/json")
      .send('{"a":1}');
    expect([withToken.status, withIp.status, withBody.status]).toEqual([403, 403, 403]);
  });

  it("allows a timestamped service call only for the token refresh", async () => {
    const refresh = await request(app)
      .post("/api/v1/auth/refresh")
      .set(signed({ caller: "service:web", method: "POST", path: "/api/v1/auth/refresh" }));
    const login = await request(app)
      .post("/api/v1/auth/login")
      .set(signed({ caller: "service:web", method: "POST", path: "/api/v1/auth/login" }));
    expect(refresh.status).toBe(200);
    expect(login.status).toBe(403);
  });
});

describe("unsigned paths and modes", () => {
  it.each([
    "/api/v1/health",
    "/api/v1/webhooks/xpay",
    "/api/v1/auth/google/login?returnTo=/",
    "/api/v1/auth/google/callback?code=1",
    "/metrics",
    "/",
  ])("never checks %s", async (url) => {
    const res = await request(buildApp(config())).get(url);
    expect(res.status).toBe(200);
  });

  // Spec 065: the exchange of a Google sign-in code is NOT under the unsigned /auth/google/ prefix
  it("needs the storefront's signature for the Google code exchange", async () => {
    const app = buildApp(config());
    const path = "/api/v1/auth/oauth/exchange";
    const unsigned = await request(app)
      .post(path)
      .send({ code: "x".repeat(43) });
    expect(unsigned.status).toBe(403);
    const signedCall = await request(app)
      .post(path)
      .set(signed({ method: "POST", path }));
    expect(signedCall.status).toBe(200);
  });

  it("does not treat a look-alike prefix as unsigned", async () => {
    const res = await request(buildApp(config())).get("/api/v1/healthz");
    expect(res.status).toBe(403);
  });

  it("lets a CORS preflight through", async () => {
    const res = await request(buildApp(config())).options("/api/v1/cart");
    expect(res.status).toBe(200);
  });

  it("log mode lets a bad call through as unsigned", async () => {
    const res = await request(buildApp(config({ mode: "log" }))).get("/api/v1/cart");
    expect(res.status).toBe(200);
    expect(res.body.caller).toEqual({ kind: "unsigned" });
  });

  it("log mode still gives a signed call its visitor IP", async () => {
    const res = await request(buildApp(config({ mode: "log" })))
      .get("/api/v1/cart")
      .set(signed());
    expect(res.body.ip).toBe("8.8.8.8");
  });

  it("off mode checks nothing and sets nothing", async () => {
    const res = await request(buildApp(config({ mode: "off", secrets: [] })))
      .get("/api/v1/cart")
      .set(signed());
    expect(res.body.caller).toBeNull();
    expect(res.body.ip).not.toBe("8.8.8.8");
  });
});

describe("configuration", () => {
  const env = (values: Record<string, string>) => values as NodeJS.ProcessEnv;

  it("is off with nothing configured, so deploying the code changes nothing", () => {
    expect(getInternalApiConfig(env({})).mode).toBe("off");
  });

  it("defaults to log once a secret is set", () => {
    expect(getInternalApiConfig(env({ INTERNAL_API_HMAC_SECRET: SECRET })).mode).toBe("log");
  });

  it("keeps the previous secret for a rotation", () => {
    const cfg = getInternalApiConfig(
      env({ INTERNAL_API_HMAC_SECRET: SECRET, INTERNAL_API_HMAC_SECRET_PREVIOUS: OLD_SECRET }),
    );
    expect(cfg.secrets).toEqual([SECRET, OLD_SECRET]);
  });

  it.each([
    ["enforce without a secret", { INTERNAL_API_SIGNATURE_MODE: "enforce" }],
    ["a short secret", { INTERNAL_API_HMAC_SECRET: "short" }],
    ["a short IP hash secret", { IP_HASH_SECRET: "short" }],
    ["a misspelt mode", { INTERNAL_API_SIGNATURE_MODE: "enforced" }],
    [
      "production signing without IP_HASH_SECRET",
      { NODE_ENV: "production", INTERNAL_API_HMAC_SECRET: SECRET },
    ],
  ])("refuses to boot with %s", (_label, values) => {
    expect(() => getInternalApiConfig(env(values as Record<string, string>))).toThrow();
  });
});

describe("client IP helpers", () => {
  const previous = process.env.IP_HASH_SECRET;
  afterAll(() => {
    if (previous === undefined) delete process.env.IP_HASH_SECRET;
    else process.env.IP_HASH_SECRET = previous;
  });
  beforeAll(() => {
    delete process.env.IP_HASH_SECRET;
  });

  it("normalizes and classifies addresses", () => {
    expect(normalizeIp(" ::ffff:8.8.8.8 ")).toBe("8.8.8.8");
    expect(normalizeIp("nope")).toBeNull();
    expect(isPublicIp("8.8.8.8")).toBe(true);
    expect(["127.0.0.1", "10.1.1.1", "192.168.1.1", "::1", "fd00::1"].some(isPublicIp)).toBe(false);
  });

  it("hashes with the secret, stably and without exposing the address", () => {
    expect(hashIp("8.8.8.8", "k".repeat(32))).toBe(hashIp("8.8.8.8", "k".repeat(32)));
    expect(hashIp("8.8.8.8", "k".repeat(32))).not.toBe(hashIp("8.8.8.8", "j".repeat(32)));
    expect(hashIp("8.8.8.8", "k".repeat(32))).not.toContain("8.8.8.8");
  });

  it("logs the address unchanged until IP_HASH_SECRET is set, then a hash", () => {
    expect(ipForLog("8.8.8.8")).toBe("8.8.8.8");
    process.env.IP_HASH_SECRET = "k".repeat(32);
    expect(ipForLog("8.8.8.8")).toMatch(/^iphash:[0-9a-f]{32}$/);
    expect(ipForLog(undefined)).toBeUndefined();
    delete process.env.IP_HASH_SECRET;
  });
});
