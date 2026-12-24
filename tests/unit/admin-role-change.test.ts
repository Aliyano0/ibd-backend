/**
 * Changing a user's role (spec 048), deactivating or deleting an account (spec 071): the shop can never be left
 * without an active admin.
 * The database is stubbed.
 */
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

let target: { id: string; role: string; password?: null; orders?: [] } | null = null;
let otherActiveAdmins = 0;
const update = jest.fn(async (args: { data: { role: string } }) => ({
  id: "u1",
  role: args.data.role,
}));
// Spec 053 §3: a role change also raises tokenVersion and deletes sessions.
const sessionDeleteMany = jest.fn(async () => ({ count: 1 }));

const db = {
  user: {
    findUnique: jest.fn(async () => target),
    update: (a: Parameters<typeof update>[0]) => update(a),
  },
  session: { deleteMany: sessionDeleteMany },
  // Spec 071: the active admins, read under a lock inside the transaction
  $queryRaw: jest.fn(async () => [
    ...(target?.role === "ADMIN" ? [{ id: "u1" }] : []),
    ...Array.from({ length: otherActiveAdmins }, (_, i) => ({ id: `other-${i}` })),
  ]),
  $transaction: async (run: (tx: unknown) => Promise<unknown>) => run(db),
};
jest.unstable_mockModule("@config/database.js", () => ({ prisma: db }));

const { updateUserRole, updateUserStatus } = await import("@services/admin.service.js");
const { deleteAccount } = await import("@services/auth.service.js");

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

describe("deactivating or deleting an admin (spec 071)", () => {
  const removals = [
    ["deactivating", () => updateUserStatus("u1", { isActive: false }), "last active admin"],
    ["deleting their own account", () => deleteAccount("u1"), "You are the only admin"],
  ] as const;

  beforeEach(() => {
    update.mockClear();
    target = { id: "u1", role: "ADMIN", password: null, orders: [] };
    otherActiveAdmins = 0;
  });

  it.each(removals)("%s is refused for the last active admin", async (_name, remove, message) => {
    await expect(remove()).rejects.toThrow(message);
    expect(update).not.toHaveBeenCalled();
  });

  it.each(removals)("%s is fine when another active admin remains", async (_name, remove) => {
    otherActiveAdmins = 1;
    await expect(remove()).resolves.toBeTruthy();
  });

  it.each(removals)("%s is fine for a customer", async (_name, remove) => {
    target = { id: "u1", role: "USER", password: null, orders: [] };
    await expect(remove()).resolves.toBeTruthy();
  });
});
