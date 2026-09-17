import type { Request, Response, NextFunction } from 'express';
import * as orderService from '@services/order.service.js';
import { sendSuccess, sendCreated } from '@utils/response.js';
import { getStringParam } from '@utils/request.js';
import { orderQuerySchema } from '@validators/order.validator.js';
import logger from '@utils/logger.js';

// ============================================
// ORDER CONTROLLERS
// ============================================

/**
 * Create order from cart (authenticated) or request body (guest)
 */
export const createOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Honeypot validation - must be first
    if (req.body._honeypot) {
      logger.warn('[Security] Honeypot triggered', {
        ip: req.ip,
        userAgent: req.get('user-agent'),
        honeypotValue: req.body._honeypot,
      });
      res.status(400).json({
        success: false,
        message: 'Invalid submission',
      });
      return;
    }

    // Remove honeypot from body
    delete req.body._honeypot;

    // Get userId if authenticated (optional for guest)
    const userId = req.user?.id;

    const order = await orderService.createOrder(req.body, userId);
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

    // Parse and validate query parameters
    const query = orderQuerySchema.parse(req.query);

    const result = await orderService.getUserOrders(userId, query);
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
    // Parse and validate query parameters
    const query = orderQuerySchema.parse(req.query);

    const result = await orderService.getAllOrders(query);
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
 * Update payment status manually (admin only) — mark COD payment collected.
 */
export const updateOrderPaymentStatus = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, 'order ID');
    const order = await orderService.updateOrderPaymentStatus(orderId, req.body);
    sendSuccess(res, order, 'Payment status updated successfully');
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

/**
 * Track guest order by email and order number
 */
export const trackGuestOrder = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const { email, orderNumber } = req.body;
    const order = await orderService.trackGuestOrder(email, orderNumber);
    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
};
