import type { Request, Response, NextFunction } from 'express';
import * as cartService from '@services/cart.service.js';
import { sendSuccess } from '@utils/response.js';
import { getStringParam } from '@utils/request.js';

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
export const addToCart = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const cart = await cartService.addToCart(userId, req.body);
    sendSuccess(res, cart, 'Item added to cart successfully');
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
    const cartItemId = getStringParam(req.params.cartItemId, 'cart item ID');
    const cart = await cartService.updateCartItem(userId, cartItemId, req.body);
    sendSuccess(res, cart, 'Cart item updated successfully');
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
    const cartItemId = getStringParam(req.params.cartItemId, 'cart item ID');
    const cart = await cartService.removeFromCart(userId, cartItemId);
    sendSuccess(res, cart, 'Item removed from cart successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * Clear cart (remove all items)
 */
export const clearCart = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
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
