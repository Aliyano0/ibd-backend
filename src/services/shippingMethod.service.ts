import { prisma } from "@config/database.js";
import { NotFoundError, BadRequestError } from "@utils/errors.js";
import type {
  CreateShippingMethodInput,
  UpdateShippingMethodInput,
} from "@validators/shippingMethod.validator.js";

// ============================================
// SHIPPING METHODS SERVICE
// ============================================

/**
 * Get all active shipping methods (public)
 */
export const getActiveShippingMethods = async () => {
  const shippingMethods = await prisma.shippingMethod.findMany({
    where: { isActive: true },
    orderBy: { displayOrder: "asc" },
    select: {
      id: true,
      name: true,
      code: true,
      description: true,
      duration: true,
      baseCost: true,
      freeShippingThreshold: true,
      conditionalCost: true,
    },
  });

  return shippingMethods.map((method) => ({
    ...method,
    baseCost: Number(method.baseCost),
    freeShippingThreshold: method.freeShippingThreshold
      ? Number(method.freeShippingThreshold)
      : null,
    conditionalCost: method.conditionalCost ? Number(method.conditionalCost) : null,
  }));
};

/**
 * Get all shipping methods (admin only)
 */
export const getAllShippingMethods = async () => {
  const shippingMethods = await prisma.shippingMethod.findMany({
    orderBy: { displayOrder: "asc" },
  });

  return shippingMethods.map((method) => ({
    ...method,
    baseCost: Number(method.baseCost),
    freeShippingThreshold: method.freeShippingThreshold
      ? Number(method.freeShippingThreshold)
      : null,
    conditionalCost: method.conditionalCost ? Number(method.conditionalCost) : null,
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
    throw new NotFoundError("Shipping method not found");
  }

  return {
    ...method,
    baseCost: Number(method.baseCost),
    freeShippingThreshold: method.freeShippingThreshold
      ? Number(method.freeShippingThreshold)
      : null,
    conditionalCost: method.conditionalCost ? Number(method.conditionalCost) : null,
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
    throw new NotFoundError("Shipping method not found");
  }

  return {
    ...method,
    baseCost: Number(method.baseCost),
    freeShippingThreshold: method.freeShippingThreshold
      ? Number(method.freeShippingThreshold)
      : null,
    conditionalCost: method.conditionalCost ? Number(method.conditionalCost) : null,
  };
};

// ============================================
// ADMIN CRUD OPERATIONS
// ============================================

/**
 * Create a new shipping method (admin only)
 */
export const createShippingMethod = async (data: CreateShippingMethodInput) => {
  // Check if code already exists
  const existingMethod = await prisma.shippingMethod.findUnique({
    where: { code: data.code },
  });

  if (existingMethod) {
    throw new BadRequestError("Shipping method with this code already exists");
  }

  const shippingMethod = await prisma.shippingMethod.create({
    data: {
      name: data.name,
      code: data.code,
      description: data.description || null,
      duration: data.duration,
      baseCost: data.baseCost,
      freeShippingThreshold: data.freeShippingThreshold ?? null,
      conditionalCost: data.conditionalCost ?? null,
      isActive: data.isActive ?? true,
      displayOrder: data.displayOrder ?? 0,
    },
  });

  return {
    ...shippingMethod,
    baseCost: Number(shippingMethod.baseCost),
    freeShippingThreshold: shippingMethod.freeShippingThreshold
      ? Number(shippingMethod.freeShippingThreshold)
      : null,
    conditionalCost: shippingMethod.conditionalCost ? Number(shippingMethod.conditionalCost) : null,
  };
};

/**
 * Update a shipping method (admin only)
 */
export const updateShippingMethod = async (id: string, data: UpdateShippingMethodInput) => {
  // Check if method exists
  const existingMethod = await prisma.shippingMethod.findUnique({
    where: { id },
  });

  if (!existingMethod) {
    throw new NotFoundError("Shipping method not found");
  }

  // If updating code, check it's not already taken
  if (data.code && data.code !== existingMethod.code) {
    const codeExists = await prisma.shippingMethod.findUnique({
      where: { code: data.code },
    });

    if (codeExists) {
      throw new BadRequestError("Shipping method with this code already exists");
    }
  }

  // Build update data object, only including defined fields
  const updateData: Record<string, unknown> = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.code !== undefined) updateData.code = data.code;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.duration !== undefined) updateData.duration = data.duration;
  if (data.baseCost !== undefined) updateData.baseCost = data.baseCost;
  if (data.freeShippingThreshold !== undefined)
    updateData.freeShippingThreshold = data.freeShippingThreshold;
  if (data.conditionalCost !== undefined) updateData.conditionalCost = data.conditionalCost;
  if (data.isActive !== undefined) updateData.isActive = data.isActive;
  if (data.displayOrder !== undefined) updateData.displayOrder = data.displayOrder;

  const updatedMethod = await prisma.shippingMethod.update({
    where: { id },
    data: updateData,
  });

  return {
    ...updatedMethod,
    baseCost: Number(updatedMethod.baseCost),
    freeShippingThreshold: updatedMethod.freeShippingThreshold
      ? Number(updatedMethod.freeShippingThreshold)
      : null,
    conditionalCost: updatedMethod.conditionalCost ? Number(updatedMethod.conditionalCost) : null,
  };
};

/**
 * Delete a shipping method (admin only)
 */
export const deleteShippingMethod = async (id: string) => {
  // Check if method exists
  const existingMethod = await prisma.shippingMethod.findUnique({
    where: { id },
  });

  if (!existingMethod) {
    throw new NotFoundError("Shipping method not found");
  }

  // Check if method is used in any orders
  const ordersCount = await prisma.order.count({
    where: { shippingMethodId: id },
  });

  if (ordersCount > 0) {
    throw new BadRequestError(
      `Cannot delete shipping method. It is used in ${ordersCount} order(s). Consider deactivating it instead.`,
    );
  }

  await prisma.shippingMethod.delete({
    where: { id },
  });

  return { message: "Shipping method deleted successfully" };
};

/**
 * Calculate shipping cost based on order total
 * Implements conditional pricing logic:
 * - If order total >= freeShippingThreshold: returns 0 (free shipping)
 * - If order total < freeShippingThreshold: returns conditionalCost (or baseCost if not set)
 * - If no threshold set: returns baseCost
 */
export const calculateShippingCost = async (
  shippingMethodId: string,
  orderSubtotal: number,
): Promise<number> => {
  const method = await getShippingMethodById(shippingMethodId);

  // If free shipping threshold is set and order qualifies
  if (method.freeShippingThreshold && orderSubtotal >= method.freeShippingThreshold) {
    return 0;
  }

  // If threshold is set but order doesn't qualify, use conditional cost (or fall back to base cost)
  if (method.freeShippingThreshold && orderSubtotal < method.freeShippingThreshold) {
    return method.conditionalCost ?? method.baseCost;
  }

  // No threshold set, use base cost
  return method.baseCost;
};
