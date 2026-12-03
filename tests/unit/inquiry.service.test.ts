/**
 * Inquiry service (spec 045) — the three promises that matter:
 *  1. a tripped honeypot is discarded silently (stores nothing, sends nothing, looks like success);
 *  2. the owner's email is a convenience — losing it must not fail the customer's request;
 *  3. no customer contact details are ever written to the logs, and the raw IP is never stored.
 * The database, the mailer and the logger are stubbed.
 */

import type { CreateInquiryData } from "@validators/inquiry.validator.js";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const create = jest.fn(async (args: { data: Record<string, unknown> }) => ({
  id: "inq_1",
  ...args.data,
}));
const notify = jest.fn(async (_inquiry: unknown) => undefined);
const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };

jest.unstable_mockModule("@config/database.js", () => ({
  prisma: { inquiry: { create: (args: Parameters<typeof create>[0]) => create(args) } },
}));
jest.unstable_mockModule("@services/email.service.js", () => ({
  sendAdminInquiryNotification: (i: unknown) => notify(i),
}));
jest.unstable_mockModule("@utils/logger.js", () => ({ default: log }));

const { createInquiry } = await import("@services/inquiry.service.js");

const input: CreateInquiryData = {
  type: "SCHOOL_LIST",
  name: "Sara Ali",
  phone: "923332359864",
  email: "sara@example.com",
  message: "Class 5 list for Beaconhouse, please.",
  quantity: undefined,
  deliveryArea: "Landhi",
  source: "hero-school",
};

const everythingLogged = () =>
  JSON.stringify([log.info, log.warn, log.error, log.debug].map((f) => f.mock.calls));

describe("createInquiry", () => {
  beforeEach(() => {
    create.mockClear();
    notify.mockClear();
    Object.values(log).forEach((f) => f.mockClear());
  });

  it("saves the inquiry, notifies the owner once, and returns its id", async () => {
    const result = await createInquiry(input, "203.0.113.7");

    expect(result).toEqual({ id: "inq_1" });
    expect(create).toHaveBeenCalledTimes(1);
    const saved = create.mock.calls[0][0].data;
    expect(saved).toMatchObject({
      type: "SCHOOL_LIST",
      name: "Sara Ali",
      phone: "923332359864",
      deliveryArea: "Landhi",
      source: "hero-school",
    });
    expect(saved.quantity).toBeNull(); // optional fields become null, not undefined
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("stores a salted hash of the IP, never the address itself", async () => {
    await createInquiry(input, "203.0.113.7");
    const { ipHash } = create.mock.calls[0][0].data as { ipHash: string };

    expect(ipHash).toMatch(/^[a-f0-9]{32}$/);
    expect(JSON.stringify(create.mock.calls)).not.toContain("203.0.113.7");
  });

  it("stores no hash when the IP is unknown", async () => {
    await createInquiry(input, undefined);
    expect((create.mock.calls[0][0].data as { ipHash: unknown }).ipHash).toBeNull();
  });

  it("discards a honeypot submission: nothing stored, nothing sent, still looks like success", async () => {
    const result = await createInquiry({ ...input, website: "http://spam.example" }, "203.0.113.7");

    expect(create).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(typeof result.id).toBe("string");
    expect(result.id.length).toBeGreaterThan(0);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("still succeeds when the owner email fails", async () => {
    notify.mockRejectedValueOnce(new Error("SMTP down"));

    await expect(createInquiry(input, "203.0.113.7")).resolves.toEqual({ id: "inq_1" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it("never logs the customer’s name, phone, email or message", async () => {
    notify.mockRejectedValueOnce(new Error("SMTP down"));
    await createInquiry(input, "203.0.113.7");
    await createInquiry({ ...input, website: "x" }, "203.0.113.7");

    const logged = everythingLogged();
    for (const secret of [
      "Sara Ali",
      "923332359864",
      "sara@example.com",
      "Beaconhouse",
      "203.0.113.7",
    ]) {
      expect(logged).not.toContain(secret);
    }
  });
});
