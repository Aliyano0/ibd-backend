import { fakeRequest } from "../helpers/express-fakes.js";
import { describe, it, expect } from "@jest/globals";
import { isAdminRequest } from "@utils/admin-request.js";

describe("isAdminRequest", () => {
  it.each([
    ["no user (visitor / invalid token)", {}, false],
    ["customer", { user: { role: "USER" } }, false],
    ["admin", { user: { role: "ADMIN" } }, true],
  ])("%s", (_n, req, expected) => {
    expect(isAdminRequest(fakeRequest(req))).toBe(expected);
  });
});
