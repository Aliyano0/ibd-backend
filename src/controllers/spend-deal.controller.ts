import type { Request, Response, NextFunction } from "express";
import * as service from "@services/spend-deal.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import type {
  CreateSpendDealData,
  UpdateSpendDealData,
  SwitchDealData,
  CopyDealData,
} from "@validators/basket-deal.validator.js";

/** Quantity-deal controllers (spec 057 §8). Admin only. */

export const listSpendDeals = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(res, { spendDeals: await service.listSpendDealsForAdmin() });
  } catch (error) {
    next(error);
  }
};

export const getSpendDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "spend and save deal ID");
    sendSuccess(res, { spendDeal: await service.getSpendDealForAdmin(id) });
  } catch (error) {
    next(error);
  }
};

export const createSpendDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const spendDeal = await service.createSpendDeal(req.body as CreateSpendDealData);
    sendCreated(res, { spendDeal }, "Spend and save deal created");
  } catch (error) {
    next(error);
  }
};

export const previewSpendDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const preview = await service.previewSpendDeal(req.body as CreateSpendDealData);
    sendSuccess(res, { preview }, "Spend and save deal preview");
  } catch (error) {
    next(error);
  }
};

export const updateSpendDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "spend and save deal ID");
    const spendDeal = await service.updateSpendDeal(id, req.body as UpdateSpendDealData);
    sendSuccess(res, { spendDeal }, "Spend and save deal updated");
  } catch (error) {
    next(error);
  }
};

export const toggleSpendDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "spend and save deal ID");
    const { isActive } = req.body as SwitchDealData;
    const spendDeal = await service.switchSpendDeal(id, isActive);
    sendSuccess(
      res,
      { spendDeal },
      `Spend and save deal ${isActive ? "activated" : "deactivated"}`,
    );
  } catch (error) {
    next(error);
  }
};

export const archiveSpendDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "spend and save deal ID");
    await service.archiveSpendDeal(id);
    sendSuccess(res, null, "Spend and save deal archived");
  } catch (error) {
    next(error);
  }
};

export const copySpendDeal = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "spend and save deal ID");
    const spendDeal = await service.copySpendDeal(id, (req.body as CopyDealData).name);
    sendCreated(res, { spendDeal }, "Spend and save deal copied");
  } catch (error) {
    next(error);
  }
};

// ───────────────────────── Public ─────────────────────────

export const listPublicSpendDeals = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(res, { spendDeals: await service.listSpendDealsPublic() });
  } catch (error) {
    next(error);
  }
};
