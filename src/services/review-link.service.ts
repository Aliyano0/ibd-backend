import type { Prisma } from "@prisma/client";
import { prisma } from "@config/database.js";
import { siteUrl } from "@services/email/theme.js";
import {
  DAY_MS,
  INVITE_NAME_SELECT,
  MAX_ATTEMPTS,
  STOP_AFTER_DAYS,
  hashInviteToken,
  inviteCustomerName,
  newInviteToken,
} from "@services/review-invite.service.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import type { CreateQuickLinkData, ReviewLinkQueryData } from "@validators/review.validator.js";
import { BadRequestError, ForbiddenError, NotFoundError } from "@utils/errors.js";
import { generatePaginationMeta } from "@utils/pagination.js";

/**
 * Review links made by staff (spec 072), for customers without an email address: an order link for a delivered order, and
 * a quick link for a sale that was never entered. Reading a link and sending a review with it is in
 * `review-invite.service.ts`, the same for every link.
 *
 * Only the token's hash is stored, so a finished link exists once, in the answer that made it. Never log it: the logger
 * hides values by key name, and `url` is not one of its keys.
 */

const STAFF_LINK_DAYS = 30;
const KEEP_ENDED_DAYS = 90;

export type ReviewLinkState =
  "NONE" | "EMAIL_WAITING" | "ACTIVE" | "DONE" | "EXPIRED" | "CANCELLED";

const LINK_INCLUDE = {
  order: {
    select: {
      id: true,
      displayNumber: true,
      userId: true,
      status: true,
      paymentStatus: true,
      ...INVITE_NAME_SELECT,
      items: {
        select: { product: { select: { id: true, name: true, isActive: true } } },
      },
    },
  },
  items: { select: { product: { select: { id: true, name: true, isActive: true } } } },
  createdBy: { select: { fullName: true } },
  reviews: { select: { productId: true } },
} satisfies Prisma.ReviewInviteInclude;

type LinkRow = Prisma.ReviewInviteGetPayload<{ include: typeof LINK_INCLUDE }>;

interface LinkProduct {
  id: string;
  name: string;
  isActive: boolean;
}

/** One entry for each product, however many sizes of it were bought. */
const distinctProducts = (lines: { product: LinkProduct }[]): LinkProduct[] => [
  ...new Map(lines.map(({ product }) => [product.id, product])).values(),
];

const newLink = (now: Date) => {
  const token = newInviteToken();
  const expiresAt = new Date(now.getTime() + STAFF_LINK_DAYS * DAY_MS);
  return {
    url: siteUrl(`/review/${encodeURIComponent(token)}`),
    expiresAt,
    columns: {
      channel: "STAFF" as const,
      tokenHash: hashInviteToken(token),
      // Set at once: the email job only takes rows that were never sent, so the customer is not asked twice
      sentAt: now,
      expiresAt,
    },
  };
};

/** Staff ask for a link to a delivered order. It replaces any link or planned email the order had (§4.3). */
export const createOrderReviewLink = async (
  orderId: string,
  staffId: string,
  now: Date = new Date(),
) =>
  prisma.$transaction(async (tx) => {
    // Two staff members at once take turns, so the link that is stored is the last one handed out
    await tx.$queryRaw`SELECT "id" FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`;
    const order = await tx.order.findUnique({
      where: { id: orderId },
      select: { ...LINK_INCLUDE.order.select, reviewInvite: { select: { id: true } } },
    });
    if (!order) throw new NotFoundError("Order not found");
    if (order.paymentStatus === "REFUNDED") {
      throw new BadRequestError("This order was refunded, so it cannot be reviewed");
    }
    if (order.status !== "DELIVERED") {
      throw new BadRequestError("A review link can be made once the order is delivered");
    }

    const reviewed = new Set(
      (
        await tx.review.findMany({
          where: {
            OR: [
              ...(order.reviewInvite ? [{ inviteId: order.reviewInvite.id }] : []),
              ...(order.userId ? [{ userId: order.userId }] : []),
            ],
          },
          select: { productId: true },
        })
      ).map((review) => review.productId),
    );
    const onSale = distinctProducts(order.items).filter((product) => product.isActive);
    if (onSale.length === 0) {
      throw new BadRequestError("None of the products in this order are on sale any more");
    }
    const open = onSale.filter((product) => !reviewed.has(product.id));
    if (open.length === 0) {
      throw new BadRequestError("Every item in this order has been reviewed");
    }

    const link = newLink(now);
    const columns = { ...link.columns, createdById: staffId };
    await tx.reviewInvite.upsert({
      where: { orderId },
      create: { orderId, scheduledFor: now, ...columns },
      update: { ...columns, cancelledAt: null },
    });

    return {
      url: link.url,
      expiresAt: link.expiresAt,
      customerName: inviteCustomerName({ customerName: null, order }),
      products: open.map((product) => product.name),
    };
  });

/** An admin asks for a link to a sale that was never entered. Touches no stock, order or report (§4.4). */
export const createQuickReviewLink = async (
  data: CreateQuickLinkData,
  adminId: string,
  now: Date = new Date(),
) => {
  const products = await prisma.product.findMany({
    where: { id: { in: data.productIds } },
    select: { id: true, name: true, isActive: true },
  });
  if (products.length !== data.productIds.length) {
    throw new NotFoundError("One of the products no longer exists");
  }
  const hidden = products.find((product) => !product.isActive);
  if (hidden)
    throw new BadRequestError(`"${hidden.name}" is not on sale, so it cannot be reviewed`);

  const link = newLink(now);
  await prisma.reviewInvite.create({
    data: {
      ...link.columns,
      scheduledFor: now,
      customerName: data.customerName,
      createdById: adminId,
      items: { create: data.productIds.map((productId) => ({ productId })) },
    },
  });
  return {
    url: link.url,
    expiresAt: link.expiresAt,
    customerName: data.customerName,
    products: products.map((product) => product.name),
  };
};

