import { Router } from "express";
import * as inquiryController from "@controllers/inquiry.controller.js";
import { validateBody } from "@middleware/validate.middleware.js";
import { optionalCsrfProtection } from "@middleware/csrf.middleware.js";
import { inquiryLimiter, inquiryDailyLimiter } from "@middleware/rateLimiter.js";
import { createInquirySchema } from "@validators/inquiry.validator.js";

const router = Router();

/**
 * @route   POST /api/v1/inquiries
 * @desc    Submit a bulk-order or school-list inquiry (spec 045)
 * @access  Public — guests are the target users, so it is rate limited and CSRF protected
 */
router.post(
  "/",
  inquiryLimiter,
  inquiryDailyLimiter,
  optionalCsrfProtection, // enforced for unauthenticated callers, same as guest orders
  validateBody(createInquirySchema),
  inquiryController.createInquiry,
);

export default router;
