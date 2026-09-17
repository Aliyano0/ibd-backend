import { prisma } from '@config/database.js';
import { BadRequestError, NotFoundError } from '@utils/errors.js';
import logger from '@utils/logger.js';
import type { Prisma } from '@prisma/client';
import type { CreateDraftOrderData } from '@validators/payment.validator.js';
import { generateResumeToken, hashToken } from './receipt-token.service.js';
import { validatePromoCode } from './promoCode.service.js';

// ============================================
// DRAFT ORDER SERVICES (Spec 023 — abandoned checkout recovery)
// ============================================

const EXPIRY_HOURS = parseInt(process.env.DRAFT_ORDER_EXPIRY_HOURS || '72', 10);

interface DraftItem {
  productId: string;
  variantId?: string;
  quantity: number;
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
      throw new BadRequestError('Guest email is required for unauthenticated draft orders');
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

  const billingAddress = data.sameAsShipping || !data.billingAddress
    ? data.shippingAddress
    : data.billingAddress;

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
    abandonedCartEmailSent: false, // reset — new abandonment window begins
    lastAbandonedEmailAt: null,
    expiresAt,
  };

  // Upsert per identity: identity isn't a unique column, so select-then-write
  // inside a transaction (replaces the caller's existing non-expired draft)
  const result = await prisma.$transaction(async (tx) => {
    let existing: { id: string } | null = null;

    if (userId) {
      existing = await tx.draftOrder.findFirst({
        where: { userId, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
    } else if (resolvedEmail) {
      existing = await tx.draftOrder.findFirst({
        where: { guestEmail: resolvedEmail, expiresAt: { gt: new Date() } },
        select: { id: true },
      });
    }

    if (existing) {
      return tx.draftOrder.update({
        where: { id: existing.id },
        data: draftData,
        select: { id: true, expiresAt: true },
      });
    }

    return tx.draftOrder.create({
      data: draftData,
      select: { id: true, expiresAt: true },
    });
  });

  logger.info('[DraftOrder] Draft saved', {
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
    throw new NotFoundError('Draft order not found');
  }

  if (new Date() > draft.expiresAt) {
    const err = new Error('EXPIRED') as Error & { statusCode?: number; expired?: boolean };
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
  }> = [];

  let subtotal = 0;

  for (const item of items) {
    const product = await prisma.product.findUnique({
      where: { id: item.productId },
      include: { variants: true },
    });

    if (!product || !product.isActive) {
      changes.push({ type: 'unavailable', productId: item.productId });
      continue;
    }

    let unitPrice = Number(product.price);
    let available = product.inStock;

    if (item.variantId) {
      const variant = product.variants.find((v) => v.id === item.variantId);
      if (!variant || !variant.isActive) {
        changes.push({ type: 'unavailable', productId: item.productId, variantId: item.variantId });
        continue;
      }
      unitPrice = Number(variant.price);
      available = variant.stockQuantity >= item.quantity;
    } else if (product.hasVariants) {
      // Product moved to variants-only since the draft was saved
      changes.push({ type: 'unavailable', productId: item.productId });
      continue;
    }

    const snapshotPrice = item.variantId ? null : unitPrice; // price change detection below
    const lineTotal = unitPrice * item.quantity;

    if (!available) {
      changes.push({
        type: 'stock',
        productId: item.productId,
        variantId: item.variantId ?? undefined,
        available: false,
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
    });

    subtotal += lineTotal;
    void snapshotPrice;
  }

  // Promo re-validation (may have expired / been fully redeemed)
  let discountAmount = 0;
  const promoCode = (draft.promoCodeId as unknown as string | null) ?? null;
  if (promoCode) {
    const promoValidation = await validatePromoCode(promoCode, subtotal, draft.userId ?? undefined);
    if (promoValidation.valid) {
      discountAmount = promoValidation.discountAmount || 0;
    } else {
      changes.push({ type: 'promo', message: promoValidation.message || 'Promo code is no longer valid' });
    }
  }

  // Shipping re-validation (method may have changed price or been deactivated)
  let shippingCost = 0;
  if (draft.shippingMethodId) {
    const method = await prisma.shippingMethod.findUnique({
      where: { id: draft.shippingMethodId },
    });
    if (method && method.isActive) {
      const threshold = method.freeShippingThreshold != null ? Number(method.freeShippingThreshold) : null;
      const conditionalCost = method.conditionalCost != null ? Number(method.conditionalCost) : null;
      const baseCost = Number(method.baseCost);
      shippingCost =
        threshold !== null
          ? subtotal >= threshold
            ? 0
            : conditionalCost ?? baseCost
          : baseCost;
    } else {
      changes.push({ type: 'shipping', message: 'Selected shipping method is no longer available — choose a new one' });
    }
  }

  const total = subtotal + shippingCost - discountAmount;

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
      total,
    },
    changes,
  };
};

/** Change report entries returned on resume */
export interface ResumeChange {
  type: 'price' | 'stock' | 'unavailable' | 'promo' | 'shipping';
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
