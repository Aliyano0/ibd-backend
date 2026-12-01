import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@config/database.js";
import { isFeatureEnabled, getReviewInviteWaitDays } from "@services/store-settings.service.js";
import { startOfKarachiDay } from "@services/dashboard-overview.service.js";
import { sendReviewInviteEmail } from "@services/email.service.js";
import { createReview } from "@services/review.service.js";
import type {
  ReviewInviteLookupData,
  ReviewInviteSubmitData,
} from "@validators/review.validator.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import logger from "@utils/logger.js";

/**
 * Spec 056 §4–§5 — one emailed review link per delivered order.
 * The switch is off by default: nothing is scheduled or sent while off, and orders delivered before
 * it is switched on never get an invite. The token itself is never stored — only its SHA-256 hash.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 3;
const STOP_AFTER_DAYS = 14;
const BAT_SIZE = 50;

export const hashInviteToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

/** Called from the first admin move to DELIVERED (spec 056 §5). */
export const scheduleReviewInvite = async (orderId: string, deliveredAt: Date): Promise<void> => {
  if (!(await isFeatureEnabled("reviewInvites"))) return;

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      user: { select: { email: true } },
      guestEmail: true,
    },
  });
  const email = order?.user?.email ?? order?.guestEmail ?? null;
  if (!email) return; // sharing a link by hand is out of scope

  const waitDays = await getReviewInviteWaitDays();
  await prisma.reviewInvite.createMany({
    data: [
      {
        orderId,
        email,
        scheduledFor: new Date(deliveredAt.getTime() + waitDays * DAY_MS),
      },
    ],
    skipDuplicates: true, // a repeated status save must not schedule a second invite
  });
};

const dailyCap = (): number => {
  const parsed = Number.parseInt(process.env.REVIEW_INVITE_DAILY_CAP ?? "20", 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 20;
};

/**
 * Daily job (10:00 Asia/Karachi). Bounded batch, atomic claim, catch-up of missed days,
 * at most three attempts, and no attempts after 14 days. A failed send leaves the row unsent
 * so a later day can retry it; a successful row is never sent twice.
 */
export const sendDueReviewInvites = async (now: Date = new Date()): Promise<void> => {
  if (!(await isFeatureEnabled("reviewInvites"))) return;

  let remaining = dailyCap();
  const alreadySent = await prisma.emailLog.count({
    where: { emailType: "REVIEW_INVITE", sentAt: { gte: startOfKarachiDay(now) } },
  });
  remaining = Math.max(0, remaining - alreadySent);
  if (remaining === 0) return;

  const invites = await prisma.reviewInvite.findMany({
    where: {
      sentAt: null,
      cancelledAt: null,
      scheduledFor: { lte: now, gte: new Date(now.getTime() - STOP_AFTER_DAYS * DAY_MS) },
      attempts: { lt: MAX_ATTEMPTS },
    },
    include: {
      order: {
        select: {
          status: true,
          paymentStatus: true,
          user: { select: { fullName: true } },
          items: { select: { productName: true } },
        },
      },
    },
    orderBy: { scheduledFor: "asc" },
    take: Math.min(BAT_SIZE, remaining),
  });

  let sent = 0;
  for (const invite of invites) {
    if (remaining <= 0) break;

    // A status change after scheduling cancels the invite (spec 056 §5).
    if (invite.order.status !== "DELIVERED" || invite.order.paymentStatus === "REFUNDED") {
      await prisma.reviewInvite.update({
        where: { id: invite.id },
        data: { cancelledAt: now },
      });
      continue;
    }

    const token = randomBytes(32).toString("base64url");
    const claimed = await prisma.reviewInvite.updateMany({
      where: { id: invite.id, sentAt: null, cancelledAt: null },
      data: {
        sentAt: now,
        attempts: { increment: 1 },
        tokenHash: hashInviteToken(token),
        expiresAt: new Date(now.getTime() + 7 * DAY_MS),
      },
    });
    if (claimed.count === 0) continue; // another instance claimed this row first

    const firstName =
      invite.order.user?.fullName?.trim().split(/\s+/)[0] ||
      invite.email.split("@")[0] ||
      "Customer";
    const products = [...new Set(invite.order.items.map((item) => item.productName))];

    try {
      await sendReviewInviteEmail({
        to: invite.email,
        firstName,
        products,
        token,
        expiresAt: new Date(now.getTime() + 7 * DAY_MS),
      });
      sent += 1;
      remaining -= 1;
    } catch (error) {
      // Retry on a later day; the hash is worthless without the email that carried the token.
      await prisma.reviewInvite.update({
        where: { id: invite.id },
        data: { sentAt: null, tokenHash: null, expiresAt: null },
      });
      logger.error(`[ReviewInvite] Failed to send invite ${invite.id}:`, error);
    }
  }

  logger.info("[ReviewInvite] Daily send finished", {
    due: invites.length,
    sent,
    remainingCap: remaining,
  });
};

// ── Public guest API (spec 056 §6) ──────────────────────────────────────────────────────────

/** Wrong, expired and cancelled tokens all get this one answer (no enumeration). */
const INVALID_LINK = "This review link is no longer valid";

const loadValidInvite = async (token: string, now: Date = new Date()) => {
  const invite = await prisma.reviewInvite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    include: {
      order: {
        select: {
          id: true,
          userId: true,
          status: true,
          user: { select: { fullName: true } },
          items: { select: { productId: true, productName: true, variantName: true } },
        },
      },
    },
  });

  if (
    !invite ||
    !invite.sentAt ||
    !invite.expiresAt ||
    invite.expiresAt <= now ||
    invite.cancelledAt ||
    invite.order.status !== "DELIVERED"
  ) {
    throw new NotFoundError(INVALID_LINK);
  }
  return invite;
};

