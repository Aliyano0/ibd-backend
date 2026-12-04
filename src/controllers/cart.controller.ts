import type { Request, Response, NextFunction } from "express";
import type { AddToCartData, UpdateCartItemData } from "@validators/cart.validator.js";
import * as cartService from "@services/cart.service.js";
import { sendSuccess } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import type { AddKitToCartData, UpdateCartKitData } from "@validators/cart.validator.js";

// ============================================
// CART CONTROLLERS
// ============================================

/**
 * Get user's cart
 */
export const getCart = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.id;
    const cart = await cartService.getCart(userId);
    sendSuccess(res, cart);
  } catch (error) {
    next(error);
  }
};

/**
 * Add item to cart
 */
export const addToCart = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.id;
    const cart = await cartService.addToCart(userId, req.body as AddToCartData);
    sendSuccess(res, cart, "Item added to cart successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Update cart item quantity
 */
export const updateCartItem = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const cartItemId = getStringParam(req.params.cartItemId, "cart item ID");
    const cart = await cartService.updateCartItem(
      userId,
      cartItemId,
      req.body as UpdateCartItemData,
    );
    sendSuccess(res, cart, "Cart item updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Remove item from cart
 */
export const removeFromCart = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const cartItemId = getStringParam(req.params.cartItemId, "cart item ID");
    const cart = await cartService.removeFromCart(userId, cartItemId);
    sendSuccess(res, cart, "Item removed from cart successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Clear cart (remove all items)
 */
export const clearCart = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const userId = req.user!.id;
    const result = await cartService.clearCart(userId);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get cart item count
 */
export const getCartItemCount = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const result = await cartService.getCartItemCount(userId);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Add a kit to the cart (spec 057 §6)
 */
export const addKitToCart = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const cart = await cartService.addKitToCart(req.user!.id, req.body as AddKitToCartData);
    sendSuccess(res, cart, "Kit added to cart successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Change a kit line's quantity
 */
export const updateCartKit = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const cartKitId = getStringParam(req.params.cartKitId, "cart kit ID");
    const cart = await cartService.updateCartKit(
      req.user!.id,
      cartKitId,
      (req.body as UpdateCartKitData).quantity,
    );
    sendSuccess(res, cart, "Kit updated");
  } catch (error) {
    next(error);
  }
};

/**
 * Remove a kit line from the cart
 */
export const removeKitFromCart = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const cartKitId = getStringParam(req.params.cartKitId, "cart kit ID");
    const cart = await cartService.removeKitFromCart(req.user!.id, cartKitId);
    sendSuccess(res, cart, "Kit removed from cart successfully");
  } catch (error) {
    next(error);
  }
};
