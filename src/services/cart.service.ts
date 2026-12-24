import { prisma } from "@config/database.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import type { Prisma } from "@prisma/client";
import type { AddToCartData, UpdateCartItemData } from "@validators/cart.validator.js";
import {
  assertGiftWrapAllowed,
  getGiftWrapContext,
  isWrapStillAllowed,
  feeForLine,
} from "@services/gift-wrap.service.js";
import { lockCart } from "./cart-lock.js";
import { variantRequiredError } from "./variant-selection.js";
import { loadDealContext, priceBasket } from "@services/basket.service.js";
import {
  MAX_KITS_PER_LINE,
  assertKitsOrderable,
  canonicalChoices,
  choicesKey,
  kitsTotal,
  parseChoices,
  resolveKits,
  toKitLineView,
} from "@services/kit-basket.service.js";
import type { BasketLine } from "@services/basket-pricing.js";

/** The picture a cart line shows */
const FIRST_IMAGE = {
  take: 1,
  orderBy: { displayOrder: "asc" },
} satisfies Prisma.ProductImageFindManyArgs;

/** A cart with what its lines need to be shown and priced: read and create answer the same shape */
const CART_INCLUDE = {
  items: {
    include: {
      product: {
        select: {
          id: true,
          name: true,
          slug: true,
          price: true,
          stockQuantity: true,
          isActive: true,
          giftWrapAvailable: true,
          images: FIRST_IMAGE,
          categories: {
            take: 1,
            select: {
              category: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.CartInclude;

// ============================================
// CART SERVICES
// ============================================

/**
 * Get or create cart for user
 */
export const getOrCreateCart = async (userId: string) => {
  const cart = await prisma.cart.findUnique({
    where: { userId },
    include: CART_INCLUDE,
  });
  if (cart) return cart;

  // A customer's first requests often arrive together, from two tabs or devices. Whoever comes second finds the row
  // there already, which is fine: a plain `create` failed for them (spec 071 §4).
  await prisma.cart.createMany({ data: [{ userId }], skipDuplicates: true });
  return prisma.cart.findUniqueOrThrow({
    where: { userId },
    include: CART_INCLUDE,
  });
};

/**
 * Get cart with calculated totals
 */
export const getCart = async (userId: string) => {
  const cart = await getOrCreateCart(userId);
  const wrapCtx = await getGiftWrapContext();

  // Calculate cart totals
  let totalItems = 0;
  let giftWrapTotal = 0;

  // Fetch variant details for items that have variants
  const itemsWithVariants = await Promise.all(
    cart.items.map(async (item) => {
      let variant = null;
      let price = Number(item.product.price);

      if (item.variantId) {
        variant = await prisma.productVariant.findUnique({
          where: { id: item.variantId },
          select: {
            id: true,
            name: true,
            price: true,
            attributes: true,
            stockQuantity: true,
            isActive: true,
            images: FIRST_IMAGE,
          },
        });

        if (variant) {
          price = Number(variant.price);
        }
      }

      // `price` is the regular price here; the live deals are applied below, once the whole cart is known.
      const itemTotal = price * item.quantity;
      totalItems += item.quantity;

      // A stored wrap choice only counts while the feature is on and the product allows it (spec 047)
      const wrapped = isWrapStillAllowed(wrapCtx, item.product, item.giftWrap);
      const giftWrapFee = feeForLine(wrapCtx, wrapped);
      giftWrapTotal += giftWrapFee;

      return {
        ...item,
        giftWrap: wrapped,
        giftMessage: wrapped ? item.giftMessage : null,
        giftWrapFee,
        product: {
          ...item.product,
          price: Number(item.product.price),
          categories: item.product.categories, // Explicitly preserve categories
        },
        variant: variant
          ? {
              id: variant.id,
              name: variant.name,
              price: Number(variant.price),
              attributes: variant.attributes,
              stockQuantity: variant.stockQuantity,
              isActive: variant.isActive,
              images: variant.images,
            }
          : null,
        itemTotal,
        effectivePrice: price,
      };
    }),
  );

  // Price the whole cart with today's deals (spec 057 §5, §8). A quantity deal counts units across lines, so no
  // line's price is known until all of them are. With every switch off nothing changes: each price is the regular one.
  const dealCtx = await loadDealContext();
  const itemTargets = new Map<string, { brandId: string | null; categoryIds: string[] }>();
  if (dealCtx.sales.length > 0 || dealCtx.quantityDeals.length > 0) {
    const rows = await prisma.product.findMany({
      where: { id: { in: [...new Set(itemsWithVariants.map((item) => item.productId))] } },
      // `brandId` is hidden by the client's global omit, so it is asked for by name (a brand deal needs it).
      select: { id: true, brandId: true, categories: { select: { categoryId: true } } },
    });
    for (const row of rows) {
      itemTargets.set(row.id, {
        brandId: row.brandId ?? null,
        categoryIds: row.categories.map((c) => c.categoryId),
      });
    }
  }
  const basketLines: BasketLine[] = itemsWithVariants.map((item, index) => ({
    key: String(index),
    product: {
      id: item.productId,
      price: item.effectivePrice,
      brandId: itemTargets.get(item.productId)?.brandId ?? null,
      categoryIds: itemTargets.get(item.productId)?.categoryIds ?? [],
    },
    variantId: item.variantId ?? null,
    regularUnitPrice: item.effectivePrice,
    quantity: item.quantity,
  }));
  // Kits (spec 057 §6): a set price each, never full price. Shown with their parts; a kit that has gone off sale or out
  // of stock is still listed, with its issues, so the shopper can see why and remove it.
  const kitRows = await prisma.cartKit.findMany({
    where: { cartId: cart.id },
    orderBy: { createdAt: "asc" },
  });
  const resolvedKits = await resolveKits(
    kitRows.map((row) => ({
      kitId: row.kitId,
      quantity: row.quantity,
      choices: parseChoices(row.choices),
    })),
  );
  const basket = await priceBasket(basketLines, dealCtx, { kitsTotal: kitsTotal(resolvedKits) });
  const kitLines = resolvedKits.map((entry) => ({
    id: kitRows[entry.index]!.id,
    choices: parseChoices(kitRows[entry.index]!.choices),
    ...toKitLineView(entry),
  }));
  const pricedItems = itemsWithVariants.map((item, index) => {
    const priced = basket.lines[index]!;
    return {
      ...item,
      itemTotal: priced.lineTotal,
      effectivePrice: priced.unitPrice,
      regularPrice: priced.regularUnitPrice,
      dealType: priced.dealType,
      dealName: priced.dealName,
      dealEndsAt: priced.dealEndsAt,
      nextTier: priced.nextTier,
    };
  });

  return {
    cart: {
      id: cart.id,
      userId: cart.userId,
      createdAt: cart.createdAt,
      updatedAt: cart.updatedAt,
    },
    items: pricedItems,
    kits: kitLines,
    summary: {
      // Goods after sale and quantity prices; spend and save is shown beside it, not taken off it
      subtotal: basket.subtotal,
      totalItems: totalItems + kitRows.reduce((sum, row) => sum + row.quantity, 0),
      giftWrapTotal,
      itemSavings: basket.autoDiscountAmount,
      kitsTotal: kitsTotal(resolvedKits),
      spend: { applied: basket.spend.applied, hint: basket.spend.hint },
    },
  };
};

/**
 * Add item to cart
 */
export const addToCart = async (userId: string, data: AddToCartData) => {
  // Verify product exists and is active
  const product = await prisma.product.findUnique({
    where: { id: data.productId },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  if (!product.isActive) {
    throw new BadRequestError("Product is not available");
  }

  // Spec 051 §7.6: a product with sizes or colours cannot go in the cart without one
  if (!data.variantId) {
    const options = await prisma.productVariant.count({
      where: { productId: product.id, isActive: true },
    });
    if (options > 0) {
      throw variantRequiredError(product, "Pick one before adding it to your cart.");
    }
  }

  // Check stock availability. A product with options has no stock of its own that counts (spec 061 §11): the chosen
  // option is checked below, as an order does.
  if (!data.variantId && product.stockQuantity < data.quantity) {
    throw new BadRequestError(`Insufficient stock. Only ${product.stockQuantity} items available`);
  }

  // Gift wrap (spec 047): refuse clearly when the feature is off or the product does not allow it
  const wantsWrap = data.giftWrap === true;
  if (wantsWrap) assertGiftWrapAllowed(await getGiftWrapContext(), product);

  // Verify variant if provided
  if (data.variantId) {
    const variant = await prisma.productVariant.findUnique({
      where: { id: data.variantId },
    });

    if (!variant || variant.productId !== data.productId) {
      throw new NotFoundError("Product variant not found");
    }

    if (!variant.isActive) {
      throw new BadRequestError("Product variant is not available");
    }

    if (variant.stockQuantity < data.quantity) {
      throw new BadRequestError(
        `Insufficient stock for variant. Only ${variant.stockQuantity} items available`,
      );
    }
  }

  const cart = await getOrCreateCart(userId);

  // The same product added twice at once, from two tabs or devices, must stay one line with both quantities: the
  // storefront shows one line per product, and an order would charge for two (spec 071 §5).
  await prisma.$transaction(async (tx) => {
    await lockCart(tx, cart.id);
    const [existingItem, ...doubles] = await tx.cartItem.findMany({
      where: {
        cartId: cart.id,
        productId: data.productId,
        variantId: data.variantId || null,
      },
      orderBy: { createdAt: "asc" },
    });

    if (!existingItem) {
      await tx.cartItem.create({
        data: {
          cartId: cart.id,
          productId: data.productId,
          variantId: data.variantId || null,
          quantity: data.quantity,
          giftWrap: wantsWrap,
          giftMessage: wantsWrap ? (data.giftMessage ?? null) : null,
        },
      });
      return;
    }

    // Lines doubled before this rule are joined again
    const held = doubles.reduce((sum, line) => sum + line.quantity, existingItem.quantity);
    const newQuantity = held + data.quantity;

    // Check stock for the new quantity
    const variant = data.variantId
      ? await tx.productVariant.findUnique({ where: { id: data.variantId } })
      : null;
    const available = variant?.stockQuantity ?? product.stockQuantity;
    if (available < newQuantity) {
      throw new BadRequestError(
        `Cannot add ${data.quantity} more. Only ${Math.max(0, available - held)} additional items available`,
      );
    }

    if (doubles.length > 0) {
      await tx.cartItem.deleteMany({ where: { id: { in: doubles.map((line) => line.id) } } });
    }
    await tx.cartItem.update({
      where: { id: existingItem.id },
      data: {
        quantity: newQuantity,
        // Asking for wrap on a line that already exists wraps the line (one fee); not asking leaves it as it was
        ...(wantsWrap && { giftWrap: true, giftMessage: data.giftMessage ?? null }),
      },
    });
  });

  // Return updated cart
  return await getCart(userId);
};

/**
 * Update cart item quantity
 */
export const updateCartItem = async (
  userId: string,
  cartItemId: string,
  data: UpdateCartItemData,
) => {
  // Get user's cart
  const cart = await getOrCreateCart(userId);

  // Find cart item
  const cartItem = await prisma.cartItem.findFirst({
    where: {
      id: cartItemId,
      cartId: cart.id,
    },
    include: {
      product: true,
    },
  });

  if (!cartItem) {
    throw new NotFoundError("Cart item not found");
  }

  // Check stock availability (only when the quantity is changing)
  if (data.quantity !== undefined) {
    if (cartItem.variantId) {
      const variant = await prisma.productVariant.findUnique({
        where: { id: cartItem.variantId },
      });

      if (!variant) {
        throw new NotFoundError("Product variant not found");
      }

      if (variant.stockQuantity < data.quantity) {
        throw new BadRequestError(
          `Insufficient stock. Only ${variant.stockQuantity} items available`,
        );
      }
    } else {
      if (cartItem.product.stockQuantity < data.quantity) {
        throw new BadRequestError(
          `Insufficient stock. Only ${cartItem.product.stockQuantity} items available`,
        );
      }
    }
  }

  const updates: Prisma.CartItemUpdateInput = {};
  if (data.quantity !== undefined) updates.quantity = data.quantity;

  // Gift wrap (spec 047): one wrap per line. Turning it off also clears the message.
  if (data.giftWrap === true) {
    assertGiftWrapAllowed(await getGiftWrapContext(), cartItem.product);
    updates.giftWrap = true;
    if (data.giftMessage !== undefined) updates.giftMessage = data.giftMessage;
  } else if (data.giftWrap === false) {
    updates.giftWrap = false;
    updates.giftMessage = null;
  } else if (data.giftMessage !== undefined && cartItem.giftWrap) {
    updates.giftMessage = data.giftMessage;
  }

  await prisma.cartItem.update({
    where: { id: cartItemId },
    data: updates,
  });

  // Return updated cart
  return await getCart(userId);
};

/**
 * Remove item from cart
 */
export const removeFromCart = async (userId: string, cartItemId: string) => {
  // Get user's cart
  const cart = await getOrCreateCart(userId);

  // Find and delete cart item
  const cartItem = await prisma.cartItem.findFirst({
    where: {
      id: cartItemId,
      cartId: cart.id,
    },
  });

  if (!cartItem) {
    throw new NotFoundError("Cart item not found");
  }

  await prisma.cartItem.delete({
    where: { id: cartItemId },
  });

  // Return updated cart
  return await getCart(userId);
};

/**
 * Clear cart (remove all items)
 */
export const clearCart = async (userId: string) => {
  // Get user's cart
  const cart = await getOrCreateCart(userId);

  // Delete all cart items
  await prisma.cartItem.deleteMany({
    where: { cartId: cart.id },
  });
  await prisma.cartKit.deleteMany({
    where: { cartId: cart.id },
  });

  return {
    message: "Cart cleared successfully",
  };
};

/**
 * Get cart item count
 */
export const getCartItemCount = async (userId: string) => {
  const cart = await prisma.cart.findUnique({
    where: { userId },
    include: {
      _count: {
        select: { items: true, kits: true },
      },
    },
  });

  // Lines in the cart: items and kits each count once, whatever the quantity.
  return {
    count: (cart?._count.items ?? 0) + (cart?._count.kits ?? 0),
  };
};

// ============================================
// KITS IN THE CART (spec 057 §6)
// ============================================

/**
 * Add a kit to the cart. The same kit with the same choices is one line, so adding it again raises that line's
 * quantity (at most 10 per line). The kit must be live, every choice made and the stock must cover the new quantity.
 */
export const addKitToCart = async (
  userId: string,
  data: { kitId: string; quantity: number; choices?: Record<string, string> | undefined },
) => {
  const cart = await getOrCreateCart(userId);

  // Resolve once with the requested quantity to learn which choices matter, then again for the line's new total.
  const [first] = await resolveKits([
    { kitId: data.kitId, quantity: data.quantity, choices: data.choices },
  ]);
  assertKitsOrderable(first ? [first] : []);
  const choices = canonicalChoices(first!);
  const key = choicesKey(choices);

  const line = { cartId: cart.id, kitId: data.kitId, choicesKey: key };
  const assertFits = (quantity: number) => {
    if (quantity > MAX_KITS_PER_LINE) {
      throw new BadRequestError(
        `At most ${MAX_KITS_PER_LINE} of the same kit on one line. Add it again with a different choice if you need more.`,
      );
    }
  };
  const existing = await prisma.cartKit.findUnique({ where: { cartId_kitId_choicesKey: line } });
  const quantity = (existing?.quantity ?? 0) + data.quantity;
  assertFits(quantity);
  const [total] = await resolveKits([{ kitId: data.kitId, quantity, choices }]);
  assertKitsOrderable(total ? [total] : []);

  await prisma.$transaction(async (tx) => {
    await lockCart(tx, cart.id); // the same kit added twice at once: as in `addToCart`
    const saved = await tx.cartKit.upsert({
      where: { cartId_kitId_choicesKey: line },
      create: { ...line, quantity: data.quantity, choices },
      update: { quantity: { increment: data.quantity } },
    });
    assertFits(saved.quantity);
  });
  return getCart(userId);
};

/** Change how many kits a cart line holds (1–10). The stock must cover the new quantity. */
export const updateCartKit = async (userId: string, cartKitId: string, quantity: number) => {
  const cart = await getOrCreateCart(userId);
  const line = await prisma.cartKit.findFirst({ where: { id: cartKitId, cartId: cart.id } });
  if (!line) throw new NotFoundError("Kit not found in cart");
  if (quantity > MAX_KITS_PER_LINE) {
    throw new BadRequestError(`At most ${MAX_KITS_PER_LINE} of the same kit on one line`);
  }
  const [resolved] = await resolveKits([
    { kitId: line.kitId, quantity, choices: parseChoices(line.choices) },
  ]);
  assertKitsOrderable(resolved ? [resolved] : []);
  await prisma.cartKit.update({ where: { id: line.id }, data: { quantity } });
  return getCart(userId);
};

/** Remove a kit line from the cart (works even when the kit has since gone off sale). */
export const removeKitFromCart = async (userId: string, cartKitId: string) => {
  const cart = await getOrCreateCart(userId);
  const line = await prisma.cartKit.findFirst({ where: { id: cartKitId, cartId: cart.id } });
  if (!line) throw new NotFoundError("Kit not found in cart");
  await prisma.cartKit.delete({ where: { id: line.id } });
  return getCart(userId);
};