const suggestedName = (fullName: string | null | undefined, email: string): string => {
  const parts = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]} ${parts[1]![0]!.toUpperCase()}.`;
  return parts[0] || email.split("@")[0] || "Customer";
};

/** A signed-out lookup: first name, expiry and only this order's active products. */
export const lookupReviewInvite = async (data: ReviewInviteLookupData, now: Date = new Date()) => {
  const invite = await loadValidInvite(data.token, now);
  const reviewed = await prisma.review.findMany({
    where: { inviteId: invite.id },
    select: { productId: true },
  });
  const reviewedIds = new Set(reviewed.map((row) => row.productId));

  const productIds = [...new Set(invite.order.items.map((item) => item.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds }, isActive: true },
    select: {
      id: true,
      name: true,
      images: { take: 1, orderBy: { displayOrder: "asc" }, select: { url: true } },
    },
  });

  return {
    firstName: suggestedName(invite.order.user?.fullName, invite.email),
    suggestedDisplayName: suggestedName(invite.order.user?.fullName, invite.email),
    expiresAt: invite.expiresAt,
    products: products.map((product) => ({
      id: product.id,
      name: product.name,
      image: product.images[0]?.url ?? null,
      option: invite.order.items.find((item) => item.productId === product.id)?.variantName ?? null,
      reviewed: reviewedIds.has(product.id),
    })),
  };
};

/** One review per invited product. All new reviews are PENDING and marked verified. */
export const submitInviteReview = async (data: ReviewInviteSubmitData, now: Date = new Date()) => {
  const invite = await loadValidInvite(data.token, now);

  const item = invite.order.items.find((row) => row.productId === data.productId);
  if (!item) throw new BadRequestError("This product is not part of the order");
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
    select: { isActive: true },
  });
  if (!product?.isActive) throw new BadRequestError("This product is no longer available");

  const reviewedIds = await prisma.review.findMany({
    where: { inviteId: invite.id },
    select: { productId: true },
  });
  if (reviewedIds.some((row) => row.productId === data.productId)) {
    throw new BadRequestError("You have already reviewed this product");
  }

  return createReview(
    invite.order.userId ?? null,
    {
      productId: data.productId,
      rating: data.rating,
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.comment !== undefined ? { comment: data.comment } : {}),
    },
    {
      inviteId: invite.id,
      orderId: invite.orderId,
      guestName: data.displayName,
    },
  );
};
