import type { Request, Response, NextFunction } from 'express';
import * as orderService from '@services/order.service.js';
import { sendSuccess, sendCreated } from '@utils/response.js';
import { getStringParam } from '@utils/request.js';

// ============================================
// ORDER CONTROLLERS
// ============================================

/**
 * Create order from cart
 */
export const createOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const order = await orderService.createOrder(userId, req.body);
    sendCreated(res, order, 'Order created successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * Get user's orders
 */
export const getUserOrders = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const result = await orderService.getUserOrders(userId, req.query as any);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get all orders (admin only)
 */
export const getAllOrders = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await orderService.getAllOrders(req.query as any);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

/**
 * Get order by ID
 */
export const getOrderById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, 'order ID');
    const userId = req.user!.id;
    const isAdmin = req.user!.role === 'ADMIN';
    const order = await orderService.getOrderById(orderId, userId, isAdmin);
    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
};

/**
 * Update order status (admin only)
 */
export const updateOrderStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, 'order ID');
    const order = await orderService.updateOrderStatus(orderId, req.body);
    sendSuccess(res, order, 'Order status updated successfully');
  } catch (error) {
    next(error);
  }
};

/**
 * Cancel order
 */
export const cancelOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, 'order ID');
    const userId = req.user!.id;
    const isAdmin = req.user!.role === 'ADMIN';
    const order = await orderService.cancelOrder(orderId, userId, req.body, isAdmin);
    sendSuccess(res, order, 'Order cancelled successfully');
  } catch (error) {
    next(error);
  }
};
