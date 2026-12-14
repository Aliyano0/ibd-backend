import { prisma } from "@config/database.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import { ERROR_CODES } from "@utils/constants.js";
import logger from "@utils/logger.js";
import { Prisma, type DraftOrder } from "@prisma/client";
import type { CreateDraftOrderData } from "@validators/payment.validator.js";
import { generateResumeToken, hashToken } from "./receipt-token.service.js";
import { sendAbandonedCartEmail } from "./email.service.js";
import { describeError } from "@utils/describe-error.js";
import { feeForLine, getGiftWrapContext, isWrapStillAllowed } from "@services/gift-wrap.service.js";
import { loadDealContext, priceBasket, toPricableProduct } from "@services/basket.service.js";
import { priceDelivery, type DeliveryDestination } from "@services/delivery-pricing.js";
import type { BasketLine } from "@services/basket-pricing.js";
import {
  kitsTotal,
  parseChoices,
  resolveKits,
  toKitLineView,
  type KitRequest,
} from "@services/kit-basket.service.js";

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

/** The kits saved in a draft (spec 057 §6), read back from the JSON column. */
const savedKits = (value: unknown): KitRequest[] => {
  if (!Array.isArray(value)) return [];
  const result: KitRequest[] = [];
  for (const entry of value as Array<Record<string, unknown>>) {
    if (typeof entry?.kitId !== "string" || typeof entry.quantity !== "number") continue;
    result.push({
      kitId: entry.kitId,
      quantity: entry.quantity,
      choices: parseChoices(entry.choices),
    });
  }
  return result;
};

/**
 * Create or update a draft order — one active draft per identity.
 * A new submission replaces the caller's existing non-expired draft
 * (prevents duplicates and bounds recovery-email volume).
 *
 * A save gets a new resume token, which ends older links. The one exception is a save that sends the draft's current
 * token back: the shopper is in the checkout that link opened, so the link (in their address bar and their email)
 * keeps working (spec 058). Only someone who already holds the link can ask for that.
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

  // A saved kit must at least exist and be on sale now; its choices and stock are checked again on resume.
  const kitRequests = (data.kits ?? []) as KitRequest[];
  for (const kit of await resolveKits(kitRequests)) {
    if (!kit.kit) throw new BadRequestError("A kit in this checkout is no longer available");
  }

  const newToken = generateResumeToken();
  const expiresAt = new Date(Date.now() + EXPIRY_HOURS * 60 * 60 * 1000);

  const billingAddress =
    data.sameAsShipping || !data.billingAddress ? data.shippingAddress : data.billingAddress;

  const draftData = {
    userId: userId ?? null,
    guestEmail: userId ? null : resolvedEmail,
    shippingAddress: data.shippingAddress as unknown as Prisma.InputJsonValue,
    billingAddress: billingAddress as unknown as Prisma.InputJsonValue,
    items: data.items as unknown as Prisma.InputJsonValue,
    kits:
      kitRequests.length > 0 ? (kitRequests as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    paymentMethod: data.paymentMethod,
    paymentAccountSelected: data.paymentAccountSelected ?? null,
    subtotal: data.subtotal,
    shippingCost: data.shippingCost ?? 0,
    discountAmount: data.discountAmount ?? 0,
    total: data.total,
    promoCodeId: data.promoCode ?? null, // stored as code string; re-resolved on resume
    shippingMethodId: data.shippingMethodId ?? null,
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
    const identity = userId ? { userId } : { guestEmail: resolvedEmail };
    const existing = await tx.draftOrder.findFirst({
      where: { ...identity, expiresAt: { gt: new Date() } },
      select: { id: true, lastAbandonedEmailAt: true, resumeTokenHash: true },
    });

    const keptToken =
      data.resumeToken && existing?.resumeTokenHash === hashToken(data.resumeToken)
        ? data.resumeToken
        : null;
    const resumeToken = keptToken ?? newToken;
    const resumeTokenHash = hashToken(resumeToken);

    if (existing) {
      const updated = await tx.draftOrder.update({
        where: { id: existing.id },
        data: {
          ...draftData,
          resumeTokenHash,
          lastAbandonedEmailAt: existing.lastAbandonedEmailAt,
        },
        select: { id: true, expiresAt: true },
      });
      return { ...updated, resumeToken };
    }

    const created = await tx.draftOrder.create({
      // A brand-new draft has no prior reminder, so the column keeps its null default.
      data: { ...draftData, resumeTokenHash },
      select: { id: true, expiresAt: true },
    });
    return { ...created, resumeToken };
  });

  logger.info("[DraftOrder] Draft saved", {
    draftOrderId: result.id,
    userId: userId ?? null,
    isGuest: !userId,
  });

  return {
    draftOrderId: result.id,
    resumeToken: result.resumeToken, // the raw token is never stored, only its hash
    expiresAt: result.expiresAt,
  };
};

/** The product and its chosen option; option names often repeat the product's name, which is then said once */
const lineName = (product: string, option: string | null): string => {
  if (!option) return product;
  return option.toLowerCase().startsWith(product.toLowerCase()) ? option : `${product} (${option})`;
};

