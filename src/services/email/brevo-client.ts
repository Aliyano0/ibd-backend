/**
 * Sending through Brevo's transactional email API (spec 062 §4.1): one `fetch`, no SDK, no SMTP.
 *
 * Never throws: a failed email must not fail an order. Without `BREVO_API_KEY` nothing is sent.
 */

import { randomUUID } from "node:crypto";
import logger from "@utils/logger.js";
import { createCircuitBreaker } from "@utils/circuit-breaker.js";

const ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const TIMEOUT_MS = 10_000;
/** A longer wait would hold up the request that is sending the email, so the email is recorded as failed instead */
const MAX_RETRY_WAIT_MS = 5_000;
const DEFAULT_RETRY_WAIT_MS = 1_000;

export interface OutgoingEmail {
  to: string;
  subject: string;
  html: string;
  /** The same message as plain text */
  text?: string | undefined;
  replyTo?: string | undefined;
  /** Shown in Brevo's reports and sent back by its webhook */
  tag?: string | undefined;
}

export type SendOutcome =
  { sent: true; messageId: string | null } | { sent: false; reason: string; detail?: string };

/** An answer from Brevo that was not a success */
class BrevoRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    /** Brevo's own words. They can quote the recipient's address, so they are never logged */
    readonly detail: string | undefined,
    /** How long to wait before the one retry; null when it must not be tried again */
    readonly retryWaitMs: number | null,
  ) {
    super(`Brevo answered ${status}${code ? ` (${code})` : ""}`);
    this.name = "BrevoRefusal";
  }
}

export const brevoBreaker = createCircuitBreaker({
  name: "brevo",
  failureThreshold: 5,
  successThreshold: 1,
  cooldownMs: 60_000,
  // No answer at all, or a server error. A 4xx is a bad request or key: ours to fix, not an outage.
  isFailure: (error) => !(error instanceof BrevoRefusal) || error.status >= 500,
});

/** Only "too many requests" and "unavailable" are worth a second try, and only when the wait is short */
function retryWait(response: Response): number | null {
  if (response.status !== 429 && response.status !== 503) return null;
  const header =
    response.headers.get("x-sib-ratelimit-reset") ?? response.headers.get("retry-after");
  const seconds = header === null ? NaN : Number(header);
  const wait = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : DEFAULT_RETRY_WAIT_MS;
  return wait <= MAX_RETRY_WAIT_MS ? wait : null;
}

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

async function post(apiKey: string, body: string): Promise<string | null> {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const answer = (await response.json().catch(() => ({}))) as {
    messageId?: unknown;
    code?: unknown;
    message?: unknown;
  };
  if (response.ok) return text(answer.messageId);
  throw new BrevoRefusal(
    response.status,
    text(answer.code),
    text(answer.message) ?? undefined,
    retryWait(response),
  );
}

/**
 * One try, and one more if Brevo asked us to come back. Never after a timeout. Both tries carry the same idempotency
 * key, so if the first did go through, Brevo answers `duplicate_parameter` and no second email is sent.
 */
async function postWithOneRetry(apiKey: string, body: string): Promise<string | null> {
  try {
    return await post(apiKey, body);
  } catch (error) {
    if (!(error instanceof BrevoRefusal) || error.retryWaitMs === null) throw error;
    await new Promise((resolve) => setTimeout(resolve, error.retryWaitMs ?? 0));
    try {
      return await post(apiKey, body);
    } catch (second) {
      if (second instanceof BrevoRefusal && second.code === "duplicate_parameter") return null;
      throw second;
    }
  }
}

export async function sendBrevoEmail(email: OutgoingEmail): Promise<SendOutcome> {
  const { to, subject } = email;
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    logger.info("Email not sent: BREVO_API_KEY is not set", { to, subject });
    return { sent: false, reason: "Brevo API key not configured" };
  }

  const body = JSON.stringify({
    sender: {
      email: process.env.EMAIL_FROM || "noreply@iqbalbookdepot.com",
      name: process.env.EMAIL_FROM_NAME || "Iqbal Book Depot",
    },
    to: [{ email: to }],
    subject,
    htmlContent: email.html,
    ...(email.text ? { textContent: email.text } : {}),
    ...(email.replyTo ? { replyTo: { email: email.replyTo } } : {}),
    ...(email.tag ? { tags: [email.tag] } : {}),
    headers: { idempotencyKey: randomUUID() },
  });

  try {
    const messageId = await brevoBreaker.execute(() => postWithOneRetry(apiKey, body));
    logger.info("Email sent via Brevo", { to, subject, messageId });
    return { sent: true, messageId };
  } catch (error) {
    // Not `instanceof Error`: a timeout is a DOMException, which is not one in every runtime
    const reason = text((error as { message?: unknown } | null)?.message) ?? "Unknown error";
    logger.error("Email not sent via Brevo (continuing)", { to, subject, reason });
    return {
      sent: false,
      reason,
      ...(error instanceof BrevoRefusal && error.detail ? { detail: error.detail } : {}),
    };
  }
}
