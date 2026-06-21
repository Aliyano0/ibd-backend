import { Router } from 'express';
import * as userController from '@controllers/user.controller.js';
import { authenticate } from '@middleware/auth.middleware.js';
import { validateBody } from '@middleware/validate.middleware.js';
import {
  updateProfileSchema,
  updatePasswordSchema,
  createAddressSchema,
  updateAddressSchema,
} from '@validators/user.validator.js';

const router = Router();

// ============================================
// USER PROFILE ROUTES (All require authentication)
// ============================================

// Get user profile
router.get('/profile', authenticate, userController.getUserProfile);

// Update user profile
router.put(
  '/profile',
  authenticate,
  validateBody(updateProfileSchema),
  userController.updateUserProfile
);

// Change password
router.put(
  '/password',
  authenticate,
  validateBody(updatePasswordSchema),
  userController.updatePassword
);

// ============================================
// ADDRESS ROUTES (All require authentication)
// ============================================

// Get all user addresses
router.get('/addresses', authenticate, userController.getUserAddresses);

// Get single address
router.get('/addresses/:addressId', authenticate, userController.getAddressById);

// Create new address
router.post(
  '/addresses',
  authenticate,
  validateBody(createAddressSchema),
  userController.createAddress
);

// Update address
router.put(
  '/addresses/:addressId',
  authenticate,
  validateBody(updateAddressSchema),
  userController.updateAddress
);

// Delete address
router.delete('/addresses/:addressId', authenticate, userController.deleteAddress);

export default router;
