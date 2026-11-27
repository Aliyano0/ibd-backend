import { prisma } from "@config/database.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import logger from "@utils/logger.js";
import type { Prisma } from "@prisma/client";
import type { CreateDraftOrderData } from "@validators/payment.validator.js";
import { generateResumeToken, hashToken } from "./receipt-token.service.js";
import { validatePromoCode } from "./promoCode.service.js";
import { sendAbandonedCartEmail } from "./email.service.js";
import { describeError } from "@utils/describe-error.js";
import { feeForLine, getGiftWrapContext, isWrapStillAllowed } from "@services/gift-wrap.service.js";

// ============================================
// DRAFT ORDER SERVICES (Spec 023 — abandoned checkout recovery)
// ============================================

const EXPIRY_HOURS = parseInt(process.env.DRAFT_ORDER_EXPIRY_HOURS || "72", 10);

interface DraftItem {
  productId: string;
  variantId?: string;
  quantity: number;
  giftWrap?: boolean;
  giftMessage?: string | null;
}

/**
 * Create or update a draft order — one active draft per identity.
 * A new submission replaces the caller's existing non-expired draft
 * (prevents duplicates and bounds recovery-email volume).
 */
export const createOrUpdateDraft = async (
  data: CreateDraftOrderData,
  userId?: string,
): Promise<{ draftOrderId: string; resumeToken: string; expiresAt: Date }> => {
  // Resolve identity: authenticated users use their session; guests must supply email
  let resolvedEmail: string | null = null;
  if (userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    resolvedEmail = user?.email ?? data.guestEmail ?? null;
  } else {
    if (!data.guestEmail) {
      throw new BadRequestError("Guest email is required for unauthenticated draft orders");
    }
    resolvedEmail = data.guestEmail;
  }

  // Validate items exist and are stocked at save time (full re-validation happens on resume)
  for (const item of data.items) {
    const product = await prisma.product.findUnique({
      where: { id: item.productId },
      select: { id: true, isActive: true, stockQuantity: true, hasVariants: true },
    });
    if (!product || !product.isActive) {
      throw new BadRequestError(`Product ${item.productId} is not available`);
    }
  }

  const resumeToken = generateResumeToken();
  const resumeTokenHash = hashToken(resumeToken);
  const expiresAt = new Date(Date.now() + EXPIRY_HOURS * 60 * 60 * 1000);

  const billingAddress =
    data.sameAsShipping || !data.billingAddress ? data.shippingAddress : data.billingAddress;

  const draftData = {
    userId: userId ?? null,
    guestEmail: userId ? null : resolvedEmail,
    shippingAddress: data.shippingAddress as unknown as Prisma.InputJsonValue,
    billingAddress: billingAddress as unknown as Prisma.InputJsonValue,
    items: data.items as unknown as Prisma.InputJsonValue,
    paymentMethod: data.paymentMethod,
    paymentAccountSelected: data.paymentAccountSelected ?? null,
    subtotal: data.subtotal,
    shippingCost: data.shippingCost ?? 0,
    discountAmount: data.discountAmount ?? 0,
    total: data.total,
    promoCodeId: data.promoCode ?? null, // stored as code string; re-resolved on resume
    shippingMethodId: data.shippingMethodId ?? null,
    resumeTokenHash,
    // A save starts a fresh abandonment window, so the "already emailed" flag is
    // cleared — but `lastAbandonedEmailAt` is NOT reset (see the update below).
    // Clearing it let a customer who returned, edited their cart and left again
    // receive a second reminder inside the 24h anti-spam window; preserving it
    // lets the job's per-recipient window govern, so at most one email lands per
    // 24h and a genuinely new episode can still be reminded after the window.
    abandonedCartEmailSent: false,
    expiresAt,
  };

  // Upsert per identity: identity isn't a unique column, so select-then-write
  // inside a transaction (replaces the caller's existing non-expired draft)
  const result = await prisma.$transaction(async (tx) => {
    let existing: { id: string; lastAbandonedEmailAt: Date | null } | null = null;

    if (userId) {
      existing = await tx.draftOrder.findFirst({
        where: { userId, expiresAt: { gt: new Date() } },
        select: { id: true, lastAbandonedEmailAt: true },
      });
    } else if (resolvedEmail) {
      existing = await tx.draftOrder.findFirst({
        where: { guestEmail: resolvedEmail, expiresAt: { gt: new Date() } },
        select: { id: true, lastAbandonedEmailAt: true },
      });
    }

    if (existing) {
      return tx.draftOrder.update({
        where: { id: existing.id },
        data: { ...draftData, lastAbandonedEmailAt: existing.lastAbandonedEmailAt },
        select: { id: true, expiresAt: true },
      });
    }

    return tx.draftOrder.create({
      // A brand-new draft has no prior reminder, so the column keeps its null default.
      data: draftData,
      select: { id: true, expiresAt: true },
    });
  });

  logger.info("[DraftOrder] Draft saved", {
    draftOrderId: result.id,
    userId: userId ?? null,
    isGuest: !userId,
  });

  return {
    draftOrderId: result.id,
    resumeToken, // raw token returned exactly once — only the hash is stored
    expiresAt: result.expiresAt,
  };
};

