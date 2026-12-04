/**
 * Changing a user's role (spec 048): the shop can never be left without an active admin.
 * The database is stubbed.
 */
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

let target: { id: string; role: string } | null = null;
let otherActiveAdmins = 0;
const update = jest.fn(async (args: { data: { role: string } }) => ({
  id: "u1",
  role: args.data.role,
}));
// Spec 053 §3: a role change also raises tokenVersion and deletes sessions.
const sessionDeleteMany = jest.fn(async () => ({ count: 1 }));

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    user: {
      findUnique: jest.fn(async () => target),
      count: jest.fn(async () => otherActiveAdmins),
      update: (a: Parameters<typeof update>[0]) => update(a),
    },
    session: { deleteMany: sessionDeleteMany },
  },
}));

const { updateUserRole } = await import("@services/admin.service.js");

describe("updateUserRole", () => {
  beforeEach(() => {
    update.mockClear();
    sessionDeleteMany.mockClear();
    target = { id: "u1", role: "ADMIN" };
    otherActiveAdmins = 0;
  });

  it("refuses to demote the last active admin", async () => {
    await expect(updateUserRole("u1", { role: "MODERATOR" })).rejects.toThrow("last active admin");
    await expect(updateUserRole("u1", { role: "USER" })).rejects.toThrow("last active admin");
    expect(update).not.toHaveBeenCalled();
  });

  it("allows demoting an admin when another active admin remains", async () => {
    otherActiveAdmins = 1;
    const user = await updateUserRole("u1", { role: "MODERATOR" });
    expect(user.role).toBe("MODERATOR");
  });

  it("promotes a customer to moderator and revokes their old tokens", async () => {
    target = { id: "u1", role: "USER" };
    const user = await updateUserRole("u1", { role: "MODERATOR" });
    expect(user.role).toBe("MODERATOR");
    expect(update).toHaveBeenCalledTimes(2); // role update + tokenVersion bump
    expect(sessionDeleteMany).toHaveBeenCalledWith({ where: { userId: "u1" } });
  });

  it("keeping an admin an admin is always fine", async () => {
    const user = await updateUserRole("u1", { role: "ADMIN" });
    expect(user.role).toBe("ADMIN");
  });

  it("unknown user → 404", async () => {
    target = null;
    await expect(updateUserRole("nope", { role: "USER" })).rejects.toThrow("User not found");
  });
});
