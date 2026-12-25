import { prisma } from "@config/database.js";
import { cloudinary } from "@config/cloudinary.js";
import { Prisma } from "@prisma/client";
import logger from "@utils/logger.js";
import { describeError } from "@utils/describe-error.js";
import { deleteExpiredIdempotencyKeys } from "@services/idempotency.service.js";
import { deleteOldQuickLinks } from "@services/review-link.service.js";

/**
 * Cleanup job (Spec 023) — nightly (spec 073)
 *
 * 1. Deletes expired draft orders (past their 72h window).
 * 2. Destroys orphaned tmp receipts: pre-uploads never attached to an order
 *    (customer abandoned checkout after uploading). A receipt is "claimed" if
 *    any Payment row references its public ID — claimed assets are never
 *    touched, even if the order-side rename failed.
 * 3. Applies XPay ledger retention (spec 041 §8.3).
 * 4. Deletes checkout idempotency claims older than 24 hours (spec 053 §5).
 * 5. Deletes unused quick review links 90 days after they ended (spec 072 §6).
 */

export const cleanupJob = async (): Promise<void> => {
  const startedAt = Date.now();

  // ── 1. Expired drafts ────────────────────────────────────────────────
  try {
    const deleted = await prisma.draftOrder.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    logger.info("[CleanupJob] Expired drafts deleted", { count: deleted.count });
  } catch (error) {
    logger.error("[CleanupJob] Draft cleanup failed", { error: describeError(error) });
  }

  // ── 2. Orphan tmp receipts ───────────────────────────────────────────
  try {
    const folder = process.env.CLOUDINARY_RECEIPTS_FOLDER || "payment-receipts";
    const tmpPrefix = `${folder}/tmp/`;
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000); // 24h retention

    // Claimed public IDs — anything referenced by a Payment row
    const payments = await prisma.payment.findMany({
      where: { receiptPublicId: { not: null } },
      select: { receiptPublicId: true },
    });
    const claimed = new Set(payments.map((p) => p.receiptPublicId as string));

    // Search Cloudinary for tmp assets older than the retention window.
    // NOTE: `public_id` is always returned by the search API and is NOT a valid
    // `with_field` option — passing it made the API reject every run with
    // HTTP 400 ("Invalid with_field options 'public_id'"), so this cleanup never
    // deleted anything. Valid fields: context, tags, image_metadata,
    // image_analysis, metadata, quality_analysis, accessibility_analysis.
    const search = (await cloudinary.search
      .expression(`folder:${tmpPrefix} AND created_at<${cutoff.toISOString()}`)
      .max_results(500)
      .execute()) as { resources?: { public_id: string }[] };

    let destroyed = 0;
    let kept = 0;

    for (const asset of search.resources ?? []) {
      if (claimed.has(asset.public_id)) {
        kept++; // attached to an order — cleanup must not touch it
        continue;
      }
      try {
        await cloudinary.uploader.destroy(asset.public_id, { type: "authenticated" });
        destroyed++;
      } catch (destroyError) {
        logger.error("[CleanupJob] Failed to destroy tmp receipt", {
          publicId: asset.public_id,
          error: describeError(destroyError),
        });
      }
    }

    logger.info("[CleanupJob] Tmp receipts cleaned", {
      destroyed,
      keptClaimed: kept,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    logger.error("[CleanupJob] Tmp receipt cleanup failed", { error: describeError(error) });
  }

  // ── 3. XPay ledger retention (Spec 041 §8.3) ─────────────────────────
  // Raw provider payloads carry customer name/email/phone, so their retention is
  // bounded and documented: 90 days, enough for audit and dispute windows.
  try {
    const retentionDays = 90;
    const retentionCutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    // Clear the payload but keep the attempt row: it is the audit trail for what
    // was sent and whether it succeeded.
    const clearedPayloads = await prisma.xPayPaymentAttempt.updateMany({
      where: { lastWebhookAt: { lt: retentionCutoff }, lastWebhookPayload: { not: Prisma.DbNull } },
      data: { lastWebhookPayload: Prisma.DbNull },
    });

    // Only *processed* events are deleted. An unapplied row (processedAt = null) is
    // our dead-letter record — deleting it would erase the evidence that a paid
    // order was never fulfilled, so those are kept until a human resolves them.
    const deletedEvents = await prisma.processedWebhookEvent.deleteMany({
      where: { receivedAt: { lt: retentionCutoff }, processedAt: { not: null } },
    });

    const retainedUnprocessed = await prisma.processedWebhookEvent.count({
      where: { receivedAt: { lt: retentionCutoff }, processedAt: null },
    });

    logger.info("[CleanupJob] XPay ledger retention applied", {
      retentionDays,
      payloadsCleared: clearedPayloads.count,
      eventsDeleted: deletedEvents.count,
      retainedUnprocessed,
    });
  } catch (error) {
    logger.error("[CleanupJob] XPay ledger retention failed", { error: describeError(error) });
  }

  // ── 4. Idempotency claims (Spec 053 §5) ──────────────────────────────
  // One day is far longer than any checkout retry, so anything older can go.
  try {
    const deletedClaims = await deleteExpiredIdempotencyKeys();
    logger.info("[CleanupJob] Expired idempotency claims deleted", { count: deletedClaims });
  } catch (error) {
    logger.error("[CleanupJob] Idempotency claim cleanup failed", { error: describeError(error) });
  }

  // ── 5. Quick review links (Spec 072 §6) ──────────────────────────────
  // They hold a customer's name. Here and not in the review email job, which does nothing while its switch is off.
  try {
    logger.info("[CleanupJob] Old quick review links deleted", {
      count: await deleteOldQuickLinks(),
    });
  } catch (error) {
    logger.error("[CleanupJob] Quick review link cleanup failed", { error: describeError(error) });
  }
};
