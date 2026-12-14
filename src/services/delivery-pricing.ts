/**
 * The delivery price rule (spec 063 §3.3), the only copy on the server. Quotes, web orders, saved checkouts and manual
 * orders all price delivery through `priceDelivery`.
 */
import { prisma } from "@config/database.js";
import {
  DELIVERY_REGIONS,
  regionLabel,
  resolveRegion,
  type DeliveryRegion,
} from "@config/delivery-regions.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import { ERROR_CODES } from "@utils/constants.js";
import { BadRequestError } from "@utils/errors.js";
import logger from "@utils/logger.js";

type Amount = number | { toString(): string };

export interface PricedRate {
  region: string;
  isActive: boolean;
  charge: Amount;
  freeShippingThreshold: Amount | null;
}

export interface PricedMethod {
  isActive: boolean;
  baseCost: Amount;
  conditionalCost: Amount | null;
  freeShippingThreshold: Amount | null;
  karachiOnly: boolean;
  offeredInKarachi: boolean;
  rates: PricedRate[];
}

/** The method's own price: free from the threshold, below it `conditionalCost` (else `baseCost`), with none `baseCost`. */
export const ownCost = (
  method: Pick<PricedMethod, "baseCost" | "conditionalCost" | "freeShippingThreshold">,
  subtotal: number,
): number => {
  const base = Number(method.baseCost);
  if (method.freeShippingThreshold == null) return base;
  if (subtotal >= Number(method.freeShippingThreshold)) return 0;
  return method.conditionalCost != null ? Number(method.conditionalCost) : base;
};

/** What a method charges in a region, or null when it is not offered there. Never falls back to another price. */
export const regionCost = (
  method: PricedMethod,
  region: DeliveryRegion,
  subtotal: number,
): number | null => {
  if (!method.isActive) return null;
  if (region === "KARACHI") return method.offeredInKarachi ? ownCost(method, subtotal) : null;
  if (method.karachiOnly) return null;
  const rate = method.rates.find((entry) => entry.region === region && entry.isActive);
  if (!rate) return null;
  return rate.freeShippingThreshold != null && subtotal >= Number(rate.freeShippingThreshold)
    ? 0
    : Number(rate.charge);
};

/** Regions no method delivers to. The shop delivers everywhere, so the switch needs this to be empty. */
export const regionsWithoutMethod = (methods: PricedMethod[]): DeliveryRegion[] =>
  DELIVERY_REGIONS.map((region) => region.code).filter((region) =>
    methods.every((method) => regionCost(method, region, 0) === null),
  );

/** Refuses when a region has no delivery method, naming the missing ones. */
export const assertEveryRegionCovered = (methods: PricedMethod[], advice: string): void => {
  const missing = regionsWithoutMethod(methods);
  if (missing.length === 0) return;
  throw new BadRequestError(
    `No delivery method for: ${missing.map(regionLabel).join(", ")}. ${advice}`,
    ERROR_CODES.DELIVERY_REGIONS_INCOMPLETE,
    { regions: missing },
  );
};

export interface DeliveryDestination {
  state?: string | null | undefined;
  city?: string | null | undefined;
}

export interface DeliveryPrice {
  shippingMethodId: string | null;
  shippingCost: number;
  /** The region it was priced for; null while prices by region are off, or before a province is known */
  shippingRegion: DeliveryRegion | null;
  /** Prices by region are on and no province is known yet, so there is no delivery charge to show */
  deliveryPending: boolean;
}

/**
 * Price a delivery method for an address. With prices by region switched off the address plays no part.
 *
 * `allowPending` is for prices that are only shown (quotes, saved checkouts): without a readable province they carry no
 * delivery charge. An order never may: it is refused.
 */
export const priceDelivery = async (args: {
  shippingMethodId: string | null | undefined;
  subtotal: number;
  destination?: DeliveryDestination | null | undefined;
  allowPending?: boolean;
  /** A price quote asks on every cart change; it is not an order, so it stays quiet */
  log?: boolean;
}): Promise<DeliveryPrice> => {
  const { shippingMethodId, subtotal, destination } = args;
  const regional = await isFeatureEnabled("regionalDelivery");
  const region = regional ? resolveRegion(destination?.state, destination?.city) : null;

  if (regional && !region) {
    if (!args.allowPending) {
      throw new BadRequestError("Select a province", ERROR_CODES.DELIVERY_REGION_REQUIRED);
    }
    return {
      shippingMethodId: shippingMethodId ?? null,
      shippingCost: 0,
      shippingRegion: null,
      deliveryPending: true,
    };
  }

  if (!shippingMethodId) {
    return {
      shippingMethodId: null,
      shippingCost: 0,
      shippingRegion: region,
      deliveryPending: false,
    };
  }

  const method = await prisma.shippingMethod.findUnique({
    where: { id: shippingMethodId },
    include: { rates: true },
  });
  if (!method) throw new BadRequestError("Invalid shipping method");
  if (!method.isActive) {
    throw new BadRequestError("Selected shipping method is no longer available");
  }

  const shippingCost = region ? regionCost(method, region, subtotal) : ownCost(method, subtotal);
  if (shippingCost === null) {
    throw new BadRequestError(
      `${method.name} is not available in ${regionLabel(region!)}. Choose another delivery method.`,
      ERROR_CODES.DELIVERY_NOT_AVAILABLE,
      { region },
    );
  }

  if (args.log !== false) {
    logger.info("Shipping method applied to order", {
      shippingMethodId: method.id,
      shippingMethodName: method.name,
      shippingCost,
      shippingRegion: region,
      subtotal,
    });
  }

  return {
    shippingMethodId: method.id,
    shippingCost,
    shippingRegion: region,
    deliveryPending: false,
  };
};
