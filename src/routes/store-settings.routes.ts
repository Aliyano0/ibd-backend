import { Router } from "express";
import * as controller from "@controllers/store-settings.controller.js";
import { cachePublicResponse } from "@utils/public-cache.js";

const router = Router();

/**
 * @route   GET /api/v1/store-settings
 * @desc    Which optional features are switched on, plus the gift-wrap fee (spec 047)
 * @access  Public (no personal data). Served from the public cache (spec 050); a save in
 *          Admin → Features clears it, so the change shows on the next request.
 */
router.get("/", cachePublicResponse(), controller.getPublicSettings);

export default router;
