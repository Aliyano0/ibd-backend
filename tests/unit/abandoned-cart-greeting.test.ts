/** Spec 062 phase 3: the scheduled reminder greets a guest by the name typed for delivery. */
import { describe, expect, it, jest } from "@jest/globals";

const send = jest.fn<(to: string, data: { customerName: string }) => Promise<void>>();
const draft = (shippingAddress: object) => ({
  id: "d1",
  guestEmail: "guest@example.test",
  userId: null,
  shippingAddress,
});
const findMany = jest.fn<() => Promise<unknown>>();

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: {
    draftOrder: {
      findMany: () => findMany(),
      findFirst: jest.fn(async () => null),
      update: jest.fn(async () => ({})),
    },
  },
}));
jest.unstable_mockModule("@utils/logger.js", () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.unstable_mockModule("@services/email.service.js", () => ({ sendAbandonedCartEmail: send }));
jest.unstable_mockModule("@services/draft-order.service.js", () => ({
  savedCheckoutEmail: jest.fn(async () => ({ items: [{ name: "Tape", quantity: 1, price: 1 }] })),
  markAbandonedEmailSent: jest.fn(),
}));

const { abandonedCartEmailJob } = await import("../../src/jobs/abandoned-cart-email.job.ts");

describe("abandoned cart reminder greeting", () => {
  it.each([
    [{ fullName: "Sana Ahmed" }, "Sana Ahmed"],
    [{}, "Customer"],
  ])("greets a guest with %j as %s", async (address, name) => {
    send.mockClear();
    findMany.mockResolvedValue([draft(address)]);
    await abandonedCartEmailJob();
    expect(send.mock.calls[0]![1].customerName).toBe(name);
  });
});
