/**
 * Spec 059 (D-04): Google sign-in is bound to the browser that started it (no login CSRF), and the return path
 * stays on the storefront.
 */
import { describe, expect, it, jest } from "@jest/globals";
import express from "express";
import cookieParser from "cookie-parser";
import request from "supertest";

jest.mock("@utils/logger.js");

const actual = jest.requireActual<typeof import("../../src/services/google-auth.service.js")>(
  "../../src/services/google-auth.service.js",
);
const handleGoogleCallback = jest.fn(async (_code: string, returnTo: string) => ({
  user: { id: "u1", email: "g@example.test" },
  returnTo,
}));
const createOAuthHandoff = jest.fn(async (_userId: string, _returnTo: string) => "one-time-code");
jest.unstable_mockModule("@services/oauth-handoff.service.js", () => ({ createOAuthHandoff }));
jest.unstable_mockModule("@services/google-auth.service.js", () => ({
  ...actual,
  getAuthorizationUrl: (state: string) =>
    `https://accounts.example.test/o/oauth2/auth?state=${state}`,
  handleGoogleCallback,
}));

const controller = await import("../../src/controllers/google-auth.controller.js");
const { encodeOAuthState, verifyOAuthState, safeReturnPath, newOAuthNonce, OAUTH_STATE_COOKIE } =
  actual;

const app = express();
app.use(cookieParser());
app.get("/api/v1/auth/google/login", controller.initiateGoogleLogin);
app.get("/api/v1/auth/google/callback", controller.handleGoogleCallback);
const FRONTEND = process.env.FRONTEND_URL || "http://localhost:3000";

const startSignIn = async (returnTo = "/user/orders") => {
  const res = await request(app)
    .get(`/api/v1/auth/google/login?returnTo=${encodeURIComponent(returnTo)}`)
    .expect(302);
  const state = new URL(res.headers.location as string).searchParams.get("state") as string;
  const setCookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  const cookie = setCookie.find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`)) as string;
  return { state, cookie, cookiePair: cookie.split(";")[0] };
};

describe("OAuth state helpers", () => {
  it("round-trips a state whose nonce matches the cookie", () => {
    const nonce = newOAuthNonce();
    expect(verifyOAuthState(encodeOAuthState(nonce, "/checkout"), nonce)).toBe("/checkout");
  });

  it("refuses a missing cookie, another browser's nonce, a short nonce and junk", () => {
    const nonce = newOAuthNonce();
    const state = encodeOAuthState(nonce, "/");
    expect(verifyOAuthState(state, undefined)).toBeNull();
    expect(verifyOAuthState(state, newOAuthNonce())).toBeNull();
    expect(verifyOAuthState(encodeOAuthState("short", "/"), "short")).toBeNull();
    expect(verifyOAuthState("not-base64-json", nonce)).toBeNull();
    expect(verifyOAuthState(Buffer.from("/user").toString("base64"), nonce)).toBeNull(); // old state format
  });

  it.each([
    ["/user/orders", "/user/orders"],
    ["https://evil.example.test", "/"],
    ["//evil.example.test", "/"],
    ["/\\evil.example.test", "/"],
    [undefined, "/"],
  ])("return path %s -> %s", (input, expected) => {
    expect(safeReturnPath(input)).toBe(expected);
  });
});

describe("Google sign-in routes", () => {
  it("start: HttpOnly Lax nonce cookie on the Google auth path, same nonce in state", async () => {
    const { state, cookie, cookiePair } = await startSignIn();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth\/google/);
    expect(verifyOAuthState(state, decodeURIComponent(cookiePair.split("=")[1] as string))).toBe(
      "/user/orders",
    );
  });

  it("start: an off-site returnTo is replaced by /", async () => {
    const { state, cookiePair } = await startSignIn("https://evil.example.test/x");
    expect(verifyOAuthState(state, decodeURIComponent(cookiePair.split("=")[1] as string))).toBe(
      "/",
    );
  });

  it("callback without the cookie (a link sent to the victim) is refused", async () => {
    handleGoogleCallback.mockClear();
    const { state } = await startSignIn();
    const res = await request(app)
      .get(`/api/v1/auth/google/callback?code=c&state=${state}`)
      .expect(302);
    expect(res.headers.location).toBe(`${FRONTEND}/login?error=oauth_state`);
    expect(handleGoogleCallback).not.toHaveBeenCalled();
  });

  it("callback with another browser's cookie is refused", async () => {
    handleGoogleCallback.mockClear();
    const attacker = await startSignIn();
    const victim = await startSignIn();
    const res = await request(app)
      .get(`/api/v1/auth/google/callback?code=c&state=${attacker.state}`)
      .set("Cookie", victim.cookiePair)
      .expect(302);
    expect(res.headers.location).toBe(`${FRONTEND}/login?error=oauth_state`);
    expect(handleGoogleCallback).not.toHaveBeenCalled();
  });

  it("callback from the same browser signs in, returns to the path and clears the cookie", async () => {
    handleGoogleCallback.mockClear();
    const { state, cookiePair } = await startSignIn("/user/orders");
    const res = await request(app)
      .get(`/api/v1/auth/google/callback?code=c&state=${state}`)
      .set("Cookie", cookiePair)
      .expect(302);
    expect(handleGoogleCallback).toHaveBeenCalledWith("c", "/user/orders");
    // Spec 065: a one-time code in the address, no token cookies on this host
    expect(createOAuthHandoff).toHaveBeenCalledWith("u1", "/user/orders");
    expect(res.headers.location).toBe(
      `${FRONTEND}/auth/google/callback?code=one-time-code&returnTo=${encodeURIComponent("/user/orders")}`,
    );
    const setCookies = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
    expect(setCookies.filter((c) => c.startsWith("oauth_temp_"))).toEqual([]);
    const cleared = ([] as string[])
      .concat(res.headers["set-cookie"] ?? [])
      .find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=;`));
    expect(cleared).toBeDefined();
  });
});
