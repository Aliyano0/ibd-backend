import type { Request, Response, NextFunction } from "express";
import type {
  CreateShippingMethodInput,
  UpdateShippingMethodInput,
  UpdateShippingRatesInput,
} from "@validators/shippingMethod.validator.js";
import * as shippingMethodService from "@services/shippingMethod.service.js";
import { sendSuccess } from "@utils/response.js";

// ============================================
// SHIPPING METHOD CONTROLLERS
// ============================================

/**
 * Get active shipping methods (public endpoint)
 */
export const getActiveShippingMethods = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(res, await shippingMethodService.getActiveShippingMethods());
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
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(res, await shippingMethodService.getAllShippingMethods());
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
  next: NextFunction,
): Promise<void> => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) {
      throw new Error("Shipping method ID is required");
    }
    const shippingMethod = await shippingMethodService.getShippingMethodById(id);
    sendSuccess(res, shippingMethod);
  } catch (error) {
    next(error);
  }
};

// ============================================
// ADMIN CRUD CONTROLLERS
// ============================================

/**
 * Create shipping method (admin only)
 */
export const createShippingMethod = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const shippingMethod = await shippingMethodService.createShippingMethod(
      req.body as CreateShippingMethodInput,
    );
    sendSuccess(res, shippingMethod, "Shipping method created successfully", 201);
  } catch (error) {
    next(error);
  }
};

/**
 * Update shipping method (admin only)
 */
export const updateShippingMethod = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) {
      throw new Error("Shipping method ID is required");
    }
    const shippingMethod = await shippingMethodService.updateShippingMethod(
      id,
      req.body as UpdateShippingMethodInput,
    );
    sendSuccess(res, shippingMethod, "Shipping method updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Replace a method's charges outside Karachi (admin only, spec 063)
 */
export const updateShippingRates = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const shippingMethod = await shippingMethodService.updateShippingRates(
      String(req.params.id),
      req.body as UpdateShippingRatesInput,
    );
    sendSuccess(res, shippingMethod, "Delivery charges updated");
  } catch (error) {
    next(error);
  }
};

/**
 * Delete shipping method (admin only)
 */
export const deleteShippingMethod = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    if (!id) {
      throw new Error("Shipping method ID is required");
    }
    const result = await shippingMethodService.deleteShippingMethod(id);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};
