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
import { parseAddress } from "@services/order-shared.js";
import logger from "@utils/logger.js";

/**
 * Spec 056 §4–§5 — one emailed review link per delivered order.
 * The switch is off by default: nothing is scheduled or sent while off, and orders delivered before
 * it is switched on never get an invite. The token itself is never stored — only its SHA-256 hash.
 *
 * Spec 072: staff can also make a link by hand (`review-link.service.ts`). It uses the same table, page and routes.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
export const STOP_AFTER_DAYS = 14;
const BAT_SIZE = 50;

export const hashInviteToken = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

/** 256 random bits: it cannot be guessed, and only its hash is kept. */
export const newInviteToken = (): string => randomBytes(32).toString("base64url");

/** What {@link inviteCustomerName} needs, for every query that reads an invite's order. */
export const INVITE_NAME_SELECT = {
  user: { select: { fullName: true } },
  shippingAddress: true,
} as const;

/**
 * The customer's name: typed for a quick link, else the account's, else the one in the order's address. Never taken
 * from the email address: it ends up on a public page (spec 072 §4.5).
 */
export const inviteCustomerName = (invite: {
  customerName: string | null;
  order: { user: { fullName: string } | null; shippingAddress: unknown } | null;
}): string | null => {
  const clean = (name: unknown): string | null =>
    typeof name === "string" ? name.replace(/[<>]/g, "").replace(/\s+/g, " ").trim() || null : null;
  const known = clean(invite.customerName) ?? clean(invite.order?.user?.fullName);
  if (known || !invite.order) return known;
  try {
    const address = parseAddress(invite.order.shippingAddress) as { fullName?: unknown } | null;
    return clean(address?.fullName);
  } catch {
    return null; // an unreadable address must not break the link
  }
};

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
  if (!email) return; // staff can make a link by hand (spec 072)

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
 * Nightly job (spec 073). Bounded batch, atomic claim, catch-up of missed days,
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
      channel: "EMAIL",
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
          ...INVITE_NAME_SELECT,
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
    if (!invite.order || !invite.email) continue; // an emailed invite always has both

    // A status change after scheduling cancels the invite (spec 056 §5).
    if (invite.order.status !== "DELIVERED" || invite.order.paymentStatus === "REFUNDED") {
      await prisma.reviewInvite.update({
        where: { id: invite.id },
        data: { cancelledAt: now },
      });
      continue;
    }

    const token = newInviteToken();
    const tokenHash = hashInviteToken(token);
    const claimed = await prisma.reviewInvite.updateMany({
      where: { id: invite.id, sentAt: null, cancelledAt: null },
      data: {
        sentAt: now,
        attempts: { increment: 1 },
        tokenHash,
        expiresAt: new Date(now.getTime() + 7 * DAY_MS),
      },
    });
    if (claimed.count === 0) continue; // another instance claimed this row first

    const firstName = inviteCustomerName(invite)?.split(" ")[0] ?? "Customer";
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
      // Retry on a later day; the hash is worthless without the email that carried the token. Only while the row still
      // holds it: staff may have put their own link there in the meantime, and that one was handed out (spec 072 §4.3).
      await prisma.reviewInvite.updateMany({
        where: { id: invite.id, tokenHash },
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
          paymentStatus: true,
          ...INVITE_NAME_SELECT,
          items: { select: { productId: true, variantName: true } },
        },
      },
      items: { select: { productId: true } },
    },
  });

  if (
    !invite ||
    !invite.sentAt ||
    !invite.expiresAt ||
    invite.expiresAt <= now ||
    invite.cancelledAt ||
    // A quick link has no order; a refund ends a link that has one (spec 072 §4.5)
    (invite.order &&
      (invite.order.status !== "DELIVERED" || invite.order.paymentStatus === "REFUNDED"))
  ) {
    throw new NotFoundError(INVALID_LINK);
  }
  const lines: { productId: string; variantName?: string | null }[] =
    invite.order?.items ?? invite.items;
  return { ...invite, lines };
};

/** Products this customer has reviewed already: with this link, or signed in to the account the order belongs to. */
const reviewedProductIds = async (invite: {
  id: string;
  order: { userId: string | null } | null;
}): Promise<Set<string>> => {
  const userId = invite.order?.userId;
  const rows = await prisma.review.findMany({
    where: { OR: [{ inviteId: invite.id }, ...(userId ? [{ userId }] : [])] },
    select: { productId: true },
  });
  return new Set(rows.map((row) => row.productId));
};

/** "Sara Khan" → "Sara K."; what the review form starts with, 2–40 characters like the field itself. */
const suggestedDisplayName = (fullName: string | null): string => {
  const [first = "", second] = (fullName ?? "").split(" ");
  const name = second ? `${first} ${second[0]!.toUpperCase()}.` : first;
  return name.length >= 2 && name.length <= 40 ? name : "Customer";
};

/** A signed-out lookup: first name, expiry and only this link's active products. */
export const lookupReviewInvite = async (data: ReviewInviteLookupData, now: Date = new Date()) => {
  const invite = await loadValidInvite(data.token, now);
  const [reviewed, products] = await Promise.all([
    reviewedProductIds(invite),
    prisma.product.findMany({
      where: { id: { in: invite.lines.map((line) => line.productId) }, isActive: true },
      select: {
        id: true,
        name: true,
        images: { take: 1, orderBy: { displayOrder: "asc" }, select: { url: true } },
      },
    }),
  ]);
  const customerName = inviteCustomerName(invite);

  return {
    /** Whether to speak of an order or of a purchase: a quick link has no order */
    kind: invite.order ? ("ORDER" as const) : ("QUICK" as const),
    firstName: customerName?.split(" ")[0] ?? "",
    suggestedDisplayName: suggestedDisplayName(customerName),
    expiresAt: invite.expiresAt,
    products: products.map((product) => ({
      id: product.id,
      name: product.name,
      image: product.images[0]?.url ?? null,
      option: invite.lines.find((line) => line.productId === product.id)?.variantName ?? null,
      reviewed: reviewed.has(product.id),
    })),
  };
};

/** One review per invited product. All new reviews are PENDING and marked verified. */
export const submitInviteReview = async (data: ReviewInviteSubmitData, now: Date = new Date()) => {
  const invite = await loadValidInvite(data.token, now);

  if (!invite.lines.some((line) => line.productId === data.productId)) {
    throw new BadRequestError("This product is not part of this link");
  }
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
    select: { isActive: true },
  });
  if (!product?.isActive) throw new BadRequestError("This product is no longer available");

  if ((await reviewedProductIds(invite)).has(data.productId)) {
    throw new BadRequestError("You have already reviewed this product");
  }

  return createReview(
    invite.order?.userId ?? null,
    {
      productId: data.productId,
      rating: data.rating,
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.comment !== undefined ? { comment: data.comment } : {}),
    },
    {
      inviteId: invite.id,
      orderId: invite.orderId ?? undefined,
      guestName: data.displayName,
    },
  );
};