/** How far a link is. `accountReviewed` holds what the customer reviewed signed in. */
const describeLink = (
  link: LinkRow,
  accountReviewed: ReadonlySet<string>,
  now: Date,
  emailsOn: boolean,
) => {
  const products = distinctProducts(link.order?.items ?? link.items).filter((p) => p.isActive);
  const done = new Set([...link.reviews.map((review) => review.productId), ...accountReviewed]);
  const reviewed = products.filter((product) => done.has(product.id)).length;

  const state = (): ReviewLinkState => {
    if (products.length > 0 && reviewed === products.length) return "DONE";
    if (link.cancelledAt || link.order?.paymentStatus === "REFUNDED") return "CANCELLED";
    if (!link.sentAt || !link.expiresAt) {
      const willBeSent =
        emailsOn &&
        link.attempts < MAX_ATTEMPTS &&
        link.scheduledFor.getTime() >= now.getTime() - STOP_AFTER_DAYS * DAY_MS;
      return willBeSent ? "EMAIL_WAITING" : "NONE";
    }
    return link.expiresAt <= now ? "EXPIRED" : "ACTIVE";
  };

  return {
    id: link.id,
    state: state(),
    channel: link.channel,
    /** When the link was made or sent; the row may be older */
    createdAt: link.sentAt,
    expiresAt: link.expiresAt,
    createdBy: link.createdBy?.fullName ?? null,
    reviewed,
    total: products.length,
  };
};

/** The order panel's block. Never returns the link itself: only its hash exists (§5). */
export const getOrderReviewLink = async (orderId: string, now: Date = new Date()) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      ...LINK_INCLUDE.order.select,
      reviewInvite: { include: LINK_INCLUDE },
    },
  });
  if (!order) throw new NotFoundError("Order not found");

  const accountReviews = order.userId
    ? await prisma.review.findMany({
        where: { userId: order.userId },
        select: { productId: true },
      })
    : [];
  const accountReviewed = new Set(accountReviews.map((review) => review.productId));

  if (order.reviewInvite) {
    const emailsOn = await isFeatureEnabled("reviewInvites");
    return describeLink(order.reviewInvite, accountReviewed, now, emailsOn);
  }
  const products = distinctProducts(order.items).filter((product) => product.isActive);
  const reviewed = products.filter((product) => accountReviewed.has(product.id)).length;
  const state: ReviewLinkState =
    products.length > 0 && reviewed === products.length ? "DONE" : "NONE";
  return {
    id: null,
    state,
    channel: null,
    createdAt: null,
    expiresAt: null,
    createdBy: null,
    reviewed,
    total: products.length,
  };
};

/** Every link made by staff, newest first (admin only at the route). */
export const listReviewLinks = async (query: ReviewLinkQueryData, now: Date = new Date()) => {
  const { page, limit } = query;
  const where = { channel: "STAFF" as const };
  const [rows, total] = await Promise.all([
    prisma.reviewInvite.findMany({
      where,
      include: LINK_INCLUDE,
      orderBy: [{ sentAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.reviewInvite.count({ where }),
  ]);

  const userIds = [...new Set(rows.flatMap((row) => row.order?.userId ?? []))];
  const accountReviews = userIds.length
    ? await prisma.review.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, productId: true },
      })
    : [];

  return {
    links: rows.map((row) => {
      const userId = row.order?.userId;
      const accountReviewed = new Set(
        accountReviews
          .filter((review) => userId && review.userId === userId)
          .map((review) => review.productId),
      );
      return {
        ...describeLink(row, accountReviewed, now, false),
        customerName: inviteCustomerName(row),
        products: distinctProducts(row.order?.items ?? row.items).map((product) => product.name),
        order: row.order ? { id: row.order.id, displayNumber: row.order.displayNumber } : null,
      };
    }),
    pagination: generatePaginationMeta(page, limit, total),
  };
};

/** The link stops at once; reviews already sent stay. Cancelling twice is fine. */
export const cancelReviewLink = async (
  id: string,
  { isAdmin }: { isAdmin: boolean },
  now: Date = new Date(),
): Promise<void> => {
  const link = await prisma.reviewInvite.findUnique({ where: { id }, select: { orderId: true } });
  if (!link) throw new NotFoundError("Review link not found");
  if (!link.orderId && !isAdmin) throw new ForbiddenError("Only an admin can cancel a quick link");
  await prisma.reviewInvite.updateMany({
    where: { id, cancelledAt: null },
    data: { cancelledAt: now },
  });
};

/** Quick links hold a customer's name: those nobody used go 90 days after they ended (§6). */
export const deleteOldQuickLinks = async (now: Date = new Date()): Promise<number> => {
  const before = new Date(now.getTime() - KEEP_ENDED_DAYS * DAY_MS);
  const { count } = await prisma.reviewInvite.deleteMany({
    where: {
      orderId: null,
      reviews: { none: {} },
      OR: [{ cancelledAt: { lt: before } }, { expiresAt: { lt: before } }],
    },
  });
  return count;
};
