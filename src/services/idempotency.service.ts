import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@config/database.js";
import { createOrder, loadCreatedOrder } from "@services/order.service.js";
import { ApiError, ValidationError } from "@utils/errors.js";
import { ERROR_CODES, HTTP_STATUS } from "@utils/constants.js";
import type { CreateOrderData } from "@validators/order.validator.js";
import logger from "@utils/logger.js";

/**
 * Spec 053 §5 — one order per checkout attempt.
 *
 * The `Idempotency-Key` header is required on order-creation endpoints: a retry
 * must never create a second order. `createOrderWithIdempotency` enforces that
 * by default for both the web and the admin path. A caller can temporarily opt
 * out (`requireKey: false`) during the rollout cutover — see
 * `config/idempotency.ts`. A key that is present must be a UUID.
 *
 *  · A new key is claimed before any order work starts.
 *  · The claim's `orderId` is written inside the order transaction, so a claim
 *    without one can never point at a saved order.
 *  · A repeat of the same key and body returns the saved order (no email, no
 *    stock) — the storefront retries after a timeout without risking a second
 *    order.
 *  · A claim older than two minutes may be retaken: the process that held it is
 *    assumed dead (a crash or a lost connection).
 */

/** A claim with no order after this long is assumed abandoned and can be retaken. */
const STALE_CLAIM_MS = 2 * 60 * 1000;

/** Claims are kept one day; enough for any retry, short enough to stay small. */
const RETENTION_MS = 24 * 60 * 60 * 1000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** One order per user, or per guest email, across the whole checkout. */
export const idempotencyScope = (userId?: string, guestEmail?: string): string => {
  if (userId) return `user:${userId}`;
  const email = (guestEmail ?? "").trim().toLowerCase();
  // The spec asks for a hash of the guest email: the table is transient, but it
  // should not become a second, unmanaged list of customer addresses.
  return `email:${crypto.createHash("sha256").update(email).digest("hex")}`;
};

/** Reject junk keys before they can fill the table with rows that never replay. */
export const assertIdempotencyKey = (key: string): string => {
  const trimmed = key.trim();
  if (!UUID_PATTERN.test(trimmed)) {
    throw new ValidationError("Idempotency-Key must be a UUID");
  }
  return trimmed.toLowerCase();
};

/** JSON with sorted keys, so the same order hashes the same whatever the key order. */
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
};

const requestHashFor = (data: CreateOrderData): string =>
  crypto.createHash("sha256").update(stableStringify(data)).digest("hex");

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const mismatchError = (): ApiError =>
  new ApiError(
    HTTP_STATUS.UNPROCESSABLE_ENTITY,
    ERROR_CODES.IDEMPOTENCY_MISMATCH,
    "This checkout attempt was already used with different order details. Please review your order and try again.",
  );

const missingKeyError = (): ApiError =>
  new ApiError(
    HTTP_STATUS.BAD_REQUEST,
    ERROR_CODES.IDEMPOTENCY_KEY_REQUIRED,
    "An Idempotency-Key is required for this checkout. Please refresh the page and try again.",
  );

const inProgressError = (): ApiError =>
  new ApiError(
    HTTP_STATUS.CONFLICT,
    ERROR_CODES.ORDER_IN_PROGRESS,
    "This order is still being processed. Please wait a moment and try again.",
  );

export type IdempotentOrderResult = {
  order: Awaited<ReturnType<typeof loadCreatedOrder>>;
  replayed: boolean;
};

/**
 * Create an order, optionally guarded by an idempotency key. Without a key this
 * is exactly `createOrder` — the old storefront is unaffected.
 */
export const createOrderWithIdempotency = async (
  data: CreateOrderData,
  userId?: string,
  idempotencyKey?: string,
  options: { requireKey?: boolean } = {},
): Promise<IdempotentOrderResult> => {
  if (!idempotencyKey) {
    if (options.requireKey ?? true) throw missingKeyError();
    // Rollback path only: the pre-spec behaviour, with no replay guard.
    return { order: await createOrder(data, userId), replayed: false };
  }

  const key = assertIdempotencyKey(idempotencyKey);
  const scope = idempotencyScope(userId, data.guestEmail);
  const requestHash = requestHashFor(data);

  // One retry only: the claim may be released between the failed insert and the
  // read (a concurrent attempt that failed and cleaned up after itself).
  for (let attempt = 0; attempt < 2; attempt++) {
    let outcome: ClaimOutcome;
    try {
      outcome = await claimOrReplay(scope, key, requestHash);
    } catch (error) {
      if (error instanceof RetryClaim && attempt === 0) continue;
      throw error;
    }

    if (outcome.replayed) return outcome.result;

    const claimId = outcome.id;
    try {
      const order = await createOrder(data, userId, { idempotencyClaimId: claimId });
      return { order, replayed: false };
    } catch (error) {
      // The attempt failed, so the key must be usable again. Only an unlinked
      // claim is deleted: if the transaction did commit an order, the retry has
      // to replay it instead of creating a second one.
      await prisma.idempotencyKey
        .deleteMany({ where: { id: claimId, orderId: null } })
        .catch((deleteError: unknown) => {
          logger.error("[Idempotency] Failed to release a failed claim", {
            claimId,
            error: deleteError instanceof Error ? deleteError.message : String(deleteError),
          });
        });
      throw error;
    }
  }

  throw inProgressError();
};

type ClaimOutcome =
  { id: string; replayed?: undefined } | { replayed: true; result: IdempotentOrderResult };

/** Take a new claim, or explain why this one cannot run. */
const claimOrReplay = async (
  scope: string,
  key: string,
  requestHash: string,
): Promise<ClaimOutcome> => {
  try {
    const claim = await prisma.idempotencyKey.create({
      data: { scope, key, requestHash },
      select: { id: true },
    });
    return { id: claim.id };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }

  const existing = await prisma.idempotencyKey.findUnique({
    where: { scope_key: { scope, key } },
  });

  // Released by a failed attempt after all: start cleanly on the next loop turn.
  if (!existing) throw new RetryClaim();

  // A finished attempt only replays for the same body. While one is still
  // running, the body is not compared: the caller gets 409 either way, so a
  // stranger cannot probe the contents of an in-flight order.
  if (existing.orderId) {
    if (existing.requestHash !== requestHash) throw mismatchError();
    return {
      replayed: true,
      result: { order: await loadCreatedOrder(existing.orderId), replayed: true },
    };
  }

  const staleCutoff = new Date(Date.now() - STALE_CLAIM_MS);
  if (existing.createdAt < staleCutoff) {
    const retaken = await prisma.idempotencyKey.updateMany({
      where: { id: existing.id, orderId: null, createdAt: { lt: staleCutoff } },
      data: { createdAt: new Date(), requestHash },
    });
    if (retaken.count === 1) {
      logger.warn("[Idempotency] Retook a stale claim", { scope, key });
      return { id: existing.id };
    }
  }

  throw inProgressError();
};

/** Internal signal: the claim vanished, so the caller may try once more. */
class RetryClaim extends Error {}

/** The daily cleanup job (spec 053 §5): drop claims older than 24 hours. */
export const deleteExpiredIdempotencyKeys = async (): Promise<number> => {
  const cutoff = new Date(Date.now() - RETENTION_MS);
  const deleted = await prisma.idempotencyKey.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });
  return deleted.count;
};
