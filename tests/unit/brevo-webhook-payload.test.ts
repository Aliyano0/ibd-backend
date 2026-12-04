/** The Brevo webhook checks the types of what it reads (spec 058, follow-up fix). */
import { beforeEach, describe, expect, it, jest } from "@jest/globals";
import { fakeRequest, fakeResponse } from "../helpers/express-fakes.js";

const secret = "test-brevo-webhook-secret";
process.env.BREVO_WEBHOOK_SECRET = secret;

interface Update {
  where: { messageId: { in: string[] } };
  data: Record<string, unknown>;
}
const updateMany = jest.fn(async (_args: Update) => ({ count: 1 }));
jest.unstable_mockModule("@config/database.js", () => ({
  prisma: { emailLog: { updateMany } },
}));

const { handleBrevoWebhook } = await import("@controllers/webhook.controller.js");

const post = async (body: unknown): Promise<number> => {
  const status = jest.fn<(code: number) => unknown>().mockReturnThis();
  await handleBrevoWebhook(
    fakeRequest({ headers: { authorization: `Bearer ${secret}` }, body }),
    fakeResponse({ status, json: jest.fn() }),
  );
  return status.mock.calls[0]?.[0] as number;
};

const bareId = "201798300811.5787683@relay.domain.com";
const messageId = `<${bareId}>`;
const bothForms = { messageId: { in: [bareId, messageId] } };

describe("Brevo webhook payload", () => {
  beforeEach(() => updateMany.mockClear());

  it("processes a documented event", async () => {
    await expect(
      post({ event: "hard_bounce", "message-id": messageId, ts: 1604933619, reason: "down" }),
    ).resolves.toBe(200);
    expect(updateMany).toHaveBeenCalledWith({
      where: bothForms,
      data: { status: "BOUNCED", bouncedAt: new Date(1604933619000), errorMessage: "down" },
    });
  });

  // The log holds the id as the send API gave it, in angle brackets
  it("finds the email whether or not the webhook sends the brackets", async () => {
    await expect(post({ event: "delivered", "message-id": bareId })).resolves.toBe(200);
    expect(updateMany.mock.calls[0]?.[0].where).toEqual(bothForms);
  });

  // An object here would reach the database as a filter and could match every email log
  it.each([
    ["a filter as message-id", { event: "delivered", "message-id": { contains: "" } }],
    ["a number as message-id", { event: "delivered", "message-id": 42 }],
    ["a list as event", { event: ["delivered"], "message-id": messageId }],
    ["no body", undefined],
  ])("refuses %s", async (_name, body) => {
    await expect(post(body)).resolves.toBe(400);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it("uses the current time and a default reason when those are unusable", async () => {
    await expect(
      post({ event: "soft_bounce", "message-id": messageId, ts: "soon", reason: { a: 1 } }),
    ).resolves.toBe(200);
    const data = updateMany.mock.calls[0]?.[0].data;
    expect(data?.errorMessage).toBe("Email bounced");
    expect(Number.isNaN((data?.bouncedAt as Date).getTime())).toBe(false);
  });
});
