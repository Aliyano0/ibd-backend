import { prisma } from "@config/database.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import logger from "@utils/logger.js";
import { activeVariantPrices, summarizeVariantOptions } from "@services/variant-selection.js";

// ============================================
// WISHLIST SERVICE (Spec 040 §4)
// ============================================
//
// Server-side wishlist for authenticated customers only — guests keep theirs in
// localStorage (frontend spec 040 §7), so nothing here is reachable without a
// session. Product-level (not variant-level), matching the storefront UI.

export interface WishlistProductItem {
  /** WishlistItem id, so the client can remove without a second lookup */
  id: string;
  productId: string;
  addedAt: Date;
  name: string;
  slug: string;
  price: number;
  originalPrice: number | null;
  image: string | null;
  stockQuantity: number;
  hasVariants: boolean;
  /** `null` when there is nothing to choose (spec 051 §7.6) */
  variantOptions: { fromPrice: number; priceVaries: boolean } | null;
  /** False when the product exists but has been deactivated/removed from sale */
  available: boolean;
}

/**
 * The customer's wishlist, newest first, joined with current product data.
 *
 * Deactivated products are returned with `available: false` rather than filtered
 * out: silently dropping an item the customer saved would be more confusing than
 * showing it greyed with an "unavailable" note.
 */
export const getWishlist = async (userId: string): Promise<WishlistProductItem[]> => {
  const items = await prisma.wishlistItem.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    include: {
      product: {
        select: {
          name: true,
          slug: true,
          price: true,
          originalPrice: true,
          stockQuantity: true,
          isActive: true,
          // Whether there is anything to choose, and from what price (spec 051 §7.6)
          variants: activeVariantPrices,
          images: { take: 1, orderBy: { displayOrder: "asc" }, select: { url: true } },
        },
      },
    },
  });

  return items.map((item) => ({
    id: item.id,
    productId: item.productId,
    addedAt: item.createdAt,
    name: item.product.name,
    slug: item.product.slug,
    price: Number(item.product.price),
    originalPrice: item.product.originalPrice === null ? null : Number(item.product.originalPrice),
    image: item.product.images?.[0]?.url ?? null,
    stockQuantity: item.product.stockQuantity,
    hasVariants: item.product.variants.length > 0,
    variantOptions: summarizeVariantOptions(item.product.variants),
    available: item.product.isActive,
  }));
};

/**
 * Add a product to the wishlist.
 *
 * **Idempotent by design**: a wishlist toggle is a natural double-tap (and the
 * frontend reconciles local→server on login), so re-adding returns the existing
 * row instead of erroring on the `[userId, productId]` unique constraint.
 */
export const addToWishlist = async (
  userId: string,
  productId: string,
): Promise<WishlistProductItem> => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { id: true, isActive: true },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  if (!product.isActive) {
    throw new BadRequestError("This product is no longer available");
  }

  await prisma.wishlistItem.upsert({
    where: { userId_productId: { userId, productId } },
    update: {}, // already saved — leave createdAt untouched
    create: { userId, productId },
  });

  logger.info("[Wishlist] Item added", { userId, productId });

  // Return the full item so the client can insert it without a refetch
  const [item] = await getWishlist(userId).then((all) =>
    all.filter((entry) => entry.productId === productId).slice(0, 1),
  );

  return item!;
};

/**
 * Remove a product from the wishlist. Throws NotFoundError when it was not saved,
 * so the UI can distinguish "already gone" from a silent no-op.
 */
export const removeFromWishlist = async (userId: string, productId: string): Promise<void> => {
  const result = await prisma.wishlistItem.deleteMany({ where: { userId, productId } });

  if (result.count === 0) {
    throw new NotFoundError("This product is not in your wishlist");
  }

  logger.info("[Wishlist] Item removed", { userId, productId });
};

/**
 * Merge a guest's locally-stored wishlist into their account on login.
 *
 * Only product IDs that still exist and are active are accepted — a stale local
 * list (saved before a product was removed) must not fail the whole merge.
 * Idempotent: re-running adds nothing new.
 */
export const mergeWishlist = async (
  userId: string,
  productIds: string[],
): Promise<{ added: number; skipped: number }> => {
  if (productIds.length === 0) return { added: 0, skipped: 0 };

  const unique = [...new Set(productIds)];

  const existing = await prisma.wishlistItem.findMany({
    where: { userId, productId: { in: unique } },
    select: { productId: true },
  });
  const alreadySaved = new Set(existing.map((item) => item.productId));

  const valid = await prisma.product.findMany({
    where: { id: { in: unique }, isActive: true },
    select: { id: true },
  });
  const validIds = new Set(valid.map((product) => product.id));

  const toAdd = unique.filter((id) => validIds.has(id) && !alreadySaved.has(id));

  if (toAdd.length > 0) {
    await prisma.wishlistItem.createMany({
      data: toAdd.map((productId) => ({ userId, productId })),
      skipDuplicates: true,
    });
  }

  const skipped = unique.length - toAdd.length;
  logger.info("[Wishlist] Guest list merged on login", { userId, added: toAdd.length, skipped });

  return { added: toAdd.length, skipped };
};
