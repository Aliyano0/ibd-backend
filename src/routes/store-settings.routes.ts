import { Router } from 'express';
import * as controller from '@controllers/store-settings.controller.js';

const router = Router();

/**
 * @route   GET /api/v1/store-settings
 * @desc    Which optional features are switched on, plus the gift-wrap fee (spec 047)
 * @access  Public (no personal data; cached for 30 s)
 */
router.get('/', controller.getPublicSettings);

export default router;
