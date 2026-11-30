import { Router } from "express";
import * as userController from "@controllers/user.controller.js";
import { authenticate } from "@middleware/auth.middleware.js";
import { validateBody } from "@middleware/validate.middleware.js";
import { changePasswordLimiter } from "@middleware/rateLimiter.js";
import {
  updateProfileSchema,
  updatePasswordSchema,
  createAddressSchema,
  updateAddressSchema,
  addWishlistItemSchema,
  mergeWishlistSchema,
} from "@validators/user.validator.js";

const router = Router();

// ============================================
// USER PROFILE ROUTES (All require authentication)
// ============================================

// Get user profile
router.get("/profile", authenticate, userController.getUserProfile);

// Update user profile
router.put(
  "/profile",
  authenticate,
  validateBody(updateProfileSchema),
  userController.updateUserProfile,
);

// Change password
router.put(
  "/password",
  authenticate,
  changePasswordLimiter,
  validateBody(updatePasswordSchema),
  userController.updatePassword,
);

// ============================================
// DRAFT RECOVERY ROUTES (Spec 040 §3) — all require authentication
// ============================================

// Active draft summary for the "Continue your checkout" card.
// Returns 200 with `data: null` when there is no active draft (not 204 — the
// frontend's apiClient throws INVALID_RESPONSE on an empty body). Side-effect-free:
// never rotates the resume token.
router.get("/me/draft", authenticate, userController.getMyDraft);

// Mint a fresh resume token (rotates the stored hash) for /checkout?resume=…
router.post("/me/draft/resume", authenticate, userController.resumeMyDraft);

// Discard the active draft.
router.delete("/me/draft", authenticate, userController.discardMyDraft);

// ============================================
// ADDRESS ROUTES (All require authentication)
// ============================================

// Get all user addresses
router.get("/addresses", authenticate, userController.getUserAddresses);

// Get single address
router.get("/addresses/:addressId", authenticate, userController.getAddressById);

// Create new address
router.post(
  "/addresses",
  authenticate,
  validateBody(createAddressSchema),
  userController.createAddress,
);

// Update address
router.put(
  "/addresses/:addressId",
  authenticate,
  validateBody(updateAddressSchema),
  userController.updateAddress,
);

// Delete address
router.delete("/addresses/:addressId", authenticate, userController.deleteAddress);

// ============================================
// WISHLIST ROUTES (Spec 040 §4) — all require authentication
// ============================================
// Guests keep their wishlist in localStorage and never reach these endpoints.

router.get("/me/wishlist", authenticate, userController.getWishlist);

// Idempotent add — re-adding an existing product succeeds (toggle-friendly)
router.post(
  "/me/wishlist",
  authenticate,
  validateBody(addWishlistItemSchema),
  userController.addWishlistItem,
);

// One-time local → server merge on login; skips unknown/inactive products
router.post(
  "/me/wishlist/merge",
  authenticate,
  validateBody(mergeWishlistSchema),
  userController.mergeWishlist,
);

router.delete("/me/wishlist/:productId", authenticate, userController.removeWishlistItem);

export default router;