/**
 * A saved checkout priced with today's products, kits, deals, promo and delivery. The stored totals are never used.
 * The page the resume link opens and the email that carries the link both read this, so they cannot disagree.
 */
const priceDraft = async (draft: DraftOrder) => {
  const items = (draft.items as unknown as DraftItem[] | null) ?? [];
  const changes: ResumeChange[] = [];
  const lineNames: string[] = [];
  const revalidatedItems: Array<{
    productId: string;
    variantId: string | null;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
    /** The price before any sale or quantity deal, and the deal that set today's price (spec 057) */
    regularUnitPrice: number;
    dealType: "SALE" | "QUANTITY" | null;
    dealName: string | null;
    dealEndsAt: Date | null;
    available: boolean;
    giftWrap: boolean;
    giftWrapFee: number;
    giftMessage: string | null;
  }> = [];

  // Every line is priced together after the loop: a quantity deal counts units across lines (spec 057 §5.2).
  const pending: BasketLine[] = [];
  let giftWrapTotal = 0;
  const wrapCtx = await getGiftWrapContext();

  for (const item of items) {
    const product = await prisma.product.findUnique({
      where: { id: item.productId },
      // `brandId` is hidden by the client's global omit; a brand sale needs it to price the line.
      omit: { brandId: false },
      include: { variants: true, categories: { select: { categoryId: true } } },
    });

    if (!product || !product.isActive) {
      changes.push({ type: "unavailable", productId: item.productId });
      continue;
    }

    let optionName: string | null = null;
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
      optionName = variant.name;
    } else if (product.variants.some((variant) => variant.isActive)) {
      // The product has options to choose and the saved line has none (spec 051 §7.6)
      changes.push({ type: "unavailable", productId: item.productId });
      continue;
    }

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

    lineNames.push(lineName(product.name, optionName));
    revalidatedItems.push({
      productId: item.productId,
      variantId: item.variantId ?? null,
      name: product.name,
      quantity: item.quantity,
      // The live price is filled in below, once the whole basket is priced.
      unitPrice,
      lineTotal: unitPrice * item.quantity,
      regularUnitPrice: unitPrice,
      dealType: null,
      dealName: null,
      dealEndsAt: null,
      available,
      giftWrap: wrapped,
      giftWrapFee,
      giftMessage: wrapped ? (item.giftMessage ?? null) : null,
    });
    pending.push({
      key: String(pending.length),
      product: toPricableProduct(product),
      variantId: item.variantId ?? null,
      regularUnitPrice: unitPrice,
      quantity: item.quantity,
    });

    giftWrapTotal += giftWrapFee;
  }

  // Price the saved basket with TODAY's deals (spec 057 §5): sales and quantity deals per line, then spend and
  // save and the promo code on full-price goods only, the bigger saving winning. The stored totals are never used.
  const promoCode = draft.promoCodeId ?? null;
  // Kits (spec 057 §6): priced at their set price; a kit that is gone, has lost a part or is short of stock is
  // reported so the customer can fix it, and left out of the total.
  const resolvedKits = await resolveKits(savedKits(draft.kits));
  const kitLines = resolvedKits.map(toKitLineView);
  for (const kit of kitLines) {
    if (!kit.available) {
      changes.push({
        type: "kit",
        kitId: kit.kitId,
        message: kit.issues[0]?.message ?? "A kit in your checkout is no longer available",
      });
    }
  }
  const basket = await priceBasket(pending, await loadDealContext(), {
    promoCode: promoCode ?? undefined,
    userId: draft.userId ?? undefined,
    kitsTotal: kitsTotal(resolvedKits),
  });
  basket.lines.forEach((priced, index) => {
    const entry = revalidatedItems[index]!;
    entry.unitPrice = priced.unitPrice;
    entry.lineTotal = priced.lineTotal;
    entry.regularUnitPrice = priced.regularUnitPrice;
    entry.dealType = priced.dealType;
    entry.dealName = priced.dealName;
    entry.dealEndsAt = priced.dealEndsAt;
  });
  const subtotal = basket.subtotal;

  // The code may have expired, been fully redeemed, no longer apply to sale items, or lost to spend and save.
  const discountAmount = basket.discountAmount;
  if (basket.promo.status === "invalid" || basket.promo.status === "beaten") {
    changes.push({
      type: "promo",
      message: basket.promo.message || "Promo code is no longer valid",
    });
  }

  // Delivery at today's price for the saved address. A method that is gone, or not offered in that region, is a change
  // to fix; an address without a readable province has no delivery charge until one is chosen (spec 063).
  let shippingCost = 0;
  let shippingKnown = false;
  let deliveryPending = false;
  if (draft.shippingMethodId) {
    try {
      const delivery = await priceDelivery({
        shippingMethodId: draft.shippingMethodId,
        subtotal,
        destination: draft.shippingAddress as DeliveryDestination | null,
        allowPending: true,
        log: false,
      });
      ({ shippingCost, deliveryPending } = delivery);
      shippingKnown = !deliveryPending;
    } catch (error) {
      if (!(error instanceof BadRequestError)) throw error;
      changes.push({
        type: "shipping",
        message:
          error.code === ERROR_CODES.DELIVERY_NOT_AVAILABLE
            ? error.message
            : "Selected shipping method is no longer available — choose a new one",
      });
    }
  }

  // Gift wrap is added on top: the discount and the free-delivery amount above are on goods only (spec 047)
  const total = subtotal + shippingCost - discountAmount + giftWrapTotal;

  return {
    revalidatedItems,
    lineNames,
    kitLines,
    changes,
    promoCode,
    subtotal,
    shippingCost,
    shippingKnown,
    deliveryPending,
    discountAmount,
    spendDealName: basket.spendDealName,
    giftWrapTotal,
    total,
  };
};