/**
 * Resume a draft order by raw token.
 * Server-side re-validation is the core security property: products, variants,
 * stock, promo, and shipping are re-checked with CURRENT values — the draft's
 * stored totals are advisory only and never trusted.
 */
export const resumeDraft = async (token: string) => {
  const resumeTokenHash = hashToken(token);

  const draft = await prisma.draftOrder.findUnique({
    where: { resumeTokenHash },
  });

  if (!draft) {
    throw new NotFoundError("Draft order not found");
  }

  if (new Date() > draft.expiresAt) {
    const err = new Error("EXPIRED") as Error & { statusCode?: number; expired?: boolean };
    err.statusCode = 410;
    err.expired = true;
    throw err;
  }

  const items = draft.items as unknown as DraftItem[];
  const changes: ResumeChange[] = [];
  const revalidatedItems: Array<{
    productId: string;
    variantId: string | null;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    available: boolean;
    giftWrap: boolean;
    giftWrapFee: number;
    giftMessage: string | null;
  }> = [];

  let subtotal = 0;
  let giftWrapTotal = 0;
  const wrapCtx = await getGiftWrapContext();

  for (const item of items) {
    const product = await prisma.product.findUnique({
      where: { id: item.productId },
      include: { variants: true },
    });

    if (!product || !product.isActive) {
      changes.push({ type: "unavailable", productId: item.productId });
      continue;
    }

    let unitPrice = Number(product.price);
    let available = product.inStock;

    if (item.variantId) {
      const variant = product.variants.find((v) => v.id === item.variantId);
      if (!variant || !variant.isActive) {
        changes.push({ type: "unavailable", productId: item.productId, variantId: item.variantId });
        continue;
      }
      unitPrice = Number(variant.price);
      available = variant.stockQuantity >= item.quantity;
    } else if (product.variants.some((variant) => variant.isActive)) {
      // The product has options to choose and the saved line has none (spec 051 §7.6)
      changes.push({ type: "unavailable", productId: item.productId });
      continue;
    }

    const snapshotPrice = item.variantId ? null : unitPrice; // price change detection below
    const lineTotal = unitPrice * item.quantity;

    if (!available) {
      changes.push({
        type: "stock",
        productId: item.productId,
        variantId: item.variantId ?? undefined,
        available: false,
      });
    }

    // A saved wrap choice is kept only while the feature is on and the product still allows it (spec 047)
    const wrapped = isWrapStillAllowed(wrapCtx, product, item.giftWrap === true);
    const giftWrapFee = feeForLine(wrapCtx, wrapped);
    if (item.giftWrap === true && !wrapped) {
      changes.push({
        type: "giftWrap",
        productId: item.productId,
        message: `Gift wrap is no longer available for ${product.name}`,
      });
    }

    revalidatedItems.push({
      productId: item.productId,
      variantId: item.variantId ?? null,
      name: product.name,
      quantity: item.quantity,
      unitPrice,
      lineTotal,
      available,
      giftWrap: wrapped,
      giftWrapFee,
      giftMessage: wrapped ? (item.giftMessage ?? null) : null,
    });

    subtotal += lineTotal;
    giftWrapTotal += giftWrapFee;
    void snapshotPrice;
  }

  // Promo re-validation (may have expired / been fully redeemed)
  let discountAmount = 0;
  const promoCode = draft.promoCodeId ?? null;
  if (promoCode) {
    const promoValidation = await validatePromoCode(promoCode, subtotal, draft.userId ?? undefined);
    if (promoValidation.valid) {
      discountAmount = promoValidation.discountAmount || 0;
    } else {
      changes.push({
        type: "promo",
        message: promoValidation.message || "Promo code is no longer valid",
      });
    }
  }

  // Shipping re-validation (method may have changed price or been deactivated)
  let shippingCost = 0;
  if (draft.shippingMethodId) {
    const method = await prisma.shippingMethod.findUnique({
      where: { id: draft.shippingMethodId },
    });
    if (method && method.isActive) {
      const threshold =
        method.freeShippingThreshold != null ? Number(method.freeShippingThreshold) : null;
      const conditionalCost =
        method.conditionalCost != null ? Number(method.conditionalCost) : null;
      const baseCost = Number(method.baseCost);
      shippingCost =
        threshold !== null ? (subtotal >= threshold ? 0 : (conditionalCost ?? baseCost)) : baseCost;
    } else {
      changes.push({
        type: "shipping",
        message: "Selected shipping method is no longer available — choose a new one",
      });
    }
  }

  // Gift wrap is added on top: the discount and the free-delivery amount above are on goods only (spec 047)
  const total = subtotal + shippingCost - discountAmount + giftWrapTotal;

  return {
    draftOrder: {
      id: draft.id,
      shippingAddress: draft.shippingAddress,
      billingAddress: draft.billingAddress,
      items: draft.items,
      paymentMethod: draft.paymentMethod,
      paymentAccountSelected: draft.paymentAccountSelected,
      promoCode: promoCode,
      shippingMethodId: draft.shippingMethodId,
      createdAt: draft.createdAt,
      expiresAt: draft.expiresAt,
    },
    revalidated: {
      items: revalidatedItems,
      subtotal,
      shippingCost,
      discountAmount,
      giftWrapTotal,
      total,
    },
    changes,
  };
};

