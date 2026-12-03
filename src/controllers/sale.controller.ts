import type { Request, Response, NextFunction } from "express";
import * as saleService from "@services/sale.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import type {
  CreateSaleData,
  UpdateSaleData,
  SwitchSaleData,
  CopySaleData,
} from "@validators/sale.validator.js";

/**
 * Sale controllers (spec 057 §8).
 * Admin only: create, edit, switch, archive, copy and preview sales.
 * Public: live sales.
 */

// ───────────────────────── Admin ─────────────────────────

export const listSales = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const sales = await saleService.listSalesForAdmin();
    sendSuccess(res, { sales });
  } catch (error) {
    next(error);
  }
};

export const getSale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "sale ID");
    const sale = await saleService.getSaleForAdmin(id);
    sendSuccess(res, { sale });
  } catch (error) {
    next(error);
  }
};

export const createSale = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const sale = await saleService.createSale(req.body as CreateSaleData);
    sendCreated(res, { sale }, "Sale created");
  } catch (error) {
    next(error);
  }
};

export const previewSale = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const preview = await saleService.previewSale(req.body as CreateSaleData);
    sendSuccess(res, { preview }, "Sale preview");
  } catch (error) {
    next(error);
  }
};

export const updateSale = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "sale ID");
    const sale = await saleService.updateSale(id, req.body as UpdateSaleData);
    sendSuccess(res, { sale }, "Sale updated");
  } catch (error) {
    next(error);
  }
};

export const toggleSale = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "sale ID");
    const { isActive } = req.body as SwitchSaleData;
    const sale = await saleService.switchSale(id, isActive);
    sendSuccess(res, { sale }, `Sale ${isActive ? "activated" : "deactivated"}`);
  } catch (error) {
    next(error);
  }
};

export const archiveSale = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "sale ID");
    await saleService.archiveSale(id);
    sendSuccess(res, null, "Sale archived");
  } catch (error) {
    next(error);
  }
};

export const copySale = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "sale ID");
    const body = req.body as CopySaleData;
    const sale = await saleService.copySale(id, body.name);
    sendCreated(res, { sale }, "Sale copied");
  } catch (error) {
    next(error);
  }
};

// ───────────────────────── Public ─────────────────────────

export const listPublicSales = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const sales = await saleService.listSalesPublic();
    sendSuccess(res, { sales });
  } catch (error) {
    next(error);
  }
};
