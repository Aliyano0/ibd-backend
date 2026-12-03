/**
 * createAddress must not let request-body fields choose the owner (spec 045 §8).
 * It used to write `{ userId, ...data }`, so a body containing another user's `userId` replaced the
 * caller's id and created the address in that other account (reproduced against the real endpoint).
 */

import type { CreateAddressInput } from "@validators/user.validator.js";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const create = jest.fn(async (args: { data: Record<string, unknown> }) => ({
  id: "a1",
  ...args.data,
}));
const updateMany = jest.fn(async () => ({ count: 0 }));

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    address: {
      create: (a: Parameters<typeof create>[0]) => create(a),
      updateMany: () => updateMany(),
    },
  },
}));

const { createAddress } = await import("@services/user.service.js");

const address = {
  fullName: "Sara Ali",
  phoneNumber: "923332359864",
  addressLine1: "12 Street",
  city: "Karachi",
  state: "Sindh",
  postalCode: "75160",
  country: "Pakistan",
};

describe("createAddress", () => {
  beforeEach(() => {
    create.mockClear();
    updateMany.mockClear();
  });

  it("owns the address by the caller even if the data carries another userId", async () => {
    await createAddress("caller-id", {
      ...address,
      userId: "victim-id",
      id: "forced-id",
      createdAt: new Date(0),
    } as CreateAddressInput);

    const data = create.mock.calls[0][0].data;
    expect(data.userId).toBe("caller-id");
    expect(data).not.toHaveProperty("id");
    expect(data).not.toHaveProperty("createdAt");
  });

  it("stores exactly the declared address fields and defaults isDefault to false", async () => {
    await createAddress("caller-id", address as CreateAddressInput);
    expect(create.mock.calls[0][0].data).toEqual({
      userId: "caller-id",
      ...address,
      addressLine2: null,
      isDefault: false,
    });
  });

  it("un-sets the other default addresses first when this one is the default", async () => {
    await createAddress("caller-id", { ...address, isDefault: true });
    expect(updateMany).toHaveBeenCalledTimes(1);
  });
});
