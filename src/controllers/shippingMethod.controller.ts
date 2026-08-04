import type { Request, Response, NextFunction } from 'express';
import * as shippingMethodService from '@services/shippingMethod.service.js';
import { sendSuccess } from '@utils/response.js';

// ============================================
// SHIPPING METHOD CONTROLLERS
// ============================================

/**
 * Get active shipping methods (public endpoint)
 */
export const getActiveShippingMethods = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const shippingMethods = await shippingMethodService.getActiveShippingMethods();
    sendSuccess(res, { shippingMethods });
  } catch (error) {
    next(error);
  }
};

/**
 * Get all shipping methods (admin only)
 */
export const getAllShippingMethods = async (
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const shippingMethods = await shippingMethodService.getAllShippingMethods();
    sendSuccess(res, { shippingMethods });
  } catch (error) {
    next(error);
  }
};

/**
 * Get shipping method by ID
 */
export const getShippingMethodById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) {
      throw new Error('Shipping method ID is required');
    }
    const shippingMethod = await shippingMethodService.getShippingMethodById(id);
    sendSuccess(res, shippingMethod);
  } catch (error) {
    next(error);
  }
};