/**
 * What an abandoned-checkout email shows: the lines the resume link will show, priced the same way (spec 062).
 * A kit is one line at its set price (spec 057 §6). Products and kits that are gone are left out. Delivery is only
 * included once an option that still exists was chosen.
 */
export const savedCheckoutEmail = async (draft: DraftOrder) => {
  const priced = await priceDraft(draft);
  const items = [
    ...priced.revalidatedItems.map((item, i) => ({
      name: priced.lineNames[i]!,
      quantity: item.quantity,
      price: item.unitPrice,
      total: item.lineTotal,
    })),
    ...priced.kitLines
      .filter((kit) => kit.name !== null && kit.lineTotal > 0)
      .map((kit) => ({
        name: kit.name!,
        quantity: kit.quantity,
        price: kit.kitPrice,
        total: kit.lineTotal,
      })),
  ];
  return {
    items,
    subtotal: priced.subtotal,
    shippingCost: priced.shippingKnown ? priced.shippingCost : undefined,
    discountAmount: priced.discountAmount,
    discountLabel: priced.spendDealName ?? (priced.discountAmount > 0 ? "Promo code" : undefined),
    giftWrapTotal: priced.giftWrapTotal,
    total: priced.total,
    expiresAt: draft.expiresAt,
  };
};

/** The unexpired draft a resume link points at: 404 for an unknown token, 410 for an expired one. */
const findDraftByToken = async (token: string): Promise<DraftOrder> => {
  const draft = await prisma.draftOrder.findUnique({
    where: { resumeTokenHash: hashToken(token) },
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

  return draft;
};

/**
 * Resume a draft order by raw token.
 * Server-side re-validation is the core security property: products, variants,
 * stock, promo, and shipping are re-checked with CURRENT values — the draft's
 * stored totals are advisory only and never trusted.
 */
export const resumeDraft = async (token: string) => {
  const draft = await findDraftByToken(token);

  const {
    revalidatedItems,
    kitLines,
    changes,
    promoCode,
    subtotal,
    shippingCost,
    deliveryPending,
    discountAmount,
    spendDealName,
    giftWrapTotal,
    total,
  } = await priceDraft(draft);

  // The saved address has no email (an order address has none) and an order needs one, so a checkout reopened from
  // the emailed link must be told it. Only the holder of the secret link gets this answer.
  const account = draft.userId
    ? await prisma.user.findUnique({ where: { id: draft.userId }, select: { email: true } })
    : null;

  return {
    draftOrder: {
      id: draft.id,
      email: account?.email ?? draft.guestEmail ?? null,
      /** Saved on an account: the storefront asks a signed-out shopper to sign in first (spec 058) */
      accountCheckout: draft.userId !== null,
      shippingAddress: draft.shippingAddress,
      billingAddress: draft.billingAddress,
      items: draft.items,
      kits: savedKits(draft.kits),
      paymentMethod: draft.paymentMethod,
      paymentAccountSelected: draft.paymentAccountSelected,
      promoCode: promoCode,
      shippingMethodId: draft.shippingMethodId,
      createdAt: draft.createdAt,
      expiresAt: draft.expiresAt,
    },
    revalidated: {
      items: revalidatedItems,
      kits: kitLines,
      subtotal,
      shippingCost,
      /** No province can be read from the saved address, so there is no delivery charge yet (spec 063) */
      deliveryPending,
      discountAmount,
      /** Set when `discountAmount` is a spend-and-save saving rather than the promo code's */
      spendDealName,
      giftWrapTotal,
      total,
    },
    changes,
  };
};

/**
 * "Continue as guest" for a checkout saved on an account (spec 058), for someone holding its link who cannot sign in.
 * The checkout becomes a guest checkout under the account's email: the same link keeps working, a guest order placed
 * with that email clears it like any guest checkout, and the account no longer shows it. Any other guest checkout
 * under that email is replaced, as a new save would. A checkout that is already a guest's is left as it is.
 */
export const continueDraftAsGuest = async (token: string): Promise<void> => {
  const draft = await findDraftByToken(token);
  if (!draft.userId) return;

  const account = await prisma.user.findUnique({
    where: { id: draft.userId },
    select: { email: true },
  });
  if (!account) {
    throw new NotFoundError("Draft order not found");
  }

  await prisma.$transaction([
    prisma.draftOrder.deleteMany({
      where: {
        guestEmail: { equals: account.email, mode: "insensitive" },
        id: { not: draft.id },
      },
    }),
    prisma.draftOrder.updateMany({
      where: { id: draft.id, userId: draft.userId },
      data: { userId: null, guestEmail: account.email },
    }),
  ]);

  logger.info("[DraftOrder] Account checkout continued as guest", { draftOrderId: draft.id });
};

/** Change report entries returned on resume */
export interface ResumeChange {
  type: "price" | "stock" | "unavailable" | "promo" | "shipping" | "giftWrap" | "kit";
  productId?: string | undefined;
  kitId?: string | undefined;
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
    itemCount: snapshot.length + savedKits(draft.kits).length,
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
    select: { id: true, items: true, kits: true, total: true, expiresAt: true },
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
    itemCount:
      ((draft.items as unknown as DraftItem[]) ?? []).length + savedKits(draft.kits).length,
    total: Number(draft.total),
  };
};

/**
 * Email a fresh resume link to a shopper who explicitly asks for one (Spec 040 §7): a guest's saved checkout, or
 * the one saved on the account with that email (spec 058). The link goes only to the address that was asked about.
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

  const sameAddress = { equals: normalized, mode: "insensitive" as const };
  const draft = await prisma.draftOrder.findFirst({
    where: {
      OR: [{ guestEmail: sameAddress }, { user: { email: sameAddress } }],
      expiresAt: { gt: new Date() },
    },
    orderBy: { updatedAt: "desc" },
  });

  if (!draft) return { sent: false };

  const content = await savedCheckoutEmail(draft);

  // Nothing renderable left (products deleted) — report "no email sent" so the
  // caller still answers generically.
  if (content.items.length === 0) return { sent: false };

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
      ...content,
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

  logger.info("[DraftOrder] Resume link requested", { draftOrderId: draft.id });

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
