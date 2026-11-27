import { prisma } from "@config/database.js";
import logger from "@utils/logger.js";
import { describeError } from "@utils/describe-error.js";
import { sendAbandonedCartEmail } from "@services/email.service.js";
import { markAbandonedEmailSent } from "@services/draft-order.service.js";

/**
 * Abandoned cart recovery job (Spec 023)
 *
 * Finds draft orders left behind 6+ hours ago that haven't been emailed yet,
 * sends a recovery email with a resume link, and marks them sent.
 *
 * Anti-spam: one abandoned email per recipient email per 24 hours, enforced
 * both per-draft (lastAbandonedEmailAt) and across drafts (in-job check).
 */

const DELAY_HOURS = parseInt(process.env.ABANDONED_CART_EMAIL_DELAY_HOURS || "6", 10);
const ANTI_SPAM_WINDOW_MS = 24 * 60 * 60 * 1000;

interface DraftItemSnapshot {
  productId: string;
  variantId?: string;
  quantity: number;
}

export const abandonedCartEmailJob = async (): Promise<void> => {
  const startedAt = Date.now();

  try {
    const cutoff = new Date(Date.now() - DELAY_HOURS * 60 * 60 * 1000);
    const now = new Date();

    const drafts = await prisma.draftOrder.findMany({
      where: {
        abandonedCartEmailSent: false,
        // "6h after they last touched it", not 6h after the draft was first
        // created: every save resets the email flag, so measuring from
        // `createdAt` could email a customer who resumed an old cart and then
        // left again — on a stale clock (spec 040 §5).
        updatedAt: { lte: cutoff },
        expiresAt: { gt: now }, // not expired — expired drafts are cleaned up instead
        OR: [
          { lastAbandonedEmailAt: null },
          { lastAbandonedEmailAt: { lt: new Date(now.getTime() - ANTI_SPAM_WINDOW_MS) } },
        ],
      },
      take: 100, // bounded batch per tick
    });

    if (drafts.length === 0) {
      logger.info("[AbandonedCartJob] No drafts to email", { durationMs: Date.now() - startedAt });
      return;
    }

    let sent = 0;
    let skipped = 0;

    for (const draft of drafts) {
      // Resolve recipient: registered user email or guest email
      let recipientEmail: string | null = draft.guestEmail;
      let customerName = "Customer";

      if (draft.userId) {
        const user = await prisma.user.findUnique({
          where: { id: draft.userId },
          select: { email: true, fullName: true },
        });
        if (user) {
          recipientEmail = user.email;
          customerName = user.fullName;
        }
      }

      if (!recipientEmail) {
        skipped++;
        await markAbandonedEmailSent(draft.id); // flag so we don't retry forever
        continue;
      }

      // Cross-draft anti-spam: skip if this recipient got any abandoned email in the window
      const recentEmailToRecipient = await prisma.draftOrder.findFirst({
        where: {
          lastAbandonedEmailAt: { gte: new Date(now.getTime() - ANTI_SPAM_WINDOW_MS) },
          OR: [{ guestEmail: recipientEmail }, { user: { email: recipientEmail } }],
          id: { not: draft.id },
        },
        select: { id: true },
      });
      if (recentEmailToRecipient) {
        skipped++;
        continue; // do NOT mark sent — eligible again after the window passes
      }

      // Build the cart summary from the draft snapshot + current product names
      const items: Array<{ name: string; quantity: number; price: number }> = [];
      const snapshotItems = (draft.items as unknown as DraftItemSnapshot[]) ?? [];
      for (const item of snapshotItems) {
        const product = await prisma.product.findUnique({
          where: { id: item.productId },
          select: { name: true, price: true },
        });
        if (product) {
          items.push({
            name: product.name,
            quantity: item.quantity,
            price: Number(product.price),
          });
        }
      }

      if (items.length === 0) {
        skipped++;
        await markAbandonedEmailSent(draft.id);
        continue;
      }

      try {
        // The resume token is reconstructable only if we kept it — but we store only
        // hashes. Instead we re-issue a fresh token for the still-valid draft.
        const { generateResumeToken, hashToken } =
          await import("@services/receipt-token.service.js");
        const freshToken = generateResumeToken();
        await prisma.draftOrder.update({
          where: { id: draft.id },
          data: { resumeTokenHash: hashToken(freshToken) },
        });

        await sendAbandonedCartEmail(recipientEmail, {
          customerName,
          resumeToken: freshToken,
          items,
          total: Number(draft.total),
        });
        await markAbandonedEmailSent(draft.id);
        sent++;
      } catch (emailError) {
        logger.error("[AbandonedCartJob] Failed to email draft", {
          draftId: draft.id,
          error: describeError(emailError),
        });
      }
    }

    logger.info("[AbandonedCartJob] Complete", {
      considered: drafts.length,
      sent,
      skipped,
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    logger.error("[AbandonedCartJob] Job failed", { error: describeError(error) });
  }
};
