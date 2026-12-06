/**
 * Spec 060: Google sign-in runs on `google-auth-library` alone (the 204 MB `googleapis` package is gone).
 * Pins the calls the flow makes: consent URL options, code exchange, and the v2 userinfo endpoint, and that a new
 * Google user is created from that profile.
 */
import { describe, expect, it, jest, beforeEach } from "@jest/globals";

jest.mock("@utils/logger.js");

const calls: { ctor?: unknown; authUrl?: unknown; code?: unknown; requestUrl?: unknown } = {};
let profile: Record<string, unknown> = {
  id: "g-123",
  email: "new.user@example.test",
  name: "New User",
  picture: "https://p.example/x.png",
};

jest.unstable_mockModule("google-auth-library", () => ({
  OAuth2Client: class {
    constructor(options: unknown) {
      calls.ctor = options;
    }
    generateAuthUrl(options: unknown) {
      calls.authUrl = options;
      return "https://accounts.google.com/o/oauth2/v2/auth?x=1";
    }
    async getToken(code: unknown) {
      calls.code = code;
      return { tokens: { access_token: "google-access" } };
    }
    setCredentials() {}
    async request(options: { url: string }) {
      calls.requestUrl = options.url;
      return { data: profile };
    }
  },
}));

const created: unknown[] = [];
const sessions: Array<Record<string, unknown>> = [];
jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    user: {
      findUnique: async () => null,
      update: async () => {
        throw new Error("not expected");
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return {
          id: "u-1",
          role: "USER",
          isActive: true,
          tokenVersion: 0,
          password: null,
          ...data,
        };
      },
    },
    session: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        sessions.push(data);
        return data;
      },
    },
  },
  default: {},
}));

process.env.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";
process.env.GOOGLE_CLIENT_SECRET = "client-secret";
process.env.GOOGLE_CALLBACK_URL = "http://localhost:5000/api/v1/auth/google/callback";

const svc = await import("../../src/services/google-auth.service.js");
const { hashToken } = await import("../../src/utils/token-hash.js");
const { verifyAccessToken } = await import("../../src/config/jwt.js");

beforeEach(() => {
  created.length = 0;
  sessions.length = 0;
});

describe("Google sign-in on google-auth-library (spec 060)", () => {
  it("builds the consent URL with the configured client, scopes and state", () => {
    const url = svc.getAuthorizationUrl("state-123");
    expect(url).toMatch(/^https:\/\/accounts\.google\.com\//);
    expect(calls.ctor).toEqual({
      clientId: "client-id.apps.googleusercontent.com",
      clientSecret: "client-secret",
      redirectUri: "http://localhost:5000/api/v1/auth/google/callback",
    });
    expect(calls.authUrl).toMatchObject({
      access_type: "offline",
      state: "state-123",
      scope: [
        "https://www.googleapis.com/auth/userinfo.email",
        "https://www.googleapis.com/auth/userinfo.profile",
      ],
    });
  });

  it("exchanges the code, reads the v2 userinfo endpoint and creates the user", async () => {
    const result = await svc.handleGoogleCallback("the-code", "/user/orders");
    expect(calls.code).toBe("the-code");
    expect(calls.requestUrl).toBe("https://www.googleapis.com/oauth2/v2/userinfo");
    expect(created[0]).toMatchObject({
      email: "new.user@example.test",
      googleId: "g-123",
      fullName: "New User",
    });
    expect(result.returnTo).toBe("/user/orders");
    expect(typeof result.accessToken).toBe("string");
  });

  // Spec 061 B3: the same session rules as a password sign-in (spec 053 §3)
  it("starts a 7-day session that holds only the hash of the refresh token", async () => {
    const before = Date.now();
    const result = await svc.handleGoogleCallback("the-code", "/");
    expect(sessions).toHaveLength(1);
    const { expiresAt, ...stored } = sessions[0]!;
    expect(stored).toEqual({
      userId: "u-1",
      refreshToken: null,
      refreshTokenHash: hashToken(result.refreshToken),
    });
    const week = 7 * 24 * 60 * 60 * 1000;
    expect((expiresAt as Date).getTime()).toBeGreaterThanOrEqual(before + week);
    expect((expiresAt as Date).getTime()).toBeLessThanOrEqual(Date.now() + week);
    expect(verifyAccessToken(result.accessToken)).toMatchObject({
      id: "u-1",
      email: "new.user@example.test",
      role: "USER",
      tokenVersion: 0,
    });
    expect(result.user).not.toHaveProperty("password");
  });

  it("refuses a profile without an email", async () => {
    profile = { id: "g-9" };
    await expect(svc.handleGoogleCallback("c", "/")).rejects.toThrow(/email/i);
    profile = { id: "g-123", email: "new.user@example.test", name: "New User" };
  });
});
