import { prisma } from '@config/database.js';
import { NotFoundError } from '@utils/errors.js';

// ============================================
// SHIPPING METHODS SERVICE
// ============================================

/**
 * Get all active shipping methods (public)
 */
export const getActiveShippingMethods = async () => {
  const shippingMethods = await prisma.shippingMethod.findMany({
    where: { isActive: true },
    orderBy: { displayOrder: 'asc' },
    select: {
      id: true,
      name: true,
      code: true,
      description: true,
      duration: true,
      baseCost: true,
    },
  });

  return shippingMethods.map(method => ({
    ...method,
    baseCost: Number(method.baseCost),
  }));
};

/**
 * Get all shipping methods (admin only)
 */
export const getAllShippingMethods = async () => {
  const shippingMethods = await prisma.shippingMethod.findMany({
    orderBy: { displayOrder: 'asc' },
  });

  return shippingMethods.map(method => ({
    ...method,
    baseCost: Number(method.baseCost),
  }));
};

/**
 * Get shipping method by ID
 */
export const getShippingMethodById = async (id: string) => {
  const method = await prisma.shippingMethod.findUnique({
    where: { id },
  });

  if (!method) {
    throw new NotFoundError('Shipping method not found');
  }

  return {
    ...method,
    baseCost: Number(method.baseCost),
  };
};

/**
 * Get shipping method by code
 */
export const getShippingMethodByCode = async (code: string) => {
  const method = await prisma.shippingMethod.findUnique({
    where: { code },
  });

  if (!method) {
    throw new NotFoundError('Shipping method not found');
  }

  return {
    ...method,
    baseCost: Number(method.baseCost),
  };
};