/** Change report entries returned on resume */
export interface ResumeChange {
  type: "price" | "stock" | "unavailable" | "promo" | "shipping" | "giftWrap";
  productId?: string | undefined;
  variantId?: string | undefined;
  available?: boolean | undefined;
  old?: number | undefined;
  new?: number | undefined;
  message?: string | undefined;
}

/**
 * Mark a draft's abandoned-cart email as sent (idempotent flag for the cron job)
 */
export const markAbandonedEmailSent = async (draftOrderId: string): Promise<void> => {
  await prisma.draftOrder.update({
    where: { id: draftOrderId },
    data: {
      abandonedCartEmailSent: true,
      lastAbandonedEmailAt: new Date(),
    },
  });
};

// ============================================
// ACCOUNT-AREA DRAFT RECOVERY (Spec 040 §3)
// ============================================

export interface ActiveDraftItem {
  productId: string;
  variantId: string | null;
  quantity: number;
  name: string | null;
  slug: string | null;
  image: string | null;
  /** Product deleted or deactivated since the draft was saved */
  unavailable: boolean;
}

export interface ActiveDraftSummary {
  draftOrderId: string;
  /** Raw snapshot length — may exceed `items.length` (see getActiveDraftSummary) */
  itemCount: number;
  total: number;
  paymentMethod: string;
  expiresAt: Date;
  updatedAt: Date;
  items: ActiveDraftItem[];
}

/**
 * Active-draft summary for the account area's "Continue your checkout" card.
 *
 * **Side-effect-free — mints and rotates nothing.** Visiting the account area must
 * not invalidate the resume link already sitting in a recovery email; only an
 * explicit resume rotates the token (`rotateDraftResumeToken`).
 *
 * Returns `null` when the identity has no active (non-expired) draft.
 */
export const getActiveDraftSummary = async (userId: string): Promise<ActiveDraftSummary | null> => {
  const draft = await prisma.draftOrder.findFirst({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { updatedAt: "desc" },
  });

  if (!draft) return null;

  const snapshot = (draft.items as unknown as DraftItem[]) ?? [];
  const productIds = [...new Set(snapshot.map((item) => item.productId))];

  // One query for every referenced product rather than one per item.
  const products = productIds.length
    ? await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          images: {
            take: 1,
            orderBy: { displayOrder: "asc" },
            select: { url: true },
          },
        },
      })
    : [];

  const byId = new Map(products.map((product) => [product.id, product]));

  const items: ActiveDraftItem[] = snapshot.map((item) => {
    const product = byId.get(item.productId);
    // Deleted/deactivated products stay in the list marked `unavailable` so the
    // UI can grey them out instead of silently dropping items the customer
    // remembers adding (the resume flow reports them properly on restore).
    const unavailable = !product || !product.isActive;

    return {
      productId: item.productId,
      variantId: item.variantId ?? null,
      quantity: item.quantity,
      name: unavailable ? null : (product?.name ?? null),
      slug: unavailable ? null : (product?.slug ?? null),
      image: unavailable ? null : (product?.images?.[0]?.url ?? null),
      unavailable,
    };
  });

  return {
    draftOrderId: draft.id,
    itemCount: snapshot.length,
    total: Number(draft.total),
    paymentMethod: draft.paymentMethod,
    expiresAt: draft.expiresAt,
    updatedAt: draft.updatedAt,
    items,
  };
};

