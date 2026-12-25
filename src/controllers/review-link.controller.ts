import type { Request, Response, NextFunction } from "express";
import * as reviewLinkService from "@services/review-link.service.js";
import { sendCreated, sendSuccess } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import { reviewLinkQuerySchema, type CreateQuickLinkData } from "@validators/review.validator.js";

/**
 * Review links made by staff (spec 072 §5). The two answers that carry a finished link are the only place it ever
 * appears: they must not be stored on the way.
 */

export const createOrderLink = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    const link = await reviewLinkService.createOrderReviewLink(orderId, req.user!.id);
    res.set("Cache-Control", "no-store");
    sendCreated(res, link, "Review link created");
  } catch (error) {
    next(error);
  }
};

export const getOrderLink = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const orderId = getStringParam(req.params.orderId, "order ID");
    sendSuccess(res, await reviewLinkService.getOrderReviewLink(orderId));
  } catch (error) {
    next(error);
  }
};

export const createQuickLink = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const link = await reviewLinkService.createQuickReviewLink(
      req.body as CreateQuickLinkData,
      req.user!.id,
    );
    res.set("Cache-Control", "no-store");
    sendCreated(res, link, "Review link created");
  } catch (error) {
    next(error);
  }
};

export const listLinks = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    // validateQuery checks but passes on raw strings
    const query = reviewLinkQuerySchema.parse(req.query);
    sendSuccess(res, await reviewLinkService.listReviewLinks(query));
  } catch (error) {
    next(error);
  }
};

export const cancelLink = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const id = getStringParam(req.params.id, "link ID");
    await reviewLinkService.cancelReviewLink(id, { isAdmin: req.user!.role === "ADMIN" });
    sendSuccess(res, null, "Review link cancelled");
  } catch (error) {
    next(error);
  }
};
