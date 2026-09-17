import { prisma } from '@config/database.js';
import { cloudinary } from '@config/cloudinary.js';
import logger from '@utils/logger.js';

/**
 * Cleanup job (Spec 023) — daily at 2 AM
 *
 * 1. Deletes expired draft orders (past their 72h window).
 * 2. Destroys orphaned tmp receipts: pre-uploads never attached to an order
 *    (customer abandoned checkout after uploading). A receipt is "claimed" if
 *    any Payment row references its public ID — claimed assets are never
 *    touched, even if the order-side rename failed.
 */

export const cleanupJob = async (): Promise<void> => {
  const startedAt = Date.now();

  // ── 1. Expired drafts ────────────────────────────────────────────────
  try {
    const deleted = await prisma.draftOrder.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    logger.info('[CleanupJob] Expired drafts deleted', { count: deleted.count });
  } catch (error) {
    logger.error('[CleanupJob] Draft cleanup failed', { error });
  }

  // ── 2. Orphan tmp receipts ───────────────────────────────────────────
  try {
    const folder = process.env.CLOUDINARY_RECEIPTS_FOLDER || 'payment-receipts';
    const tmpPrefix = `${folder}/tmp/`;
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000); // 24h retention

    // Claimed public IDs — anything referenced by a Payment row
    const payments = await prisma.payment.findMany({
      where: { receiptPublicId: { not: null } },
      select: { receiptPublicId: true },
    });
    const claimed = new Set(payments.map((p) => p.receiptPublicId as string));

    // Search Cloudinary for tmp assets older than the retention window
    const search = await cloudinary.search
      .expression(`folder:${tmpPrefix} AND created_at<${cutoff.toISOString()}`)
      .with_field('public_id')
      .max_results(500)
      .execute();

    let destroyed = 0;
    let kept = 0;

    for (const asset of search.resources ?? []) {
      if (claimed.has(asset.public_id)) {
        kept++; // attached to an order — cleanup must not touch it
        continue;
      }
      try {
        await cloudinary.uploader.destroy(asset.public_id, { type: 'authenticated' });
        destroyed++;
      } catch (destroyError) {
        logger.error('[CleanupJob] Failed to destroy tmp receipt', {
          publicId: asset.public_id,
          error: destroyError,
        });
      }
    }

    logger.info('[CleanupJob] Tmp receipts cleaned', {
      destroyed,
      keptClaimed: kept,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    logger.error('[CleanupJob] Tmp receipt cleanup failed', { error });
  }
};
