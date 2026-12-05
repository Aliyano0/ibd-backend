/**
 * Logger credential-redaction tests (spec 041 §7.7 — finding A3, enforcement #2).
 *
 * This suite asserts the **logger's backstop**, which is the second of two
 * independent layers:
 *
 *   1. `xpaySanitizeError()` — an allow-list applied where the axios error is
 *      caught, so the raw error is never logged or stored at all
 *      (see tests/unit/xpay-client.test.ts)
 *   2. this one — a broad key scrub inside `utils/logger.ts`, so that a careless
 *      `logger.error('…', { error })` **anywhere** in the codebase still cannot
 *      write a gateway credential to disk.
 *
 * Layer 2 was broken until this test existed: the key pattern's `api_?key`
 * alternative accepted only an underscore, so `x-api-key` (hyphenated, exactly
 * how axios stores headers in `error.config.headers`) matched nothing and the
 * API key was written in plaintext while the adjacent `x-signature` was
 * scrubbed — a scrub that looked like it was working.
 *
 * Note the deliberate scope: this layer covers *credentials*. Customer PII in a
 * serialized request body is not "secret"-shaped and is handled by the two
 * boundary layers instead (`xpaySanitizeError`, and M1's `redactForLogs`).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Must be set before the logger module is first imported — it reads this at load.
const LOG_DIR = path.join(os.tmpdir(), "ibd-logger-redaction-test");
process.env.LOG_FILE_PATH = LOG_DIR;

const API_KEY = "xpay_sk_test_SECRETKEY123";
const SIGNATURE = "SIGNATUREABC123";

const readAllLogs = (): string => {
  if (!fs.existsSync(LOG_DIR)) return "";
  return fs
    .readdirSync(LOG_DIR)
    .map((file) => fs.readFileSync(path.join(LOG_DIR, file), "utf8"))
    .join("\n");
};

describe("logger credential redaction (spec 041 A3 enforcement #2)", () => {
  beforeAll(() => {
    fs.rmSync(LOG_DIR, { recursive: true, force: true });
  });

  afterAll(() => {
    fs.rmSync(LOG_DIR, { recursive: true, force: true });
  });

  it("scrubs the credentials axios attaches to its errors", async () => {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const logger = (await import("@utils/logger.js")).default;

    const headers = {
      "x-api-key": API_KEY,
      "x-signature": SIGNATURE,
      "x-account-id": "acct-1",
    };

    const error = Object.assign(new Error("Request failed with status code 401"), {
      name: "AxiosError",
      code: "ERR_BAD_REQUEST",
      config: { method: "post", headers, data: '{"amount":500}' },
      request: { _body: '{"amount":500}' },
      response: {
        status: 401,
        data: { responseStatus: "INVALID_SIGNATURE", message: "Invalid signature" },
        config: { headers },
      },
    });

    logger.error("raw axios error", { error });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const content = readAllLogs();

    // Proves the log file was actually written — without this the two negative
    // assertions below could pass vacuously.
    expect(content).toContain("[REDACTED]");
    expect(content).not.toContain(API_KEY);
    expect(content).not.toContain(SIGNATURE);
  }, 10_000);

  it("scrubs the alternative spellings of the same header", async () => {
    const logger = (await import("@utils/logger.js")).default;

    // NOTE: deliberately no `rmSync` here. Winston holds the log file open, so
    // deleting the directory mid-suite leaves it writing to the unlinked inode
    // and the re-created directory reads back empty — which makes the assertions
    // below pass or fail for the wrong reason.
    const altKey = "xpay_sk_test_ALTKEY456";

    logger.error("spellings", {
      a: { x_api_key: altKey },
      b: { "X-Api-Key": altKey },
      c: { apiKey: altKey },
      d: { authorization: `Bearer ${altKey}` },
    });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const content = readAllLogs();
    expect(content).toContain("[REDACTED]");
    expect(content).not.toContain(altKey);
  }, 10_000);

  it("scrubs header shapes that have no keys to match", async () => {
    const logger = (await import("@utils/logger.js")).default;

    // These two leaked before array handling was added: key-based redaction
    // cannot see a header expressed as an array value, and `req.rawHeaders` is
    // the most natural thing to log when debugging a webhook.
    const pairKey = "xpay_sk_test_PAIRKEY789";
    const rawKey = "xpay_sk_test_RAWKEY789";

    logger.error("pairs", { headers: [{ name: "x-api-key", value: pairKey }] });
    logger.error("rawHeaders", { rawHeaders: ["x-api-key", rawKey, "host", "example.test"] });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const content = readAllLogs();
    expect(content).toContain("example.test"); // the harmless pair is still readable
    expect(content).not.toContain(pairKey);
    expect(content).not.toContain(rawKey);
  }, 10_000);

  it("keeps the sentences inside an alert detail array readable", async () => {
    const logger = (await import("@utils/logger.js")).default;

    // Regression (spec 041 §13.1): a two-element array of human sentences was read as
    // `req.rawHeaders` name/value pairs, so the second sentence — the one naming the
    // cause of a rejected webhook — was written as `[REDACTED]` and the ops email
    // arrived unable to explain itself. The pair heuristic now requires the name half
    // to be a plausible HTTP header token, which sentences never are.
    const firstLine = "signature header present: false";
    const secondLine = "a wrong secret after a rotation, or a probe against a public endpoint";
    logger.error("ops alert", { details: [firstLine, secondLine] });
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const content = readAllLogs();
    expect(content).toContain(firstLine.slice(0, 20));
    expect(content).toContain(secondLine);
  }, 10_000);

  it("scrubs the key when it is interpolated into a bare message string", async () => {
    const logger = (await import("@utils/logger.js")).default;

    // No key name is involved at all here, so only a value-shape rule can help.
    const interpolated = "xpay_sk_test_INTERPOLATED321";
    logger.error(`XPay rejected the request, using key ${interpolated}`);
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(readAllLogs()).not.toContain(interpolated);
  }, 10_000);

  describe("customer PII (spec 041 §7.7)", () => {
    const EMAIL = "ayesha.khan+books@example.com";
    const INTL_PHONE = "+923001234567";
    const LOCAL_PHONE = "0300-1234567";

    it("scrubs PII keys, covering guestEmail/guestPhone/emailAddress", async () => {
      const logger = (await import("@utils/logger.js")).default;

      logger.error("pii-keys", {
        email: EMAIL,
        guestEmail: EMAIL,
        emailAddress: EMAIL,
        phone: INTL_PHONE,
        guestPhone: INTL_PHONE,
        phoneNumber: LOCAL_PHONE,
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));

      const content = readAllLogs();
      expect(content).not.toContain(EMAIL);
      expect(content).not.toContain(INTL_PHONE);
      expect(content).not.toContain(LOCAL_PHONE.replace("-", ""));
    }, 10_000);

    it("scrubs PII interpolated into a message, where no key exists", async () => {
      const logger = (await import("@utils/logger.js")).default;

      // Shaped like a message that has an address written into it
      // ("Email to ${to} failed but operation will continue"), which key-matching
      // cannot reach because the address is already inside the string.
      logger.warn(`Email to ${EMAIL} failed but operation will continue`);
      logger.warn(`Call the customer back on ${INTL_PHONE} about ${LOCAL_PHONE}`);
      await new Promise((resolve) => setTimeout(resolve, 1500));

      const content = readAllLogs();
      expect(content).not.toContain(EMAIL);
      expect(content).not.toContain(INTL_PHONE);
      expect(content).not.toContain("0300-1234567");
    }, 10_000);

    it("keeps the diagnostics that make a payment failure debuggable", async () => {
      const logger = (await import("@utils/logger.js")).default;

      // Negative controls. The phone patterns deliberately require a leading `+`
      // or the local 03xx shape, so ordinary long identifiers survive. If this
      // test starts failing, someone has broadened phone matching into a generic
      // digit-run rule — which would redact order numbers and transaction ids.
      const PI_ID = "xpay_pi_9f3c1a77b2e4";
      const ORDER_NUMBER = "IBD-2026-1234567";
      const CUID = "cm5x8z9a10000abcd1234efgh";
      const TXN_ID = "1234567890123"; // 13-digit provider transaction id
      const AMOUNT = "1649";

      logger.error("identifiers", {
        paymentIntentId: PI_ID,
        orderNumber: ORDER_NUMBER,
        id: CUID,
        transactionId: TXN_ID,
        amountSent: AMOUNT,
      });
      await new Promise((resolve) => setTimeout(resolve, 1500));

      const content = readAllLogs();
      expect(content).toContain(PI_ID);
      expect(content).toContain(ORDER_NUMBER);
      expect(content).toContain(CUID);
      expect(content).toContain(TXN_ID);
      // File transports serialise with `winston.format.json()` — compact, i.e.
      // `"amountSent":"1649"`. (The console format is the pretty-printed one.)
      expect(content).toContain(`"amountSent":"${AMOUNT}"`);
    }, 10_000);
  });
});
