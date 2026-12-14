import { prisma } from "@config/database.js";
import type { Prisma } from "@prisma/client";
import { ERROR_CODES } from "@utils/constants.js";
import { NotFoundError, BadRequestError } from "@utils/errors.js";
import { assertEveryRegionCovered, regionsWithoutMethod } from "@services/delivery-pricing.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import type {
  CreateShippingMethodInput,
  UpdateShippingMethodInput,
  UpdateShippingRatesInput,
} from "@validators/shippingMethod.validator.js";

// ============================================
// SHIPPING METHODS SERVICE
// ============================================

const RATE_SELECT = {
  region: true,
  isActive: true,
  charge: true,
  freeShippingThreshold: true,
  duration: true,
} satisfies Prisma.ShippingRateSelect;

const WITH_RATES = {
  rates: { select: RATE_SELECT, orderBy: { region: "asc" } },
} satisfies Prisma.ShippingMethodInclude;

const toNumber = (value: Prisma.Decimal | null): number | null =>
  value === null ? null : Number(value);

/** A method and its rates with amounts as numbers. */
const toView = <
  T extends {
    baseCost: Prisma.Decimal;
    freeShippingThreshold: Prisma.Decimal | null;
    conditionalCost: Prisma.Decimal | null;
    rates: Array<Prisma.ShippingRateGetPayload<{ select: typeof RATE_SELECT }>>;
  },
>(
  method: T,
) => ({
  ...method,
  baseCost: Number(method.baseCost),
  freeShippingThreshold: toNumber(method.freeShippingThreshold),
  conditionalCost: toNumber(method.conditionalCost),
  rates: method.rates.map((rate) => ({
    ...rate,
    charge: Number(rate.charge),
    freeShippingThreshold: toNumber(rate.freeShippingThreshold),
  })),
});

/**
 * The active methods and whether delivery is priced by region (public). The switch travels with the prices, so a page
 * never combines one with an older copy of the other.
 */
export const getActiveShippingMethods = async () => {
  const [shippingMethods, regionalDelivery] = await Promise.all([
    prisma.shippingMethod.findMany({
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
        karachiOnly: true,
        offeredInKarachi: true,
        rates: { ...WITH_RATES.rates, where: { isActive: true } },
      },
    }),
    isFeatureEnabled("regionalDelivery"),
  ]);

  return { shippingMethods: shippingMethods.map(toView), regionalDelivery };
};

/**
 * Every method, with the switch and the regions still without one (admin only)
 */
export const getAllShippingMethods = async () => {
  const [shippingMethods, regionalDelivery] = await Promise.all([
    prisma.shippingMethod.findMany({ orderBy: { displayOrder: "asc" }, include: WITH_RATES }),
    isFeatureEnabled("regionalDelivery"),
  ]);

  return {
    shippingMethods: shippingMethods.map(toView),
    regionalDelivery,
    missingRegions: regionsWithoutMethod(shippingMethods),
  };
};

/**
 * Get shipping method by ID
 */
export const getShippingMethodById = async (id: string) => {
  const method = await prisma.shippingMethod.findUnique({ where: { id }, include: WITH_RATES });

  if (!method) {
    throw new NotFoundError("Shipping method not found");
  }

  return toView(method);
};

// ============================================
// ADMIN CRUD OPERATIONS
// ============================================

/**
 * Make a change, and undo it when prices by region are on and it would leave a region with no delivery method
 * (spec 063 §3.4): the shop delivers everywhere.
 */
const changeKeepingEveryRegion = async <T>(
  change: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> => {
  const regional = await isFeatureEnabled("regionalDelivery");
  return prisma.$transaction(async (tx) => {
    const result = await change(tx);
    if (regional) {
      assertEveryRegionCovered(
        await tx.shippingMethod.findMany({ include: { rates: true } }),
        "Offer another method there first.",
      );
    }
    return result;
  });
};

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
      karachiOnly: data.karachiOnly ?? false,
      offeredInKarachi: data.offeredInKarachi ?? true,
    },
    include: WITH_RATES,
  });

  return toView(shippingMethod);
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
  if (data.karachiOnly !== undefined) updateData.karachiOnly = data.karachiOnly;
  if (data.offeredInKarachi !== undefined) updateData.offeredInKarachi = data.offeredInKarachi;

  const updatedMethod = await changeKeepingEveryRegion((tx) =>
    tx.shippingMethod.update({ where: { id }, data: updateData, include: WITH_RATES }),
  );

  return toView(updatedMethod);
};

/**
 * Replace a method's charges outside Karachi (admin only, spec 063 §3.6)
 */
export const updateShippingRates = async (id: string, data: UpdateShippingRatesInput) => {
  const updated = await changeKeepingEveryRegion(async (tx) => {
    const method = await tx.shippingMethod.findUnique({ where: { id } });
    if (!method) throw new NotFoundError("Shipping method not found");
    if (method.karachiOnly && data.rates.length > 0) {
      throw new BadRequestError(
        `${method.name} is for Karachi only, so it cannot have charges for other regions`,
        ERROR_CODES.DELIVERY_NOT_AVAILABLE,
      );
    }
    return tx.shippingMethod.update({
      where: { id },
      data: { rates: { deleteMany: {}, create: data.rates } },
      include: WITH_RATES,
    });
  });

  return toView(updated);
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

  await changeKeepingEveryRegion((tx) => tx.shippingMethod.delete({ where: { id } }));

  return { message: "Shipping method deleted successfully" };
};
