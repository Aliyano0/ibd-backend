import { describe, it, expect } from "@jest/globals";
import jwt from "jsonwebtoken";
import {
  generateAccessToken,
  generateRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from "@config/jwt.js";
import type { AuthUser } from "@/src/types/express.js";
import { USER_ROLES } from "@utils/constants.js";

/**
 * Spec 053 §3. A token version (`tv`) lets a valid access token be revoked
 * without a database lookup at verification time in the JWT layer itself.
 * A token made before the deploy has no `tv` and must count as version 0.
 */
const user = (tokenVersion?: number): AuthUser => ({
  id: "user-1",
  email: "buyer@example.com",
  role: USER_ROLES.USER,
  tokenVersion,
});

const decode = (token: string): Record<string, unknown> =>
  jwt.decode(token) as unknown as Record<string, unknown>;

describe("spec 053 §3 — token version in JWTs", () => {
  it("writes tv=0 when the user has no tokenVersion", () => {
    const token = generateAccessToken(user());
    expect(decode(token).tv).toBe(0);
  });

  it("writes the user's tokenVersion into a new access token", () => {
    const token = generateAccessToken(user(3));
    expect(decode(token).tv).toBe(3);
  });

  it("returns the tokenVersion from a verified access token", () => {
    expect(verifyAccessToken(generateAccessToken(user(3))).tokenVersion).toBe(3);
  });

  it("counts an access token without tv as version 0", () => {
    const oldToken = jwt.sign(
      { userId: user().id, email: user().email, role: user().role },
      process.env.JWT_SECRET as string,
      { expiresIn: "15m" },
    );
    expect(decode(oldToken).tv).toBeUndefined();
    expect(verifyAccessToken(oldToken).tokenVersion).toBe(0);
  });

  it("writes tv into a new refresh token", () => {
    const token = generateRefreshToken(user(2));
    expect(decode(token).tv).toBe(2);
  });

  it("returns the tokenVersion from a verified refresh token", () => {
    expect(verifyRefreshToken(generateRefreshToken(user(2))).tokenVersion).toBe(2);
  });

  it("counts a refresh token without tv as version 0", () => {
    const oldToken = jwt.sign(
      { userId: user().id, email: user().email, role: user().role },
      process.env.JWT_REFRESH_SECRET as string,
      { expiresIn: "7d" },
    );
    expect(verifyRefreshToken(oldToken).tokenVersion).toBe(0);
  });
});

/** Spec 061 §9 D3: two sign-ins in one second used to make the same refresh token. */
describe("spec 061 D3 — refresh tokens are unique", () => {
  it("gives two different tokens for the same user in the same second", () => {
    const first = generateRefreshToken(user(1));
    const second = generateRefreshToken(user(1));
    expect(first).not.toBe(second);
    expect(decode(first).jti).toEqual(expect.any(String));
    expect(decode(first).jti).not.toBe(decode(second).jti);
  });

  it("still verifies a refresh token made before the id existed", () => {
    const oldToken = jwt.sign(
      { userId: user().id, email: user().email, role: user().role },
      process.env.JWT_REFRESH_SECRET as string,
      { expiresIn: "7d" },
    );
    expect(decode(oldToken).jti).toBeUndefined();
    expect(verifyRefreshToken(oldToken).id).toBe(user().id);
  });
});
