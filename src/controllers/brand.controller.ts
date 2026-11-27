import type { Request, Response, NextFunction } from "express";
import * as brandService from "@services/brand.service.js";
import { sendSuccess } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import type {
  CreateBrandData,
  ReorderBrandsData,
  UpdateBrandData,
} from "@validators/brand.validator.js";

export const listBrandOptions = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // `validateQuery` has checked these; it leaves them as the raw strings.
    const brands = await brandService.listBrandOptions(req.query);
    sendSuccess(res, { brands });
  } catch (error) {
    next(error);
  }
};

export const listBrandsForAdmin = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(res, { brands: await brandService.listBrandsForAdmin() });
  } catch (error) {
    next(error);
  }
};

export const createBrand = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const brand = await brandService.createBrand(req.body as CreateBrandData);
    sendSuccess(res, brand, "Brand created successfully", 201);
  } catch (error) {
    next(error);
  }
};

export const updateBrand = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "brand ID");
    const brand = await brandService.updateBrand(id, req.body as UpdateBrandData);
    sendSuccess(res, brand, "Brand updated successfully");
  } catch (error) {
    next(error);
  }
};

export const removeBrand = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "brand ID");
    const brand = await brandService.hideBrand(id);
    sendSuccess(res, brand, "Brand hidden. Its products keep the link, and you can restore it.");
  } catch (error) {
    next(error);
  }
};

export const reorderBrands = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    await brandService.reorderBrands(req.body as ReorderBrandsData);
    sendSuccess(res, null, "Brand order saved");
  } catch (error) {
    next(error);
  }
};
