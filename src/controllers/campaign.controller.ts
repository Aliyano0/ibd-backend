import type { Request, Response, NextFunction } from "express";
import { getProductsOptimized } from "@services/product.service.optimized.js";
import * as campaignService from "@services/campaign.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import { BadRequestError } from "@utils/errors.js";
import type {
  CreateCampaignData,
  UpdateCampaignData,
  SwitchCampaignData,
  CopyCampaignData,
} from "@validators/campaign.validator.js";

/**
 * Campaign controllers (spec 057 §8).
 * Admin only: create, edit, switch, archive and copy campaigns.
 * Public: live campaigns, campaign by slug.
 */

// ───────────────────────── Admin ─────────────────────────

export const listCampaigns = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const campaigns = await campaignService.listCampaignsForAdmin();
    sendSuccess(res, { campaigns });
  } catch (error) {
    next(error);
  }
};

export const getCampaign = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "campaign ID");
    const campaign = await campaignService.getCampaignForAdmin(id);
    sendSuccess(res, { campaign });
  } catch (error) {
    next(error);
  }
};

export const createCampaign = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const campaign = await campaignService.createCampaign(req.body as CreateCampaignData);
    sendCreated(res, { campaign }, "Campaign created");
  } catch (error) {
    next(error);
  }
};

export const updateCampaign = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "campaign ID");
    const campaign = await campaignService.updateCampaign(id, req.body as UpdateCampaignData);
    sendSuccess(res, { campaign }, "Campaign updated");
  } catch (error) {
    next(error);
  }
};

export const toggleCampaign = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "campaign ID");
    const { isActive } = req.body as SwitchCampaignData;
    const campaign = await campaignService.switchCampaign(id, isActive);
    sendSuccess(res, { campaign }, `Campaign ${isActive ? "activated" : "deactivated"}`);
  } catch (error) {
    next(error);
  }
};

export const archiveCampaign = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "campaign ID");
    await campaignService.archiveCampaign(id);
    sendSuccess(res, null, "Campaign archived");
  } catch (error) {
    next(error);
  }
};

export const copyCampaign = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "campaign ID");
    const body = req.body as CopyCampaignData;
    const campaign = await campaignService.copyCampaign(id, body.name, body.slug);
    sendCreated(res, { campaign }, "Campaign copied");
  } catch (error) {
    next(error);
  }
};

/**
 * Upload a campaign hero image to Cloudinary and return its address (spec 054 FE 3). The campaign form stores the
 * address like any other `heroImage`; nothing is saved on the campaign here. Admin only (the router is).
 */
export const uploadCampaignHero = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.file) {
      throw new BadRequestError("No image provided. Choose a JPEG, PNG or WebP file.");
    }
    const { UploadService } = await import("@services/upload.service.js");
    // 2400px wide is enough for a full-width hero on a large screen; no AI analysis is needed for it.
    const result = await UploadService.uploadImage(req.file, "campaigns", false, 2400);
    sendCreated(
      res,
      { url: result.url, width: result.width, height: result.height },
      "Image uploaded",
    );
  } catch (error) {
    next(error);
  }
};

// ───────────────────────── Public ─────────────────────────

export const listPublicCampaigns = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const campaigns = await campaignService.listCampaignsPublic();
    sendSuccess(res, { campaigns });
  } catch (error) {
    next(error);
  }
};

export const listPublicCampaignSlugs = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const campaigns = await campaignService.listCampaignSlugsPublic();
    sendSuccess(res, { campaigns });
  } catch (error) {
    next(error);
  }
};

/** A live campaign's sale products, priced like every other list (spec 054 FE 3). */
export const getPublicCampaignProducts = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const slug = getStringParam(req.params.slug, "campaign slug");
    const scope = await campaignService.getCampaignProductScope(slug);
    const query = req.query as Record<string, string | undefined>;
    const limit = Math.min(Math.max(parseInt(query.limit ?? "", 10) || 24, 1), 48);
    const page = Math.max(parseInt(query.page ?? "", 10) || 1, 1);
    if (!scope) {
      sendSuccess(res, {
        products: [],
        pagination: { total: 0, page, limit, totalPages: 0 },
      });
      return;
    }
    const sortBy = ["price_asc", "price_desc", "newest"].includes(query.sortBy ?? "")
      ? query.sortBy
      : undefined;
    const result = await getProductsOptimized(
      { page: String(page), limit: String(limit), ...(sortBy ? { sortBy } : {}) } as never,
      scope,
    );
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

export const getPublicCampaignBySlug = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const slug = getStringParam(req.params.slug, "campaign slug");
    const campaign = await campaignService.getCampaignBySlug(slug);
    sendSuccess(res, { campaign });
  } catch (error) {
    next(error);
  }
};
