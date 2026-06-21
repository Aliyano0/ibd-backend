/**
 * Example Routes Template
 * Define API routes and attach middleware + controllers
 */

import { Router } from 'express';
import * as exampleController from '@controllers/example.controller.js';
import { authenticate, authorize } from '@middleware/auth.middleware.js';
import { validateBody, validateQuery, validateParams } from '@middleware/validate.middleware.js';
import {
  createExampleSchema,
  updateExampleSchema,
  queryExampleSchema,
  idParamSchema,
} from '@validators/example.validator.js';

const router = Router();

/**
 * GET /api/v1/example
 * Get all examples (public or authenticated based on requirements)
 */
router.get(
  '/',
  validateQuery(queryExampleSchema),
  exampleController.getExamples,
);

/**
 * GET /api/v1/example/:id
 * Get single example by ID
 */
router.get(
  '/:id',
  validateParams(idParamSchema),
  exampleController.getExampleById,
);

/**
 * POST /api/v1/example
 * Create new example (requires authentication)
 */
router.post(
  '/',
  authenticate,
  validateBody(createExampleSchema),
  exampleController.createExample,
);

/**
 * PUT /api/v1/example/:id
 * Update example (requires authentication)
 */
router.put(
  '/:id',
  authenticate,
  validateParams(idParamSchema),
  validateBody(updateExampleSchema),
  exampleController.updateExample,
);

/**
 * DELETE /api/v1/example/:id
 * Delete example (requires admin role)
 */
router.delete(
  '/:id',
  authenticate,
  authorize('ADMIN'),
  validateParams(idParamSchema),
  exampleController.deleteExample,
);

export default router;
