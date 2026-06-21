import { Router } from 'express';
import * as cartController from '@controllers/cart.controller.js';
import { authenticate } from '@middleware/auth.middleware.js';
import { validateBody } from '@middleware/validate.middleware.js';
import { addToCartSchema, updateCartItemSchema } from '@validators/cart.validator.js';

const router = Router();

// ============================================
// CART ROUTES (All require authentication)
// ============================================

// Get user's cart
router.get('/cart', authenticate, cartController.getCart);

// Add item to cart
router.post('/cart/items', authenticate, validateBody(addToCartSchema), cartController.addToCart);

// Update cart item quantity
router.put(
  '/cart/items/:cartItemId',
  authenticate,
  validateBody(updateCartItemSchema),
  cartController.updateCartItem,
);

// Remove item from cart
router.delete('/cart/items/:cartItemId', authenticate, cartController.removeFromCart);

// Clear cart
router.delete('/cart', authenticate, cartController.clearCart);

// Get cart item count
router.get('/cart/count', authenticate, cartController.getCartItemCount);

export default router;
