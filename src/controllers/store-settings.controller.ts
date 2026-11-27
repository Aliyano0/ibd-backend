import type { Request, Response, NextFunction } from "express";
import * as storeSettings from "@services/store-settings.service.js";
import { sendSuccess } from "@utils/response.js";
import { UnauthorizedError } from "@utils/errors.js";

/** Public: which optional features are on, and the numbers the storefront must display (spec 047). */
export const getPublicSettings = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    // Short public cache: a switch flipped in the admin screen reaches shoppers within a minute.
    res.set("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
    sendSuccess(res, await storeSettings.getPublicStoreSettings());
  } catch (error) {
    next(error);
  }
};

export const listFeatures = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(res, { features: await storeSettings.listFeaturesForAdmin() });
  } catch (error) {
    next(error);
  }
};

export const updateFeature = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.user) throw new UnauthorizedError("Authentication required");
    const { enabled, settingValue } = req.body as { enabled?: boolean; settingValue?: number };
    const feature = await storeSettings.updateFeature(
      String(req.params["id"]),
      { enabled, settingValue },
      req.user.id,
    );
    sendSuccess(res, { feature }, "Feature updated");
  } catch (error) {
    next(error);
  }
};
