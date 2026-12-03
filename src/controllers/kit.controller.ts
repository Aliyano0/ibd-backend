import type { Request, Response, NextFunction } from "express";
import * as service from "@services/kit.service.js";
import { sendSuccess, sendCreated } from "@utils/response.js";
import { BadRequestError } from "@utils/errors.js";
import { getStringParam } from "@utils/request.js";
import type {
  CreateKitData,
  UpdateKitData,
  SwitchKitData,
  CopyKitData,
} from "@validators/kit.validator.js";

/** Kit controllers (spec 057 §8). Admin: create, edit, switch, archive, copy, preview. Public: live kits. */

// ───────────────────────── Admin ─────────────────────────

export const listKits = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendSuccess(res, { kits: await service.listKitsForAdmin() });
  } catch (error) {
    next(error);
  }
};

/**
 * Upload one kit image to Cloudinary and return its address (spec 054 FE 5). The kit form puts the address in the
 * kit's `images` list; nothing is saved on a kit here. Admin only (the router is).
 */
export const uploadKitImage = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if (!req.file) {
      throw new BadRequestError("No image provided. Choose a JPEG, PNG or WebP file.");
    }
    const { UploadService } = await import("@services/upload.service.js");
    // Product-photo size (1200px), no AI analysis: a kit picture is shown in a grid and on a kit page.
    const result = await UploadService.uploadImage(req.file, "kits", false, 1200);
    sendCreated(
      res,
      { url: result.url, width: result.width, height: result.height },
      "Image uploaded",
    );
  } catch (error) {
    next(error);
  }
};

export const getKit = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "kit ID");
    sendSuccess(res, { kit: await service.getKitForAdmin(id) });
  } catch (error) {
    next(error);
  }
};

export const createKit = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    sendCreated(res, { kit: await service.createKit(req.body as CreateKitData) }, "Kit created");
  } catch (error) {
    next(error);
  }
};

export const previewKit = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(
      res,
      { preview: await service.previewKit(req.body as CreateKitData) },
      "Kit preview",
    );
  } catch (error) {
    next(error);
  }
};

export const updateKit = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "kit ID");
    sendSuccess(
      res,
      { kit: await service.updateKit(id, req.body as UpdateKitData) },
      "Kit updated",
    );
  } catch (error) {
    next(error);
  }
};

export const toggleKit = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "kit ID");
    const { isActive } = req.body as SwitchKitData;
    sendSuccess(
      res,
      { kit: await service.switchKit(id, isActive) },
      `Kit ${isActive ? "activated" : "deactivated"}`,
    );
  } catch (error) {
    next(error);
  }
};

export const archiveKit = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "kit ID");
    await service.archiveKit(id);
    sendSuccess(res, null, "Kit archived");
  } catch (error) {
    next(error);
  }
};

export const copyKit = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "kit ID");
    const body = req.body as CopyKitData;
    sendCreated(res, { kit: await service.copyKit(id, body.name, body.slug) }, "Kit copied");
  } catch (error) {
    next(error);
  }
};

// ───────────────────────── Public ─────────────────────────

export const listPublicKits = async (
  _req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    sendSuccess(res, { kits: await service.listKitsPublic() });
  } catch (error) {
    next(error);
  }
};

export const getPublicKitBySlug = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const slug = getStringParam(req.params.slug, "kit slug");
    sendSuccess(res, { kit: await service.getKitBySlugPublic(slug) });
  } catch (error) {
    next(error);
  }
};
