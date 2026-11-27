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
import { variantRequiredError } from "./variant-selection.js";

// ============================================
// CART SERVICES
// ============================================

/**
 * Get or create cart for user
 */
export const getOrCreateCart = async (userId: string) => {
  let cart = await prisma.cart.findUnique({
    where: { userId },
    include: {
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
              images: {
                take: 1,
                orderBy: { displayOrder: "asc" },
              },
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
    },
  });

  if (!cart) {
    cart = await prisma.cart.create({
      data: { userId },
      include: {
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
                images: {
                  take: 1,
                  orderBy: { displayOrder: "asc" },
                },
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
      },
    });
  }

  return cart;
};

/**
 * Get cart with calculated totals
 */
export const getCart = async (userId: string) => {
  const cart = await getOrCreateCart(userId);
  const wrapCtx = await getGiftWrapContext();

  // Calculate cart totals
  let subtotal = 0;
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
            images: {
              take: 1,
              orderBy: { displayOrder: "asc" },
            },
          },
        });

        if (variant) {
          price = Number(variant.price);
        }
      }

      const itemTotal = price * item.quantity;
      subtotal += itemTotal;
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

  return {
    cart: {
      id: cart.id,
      userId: cart.userId,
      createdAt: cart.createdAt,
      updatedAt: cart.updatedAt,
    },
    items: itemsWithVariants,
    summary: {
      subtotal,
      totalItems,
      giftWrapTotal,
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

  // Check stock availability
  if (product.stockQuantity < data.quantity) {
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

  // Get or create cart
  const cart = await getOrCreateCart(userId);

  // Check if item already exists in cart
  const existingItem = await prisma.cartItem.findFirst({
    where: {
      cartId: cart.id,
      productId: data.productId,
      variantId: data.variantId || null,
    },
  });

  if (existingItem) {
    // Update quantity if item already exists
    const newQuantity = existingItem.quantity + data.quantity;

    // Check stock for new quantity
    if (data.variantId) {
      const variant = await prisma.productVariant.findUnique({
        where: { id: data.variantId },
      });
      if (variant && variant.stockQuantity < newQuantity) {
        throw new BadRequestError(
          `Cannot add ${data.quantity} more. Only ${variant.stockQuantity - existingItem.quantity} additional items available`,
        );
      }
    } else {
      if (product.stockQuantity < newQuantity) {
        throw new BadRequestError(
          `Cannot add ${data.quantity} more. Only ${product.stockQuantity - existingItem.quantity} additional items available`,
        );
      }
    }

    await prisma.cartItem.update({
      where: { id: existingItem.id },
      data: {
        quantity: newQuantity,
        // Asking for wrap on a line that already exists wraps the line (one fee); not asking leaves it as it was
        ...(wantsWrap && { giftWrap: true, giftMessage: data.giftMessage ?? null }),
      },
    });
  } else {
    // Add new item to cart
    await prisma.cartItem.create({
      data: {
        cartId: cart.id,
        productId: data.productId,
        variantId: data.variantId || null,
        quantity: data.quantity,
        giftWrap: wantsWrap,
        giftMessage: wantsWrap ? (data.giftMessage ?? null) : null,
      },
    });
  }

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
        select: { items: true },
      },
    },
  });

  return {
    count: cart?._count.items || 0,
  };
};
