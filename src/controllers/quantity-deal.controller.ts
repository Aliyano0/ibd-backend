import type { Request, Response, NextFunction } from "express";
import * as service from "@services/quantity-deal.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import type {
  CreateQuantityDealData,
  UpdateQuantityDealData,
  SwitchDealData,
  CopyDealData,
} from "@validators/basket-deal.validator.js";

/** Quantity-deal controllers (spec 057 §8). Admin only. */

export const listQuantityDeals = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(res, { quantityDeals: await service.listQuantityDealsForAdmin() });
  } catch (error) {
    next(error);
  }
};

export const getQuantityDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "quantity deal ID");
    sendSuccess(res, { quantityDeal: await service.getQuantityDealForAdmin(id) });
  } catch (error) {
    next(error);
  }
};

export const createQuantityDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const quantityDeal = await service.createQuantityDeal(req.body as CreateQuantityDealData);
    sendCreated(res, { quantityDeal }, "Quantity deal created");
  } catch (error) {
    next(error);
  }
};

export const previewQuantityDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const preview = await service.previewQuantityDeal(req.body as CreateQuantityDealData);
    sendSuccess(res, { preview }, "Quantity deal preview");
  } catch (error) {
    next(error);
  }
};

export const updateQuantityDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "quantity deal ID");
    const quantityDeal = await service.updateQuantityDeal(id, req.body as UpdateQuantityDealData);
    sendSuccess(res, { quantityDeal }, "Quantity deal updated");
  } catch (error) {
    next(error);
  }
};

export const toggleQuantityDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "quantity deal ID");
    const { isActive } = req.body as SwitchDealData;
    const quantityDeal = await service.switchQuantityDeal(id, isActive);
    sendSuccess(res, { quantityDeal }, `Quantity deal ${isActive ? "activated" : "deactivated"}`);
  } catch (error) {
    next(error);
  }
};

export const archiveQuantityDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "quantity deal ID");
    await service.archiveQuantityDeal(id);
    sendSuccess(res, null, "Quantity deal archived");
  } catch (error) {
    next(error);
  }
};

export const copyQuantityDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "quantity deal ID");
    const quantityDeal = await service.copyQuantityDeal(id, (req.body as CopyDealData).name);
    sendCreated(res, { quantityDeal }, "Quantity deal copied");
  } catch (error) {
    next(error);
  }
};
