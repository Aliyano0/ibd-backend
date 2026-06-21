import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import userRoutes from './user.routes.js';
import productRoutes from './product.routes.js';
import cartRoutes from './cart.routes.js';
import orderRoutes from './order.routes.js';
import reviewRoutes from './review.routes.js';
import adminRoutes from './admin.routes.js';

const router = Router();

// Mount all routes
router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/', productRoutes); // Products and categories routes
router.use('/', cartRoutes); // Cart routes
router.use('/', orderRoutes); // Order routes
router.use('/', reviewRoutes); // Review routes
router.use('/admin', adminRoutes); // Admin routes

export default router;
