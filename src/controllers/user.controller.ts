import type { Request, Response, NextFunction } from "express";
import * as userService from "@services/user.service.js";
import * as draftOrderService from "@services/draft-order.service.js";
import * as wishlistService from "@services/wishlist.service.js";
import { sendSuccess } from "@utils/response.js";
import { getStringParam } from "@utils/request.js";
import type {
  AddWishlistItemInput,
  CreateAddressInput,
  MergeWishlistInput,
  UpdateAddressInput,
  UpdatePasswordInput,
  UpdateProfileInput,
} from "@validators/user.validator.js";

// ============================================
// USER PROFILE CONTROLLERS
// ============================================

/**
 * Get current user profile
 */
export const getUserProfile = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const profile = await userService.getUserProfile(userId);
    sendSuccess(res, profile);
  } catch (error) {
    next(error);
  }
};

/**
 * Update user profile
 */
export const updateUserProfile = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const updatedProfile = await userService.updateUserProfile(
      userId,
      req.body as UpdateProfileInput,
    );
    sendSuccess(res, updatedProfile, "Profile updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Change user password
 */
export const updatePassword = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const { currentPassword, newPassword } = req.body as UpdatePasswordInput;
    const result = await userService.updatePassword(userId, currentPassword, newPassword);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

// ============================================
// ADDRESS CONTROLLERS
// ============================================

/**
 * Get all user addresses
 */
export const getUserAddresses = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const addresses = await userService.getUserAddresses(userId);
    sendSuccess(res, addresses);
  } catch (error) {
    next(error);
  }
};

/**
 * Get single address by ID
 */
export const getAddressById = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const addressId = getStringParam(req.params.addressId, "address ID");
    const address = await userService.getAddressById(addressId, userId);
    sendSuccess(res, address);
  } catch (error) {
    next(error);
  }
};

/**
 * Create new address
 */
export const createAddress = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const address = await userService.createAddress(userId, req.body as CreateAddressInput);
    sendSuccess(res, address, "Address created successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Update address
 */
export const updateAddress = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const addressId = getStringParam(req.params.addressId, "address ID");
    const updatedAddress = await userService.updateAddress(
      addressId,
      userId,
      req.body as UpdateAddressInput,
    );
    sendSuccess(res, updatedAddress, "Address updated successfully");
  } catch (error) {
    next(error);
  }
};

/**
 * Delete address
 */
export const deleteAddress = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const addressId = getStringParam(req.params.addressId, "address ID");
    const result = await userService.deleteAddress(addressId, userId);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};

// ============================================
// DRAFT RECOVERY CONTROLLERS (Spec 040 §3)
// ============================================

/**
 * Active draft summary for the "Continue your checkout" card.
 * 204 when there is no active draft; deliberately side-effect-free (no token
 * rotation), so opening the account area cannot invalidate an emailed resume link.
 */
export const getMyDraft = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const summary = await draftOrderService.getActiveDraftSummary(userId);

    // 200 with `data: null` rather than 204: the frontend's apiClient throws
    // INVALID_RESPONSE on an empty body, and the standard envelope keeps the
    // "no draft" case indistinguishable from every other success.
    if (!summary) {
      sendSuccess(res, null, "No active draft checkout");
      return;
    }

    sendSuccess(res, summary);
  } catch (error) {
    next(error);
  }
};

/**
 * Mint a fresh resume token so the account area can send the customer to
 * `/checkout?resume=<token>`. Rotates the stored hash; 404 when no active draft.
 */
export const resumeMyDraft = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const result = await draftOrderService.rotateDraftResumeToken(userId);
    sendSuccess(res, result, "Resume link ready");
  } catch (error) {
    next(error);
  }
};

/**
 * Discard the active draft (customer chose "Discard"). 404 when there is nothing
 * to discard.
 */
export const discardMyDraft = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const result = await draftOrderService.discardActiveDraft(userId);
    sendSuccess(res, result, "Draft discarded");
  } catch (error) {
    next(error);
  }
};

// ============================================
// WISHLIST CONTROLLERS (Spec 040 §4) — authenticated only
// ============================================

/**
 * The customer's server-side wishlist (newest first, joined with product data).
 */
export const getWishlist = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const items = await wishlistService.getWishlist(userId);
    sendSuccess(res, { items });
  } catch (error) {
    next(error);
  }
};

/**
 * Add a product. Idempotent — re-adding an existing product succeeds, so the
 * client's toggle and the login-time merge never have to special-case duplicates.
 */
export const addWishlistItem = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const item = await wishlistService.addToWishlist(
      userId,
      (req.body as AddWishlistItemInput).productId,
    );
    sendSuccess(res, item, "Saved to your wishlist");
  } catch (error) {
    next(error);
  }
};

export const removeWishlistItem = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const productId = getStringParam(req.params.productId, "product ID");
    await wishlistService.removeFromWishlist(userId, productId);
    sendSuccess(res, { productId }, "Removed from your wishlist");
  } catch (error) {
    next(error);
  }
};

/**
 * Merge a guest's local wishlist into the account (called once on login).
 * Skips unknown/inactive products instead of failing, and is idempotent.
 */
export const mergeWishlist = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = req.user!.id;
    const result = await wishlistService.mergeWishlist(
      userId,
      (req.body as MergeWishlistInput).productIds,
    );
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
};
