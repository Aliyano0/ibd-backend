/** Spec 062 §4.1: the Brevo API client. `fetch` is a stub; nothing leaves the machine. */
import { afterAll, beforeEach, describe, expect, it, jest } from "@jest/globals";

const log = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.unstable_mockModule("@utils/logger.js", () => ({ default: log }));

const { sendBrevoEmail, brevoBreaker } = await import("@services/email/brevo-client.js");

const guarded = globalThis.fetch;
const request = jest.fn<(url: string, init: RequestInit) => Promise<Response>>();

const answer = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const accepted = () => answer(201, { messageId: "<abc@relay.brevo.com>" });

const email = {
  to: "shopper@example.test",
  subject: "Your order",
  html: "<p>Hello</p>",
};

const sentBody = (call = 0) =>
  JSON.parse(request.mock.calls[call]?.[1].body as string) as Record<string, unknown> & {
    headers: { idempotencyKey: string };
  };

beforeEach(() => {
  process.env.BREVO_API_KEY = "test-key";
  process.env.EMAIL_FROM = "noreply@example.test";
  delete process.env.EMAIL_FROM_NAME;
  globalThis.fetch = request as unknown as typeof fetch;
  request.mockReset().mockImplementation(async () => accepted());
  brevoBreaker.reset();
  Object.values(log).forEach((fn) => fn.mockClear());
});

afterAll(() => {
  process.env.BREVO_API_KEY = "";
  globalThis.fetch = guarded;
});

describe("sending through Brevo", () => {
  it("posts the email with the key, sender, reply address, tag and an idempotency key", async () => {
    await expect(
      sendBrevoEmail({ ...email, text: "Hello", replyTo: "info@example.test", tag: "WELCOME" }),
    ).resolves.toEqual({ sent: true, messageId: "<abc@relay.brevo.com>" });

    const [url, init] = request.mock.calls[0]!;
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "api-key": "test-key" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(sentBody()).toEqual({
      sender: { email: "noreply@example.test", name: "Iqbal Book Depot" },
      to: [{ email: "shopper@example.test" }],
      subject: "Your order",
      htmlContent: "<p>Hello</p>",
      textContent: "Hello",
      replyTo: { email: "info@example.test" },
      tags: ["WELCOME"],
      headers: { idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) },
    });
  });

  it("leaves out what it was not given", async () => {
    await sendBrevoEmail(email);
    expect(Object.keys(sentBody()).sort()).toEqual(
      ["headers", "htmlContent", "sender", "subject", "to"].sort(),
    );
  });

  it("sends nothing without a key", async () => {
    process.env.BREVO_API_KEY = "";
    await expect(sendBrevoEmail(email)).resolves.toEqual({
      sent: false,
      reason: "Brevo API key not configured",
    });
    expect(request).not.toHaveBeenCalled();
  });

  it.each([429, 503])(
    "tries once more after a %s, with the same idempotency key",
    async (status) => {
      request.mockImplementationOnce(async () => answer(status, {}, { "retry-after": "0" }));
      await expect(sendBrevoEmail(email)).resolves.toMatchObject({ sent: true });
      expect(request).toHaveBeenCalledTimes(2);
      expect(sentBody(1).headers.idempotencyKey).toBe(sentBody(0).headers.idempotencyKey);
    },
  );

  it("gives up after the second refusal", async () => {
    request.mockImplementation(async () => answer(429, {}, { "x-sib-ratelimit-reset": "0" }));
    await expect(sendBrevoEmail(email)).resolves.toMatchObject({
      sent: false,
      reason: "Brevo answered 429",
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("counts the email as sent when the retry is told it already was", async () => {
    request
      .mockImplementationOnce(async () => answer(503, {}, { "retry-after": "0" }))
      .mockImplementationOnce(async () => answer(400, { code: "duplicate_parameter" }));
    await expect(sendBrevoEmail(email)).resolves.toEqual({ sent: true, messageId: null });
  });

  it("does not wait for a long rate limit", async () => {
    request.mockImplementation(async () => answer(429, {}, { "x-sib-ratelimit-reset": "600" }));
    await expect(sendBrevoEmail(email)).resolves.toMatchObject({ sent: false });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("does not try again after a timeout", async () => {
    request.mockImplementation(async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    await expect(sendBrevoEmail(email)).resolves.toEqual({
      sent: false,
      reason: "The operation timed out.",
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("reports a refusal without logging Brevo's words, which can quote the address", async () => {
    request.mockImplementation(async () =>
      answer(400, { code: "invalid_parameter", message: "bad address shopper@example.test" }),
    );
    await expect(sendBrevoEmail(email)).resolves.toEqual({
      sent: false,
      reason: "Brevo answered 400 (invalid_parameter)",
      detail: "bad address shopper@example.test",
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.error.mock.calls)).not.toContain("bad address");
  });

  it("stops calling Brevo after repeated server errors", async () => {
    request.mockImplementation(async () => answer(500, {}));
    for (let i = 0; i < 5; i += 1) await sendBrevoEmail(email);
    request.mockClear();
    await expect(sendBrevoEmail(email)).resolves.toMatchObject({ sent: false });
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps calling after refusals that are our own fault", async () => {
    request.mockImplementation(async () => answer(401, { code: "unauthorized" }));
    for (let i = 0; i < 7; i += 1) await sendBrevoEmail(email);
    expect(request).toHaveBeenCalledTimes(7);
  });
});
