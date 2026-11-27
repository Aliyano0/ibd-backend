import { BadRequestError } from "@utils/errors.js";
import { getGiftWrapFee, isFeatureEnabled } from "@services/store-settings.service.js";

/**
 * Gift-wrap rules in one place (spec 047), used by the cart, the order and the draft-order services:
 *  - the feature must be switched on (Admin → Features) and the product must allow it;
 *  - the fee is applied by the SERVER, per product line (one fee whatever the quantity) — the browser never sets it;
 *  - a customer who asks for wrap where it is not allowed gets a clear error; a wrap choice that was merely stored
 *    in an old cart is quietly dropped (no fee, no wrap) instead of blocking checkout.
 */
export interface GiftWrapContext {
  enabled: boolean;
  fee: number;
}

export const getGiftWrapContext = async (): Promise<GiftWrapContext> => {
  const enabled = await isFeatureEnabled("giftWrap");
  return { enabled, fee: enabled ? await getGiftWrapFee() : 0 };
};

type WrappableProduct = { name: string; giftWrapAvailable: boolean };

/** Explicit request (add to cart, guest order): refuse with a clear message when wrap is not allowed. */
export const assertGiftWrapAllowed = (ctx: GiftWrapContext, product: WrappableProduct): void => {
  if (!ctx.enabled) throw new BadRequestError("Gift wrap is not available right now");
  if (!product.giftWrapAvailable)
    throw new BadRequestError(`Gift wrap is not available for "${product.name}"`);
};

/** Stored choice (old cart / draft): is it still honoured? */
export const isWrapStillAllowed = (
  ctx: GiftWrapContext,
  product: WrappableProduct,
  stored: boolean,
): boolean => stored && ctx.enabled && product.giftWrapAvailable;

/** Fee for one line: 0 when not wrapped, otherwise the configured fee (once, not per unit). */
export const feeForLine = (ctx: GiftWrapContext, wrapped: boolean): number =>
  wrapped ? ctx.fee : 0;

/** The per-line shape the email templates take: the fee charged and the printed message, or `null` when not wrapped. */
export const emailGiftWrap = (item: {
  giftWrap?: boolean | null;
  giftWrapFee?: unknown;
  giftMessage?: string | null;
}): { fee: number; message: string | null } | null =>
  item.giftWrap ? { fee: Number(item.giftWrapFee ?? 0), message: item.giftMessage ?? null } : null;