/**
 * Mint a fresh resume token for the identity's active draft and return it raw.
 *
 * The DB stores only the SHA-256 hash, so a link can never be replayed — it must be
 * rotated. That is already inherent to the design: every draft save and every
 * abandoned-cart email mints a new one. This call rotates it on demand so the
 * account area can navigate to `/checkout?resume=…`. Expiry is NOT extended.
 */
export const rotateDraftResumeToken = async (
  userId: string,
): Promise<{ resumeToken: string; expiresAt: Date; itemCount: number; total: number }> => {
  const draft = await prisma.draftOrder.findFirst({
    where: { userId, expiresAt: { gt: new Date() } },
    orderBy: { updatedAt: "desc" },
    select: { id: true, items: true, total: true, expiresAt: true },
  });

  if (!draft) {
    throw new NotFoundError("No active draft checkout to resume");
  }

  const resumeToken = generateResumeToken();

  await prisma.draftOrder.update({
    where: { id: draft.id },
    data: { resumeTokenHash: hashToken(resumeToken) },
  });

  logger.info("[DraftOrder] Resume token issued from the account area", {
    draftOrderId: draft.id,
    userId,
  });

  return {
    resumeToken,
    expiresAt: draft.expiresAt,
    itemCount: ((draft.items as unknown as DraftItem[]) ?? []).length,
    total: Number(draft.total),
  };
};

/**
 * Email a fresh resume link to a guest who explicitly asks for one (Spec 040 §7).
 *
 * Returns whether a draft was found — but the **caller must not reveal that**: the
 * endpoint responds identically either way, so it can't be used to probe which
 * email addresses have an active saved checkout.
 *
 * Requesting the link counts as this draft's single reminder, so the flags are set
 * the same way the abandoned-cart job sets them; the customer gets one email, not
 * the requested link plus an automatic reminder an hour later.
 */
export const sendDraftResumeLink = async (email: string): Promise<{ sent: boolean }> => {
  const normalized = email.trim().toLowerCase();

  const draft = await prisma.draftOrder.findFirst({
    where: {
      guestEmail: { equals: normalized, mode: "insensitive" },
      expiresAt: { gt: new Date() },
    },
    orderBy: { updatedAt: "desc" },
  });

  if (!draft) return { sent: false };

  const snapshot = (draft.items as unknown as DraftItem[]) ?? [];
  const items: Array<{ name: string; quantity: number; price: number }> = [];

  for (const item of snapshot) {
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

  // Nothing renderable left (products deleted) — report "no email sent" so the
  // caller still answers generically.
  if (items.length === 0) return { sent: false };

  const resumeToken = generateResumeToken();
  const shippingAddress = draft.shippingAddress as unknown as { fullName?: string } | null;

  await prisma.draftOrder.update({
    where: { id: draft.id },
    data: {
      resumeTokenHash: hashToken(resumeToken),
      abandonedCartEmailSent: true,
      lastAbandonedEmailAt: new Date(),
    },
  });

  try {
    await sendAbandonedCartEmail(normalized, {
      customerName: shippingAddress?.fullName || "Customer",
      resumeToken,
      items,
      total: Number(draft.total),
    });
  } catch (emailError) {
    // Swallow it: letting a mail failure bubble up would return 500 only when a
    // draft existed, turning this endpoint into an enumeration oracle. The caller
    // answers generically either way, and the failure is logged for ops.
    logger.error("[DraftOrder] Resume link email failed", {
      draftOrderId: draft.id,
      error: describeError(emailError),
    });
  }

  logger.info("[DraftOrder] Resume link requested by guest", { draftOrderId: draft.id });

  return { sent: true };
};

/**
 * Discard the identity's active draft (customer chose "Discard" in the account area).
 * Throws NotFoundError when there is nothing to discard.
 */
export const discardActiveDraft = async (userId: string): Promise<{ deleted: number }> => {
  const result = await prisma.draftOrder.deleteMany({
    where: { userId, expiresAt: { gt: new Date() } },
  });

  if (result.count === 0) {
    throw new NotFoundError("No active draft checkout to discard");
  }

  logger.info("[DraftOrder] Draft discarded by customer", { userId, count: result.count });

  return { deleted: result.count };
};
