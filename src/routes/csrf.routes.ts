import { Router } from "express";
import { provideCsrfToken } from "@middleware/csrf.middleware.js";

const router = Router();

// ============================================
// CSRF TOKEN ROUTE
// ============================================

/**
 * GET /api/v1/csrf-token
 * Provides CSRF token for frontend
 */
router.get("/csrf-token", provideCsrfToken);

export default router;
