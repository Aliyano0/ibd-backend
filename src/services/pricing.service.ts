/**
 * Pricing service (spec 057 §5).
 *
 * One pricing service decides every price. Lists, product pages, cart,
 * wishlist, saved checkouts, the quote, web orders and manual orders all
 * call it. The browser never calculates a deal.
 *
 * Phase 1 (§5.1): one item — price = the lowest of its regular price and each
 * live sale on it. All calculated from the regular price, never from each
 * other.
 *
 * A deal is live when: its type's switch is on, the deal is on, now is inside
 * its window, and, if it belongs to a campaign, the campaign is on and now is
 * inside the campaign's window (§3).
 */
import { prisma } from "@config/database.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import logger from "@utils/logger.js";

/** What a sale applies to: any of these ids (stored as JSON on the sale row). */
export type SaleTargets = {
  products?: string[] | undefined;
  categories?: string[] | undefined;
  brands?: string[] | undefined;
};

/** A sale that has been read from the DB and parsed for pricing. */
export interface LiveSale {
  id: string;
  name: string;
  discountType: "PERCENTAGE" | "FIXED_AMOUNT";
  value: number;
  targets: SaleTargets;
  startsAt: Date;
  endsAt: Date | null;
  campaignId?: string | null;
}

/** The result of pricing a single item. */
export interface ItemPriceResult {
  /** Final price per unit after applying the best deal (whole rupees, rounded down). */
  unitPrice: number;
  /** The regular price before any deal. */
  regularUnitPrice: number;
  /** "SALE" when a live sale set the price, otherwise null. */
  dealType: "SALE" | null;
  /** Name of the deal that set the price, for display on the line. */
  dealName: string | null;
  /** When the winning deal ends, so the storefront can show "Ends …". */
  dealEndsAt: Date | null;
  /** Savings per unit = regularUnitPrice - unitPrice. */
  savingsPerUnit: number;
}

/** Minimal product data the pricing service needs. */
export interface PricableProduct {
  id: string;
  price: number | string;
  brandId?: string | null | undefined;
  categoryIds: string[];
}

/** Minimal variant data the pricing service needs. */
export interface PricableVariant {
  id: string;
  productId: string;
  price: number | string;
}

/** Context for pricing: time and which feature switches are on. */
export interface PricingContext {
  now: Date;
  timedSalesEnabled: boolean;
}

/**
 * Spec 057 §5.1: a category sale covers its subcategories, at any depth.
 * Returns the given ids plus every descendant id.
 */
export const loadCategoryChildren = async (): Promise<Map<string, string[]>> => {
  const rows = await prisma.category.findMany({ select: { id: true, parentId: true } });
  const children = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.parentId) continue;
    const list = children.get(row.parentId);
    if (list) list.push(row.id);
    else children.set(row.parentId, [row.id]);
  }
  return children;
};

export const expandWith = (children: Map<string, string[]>, categoryIds: string[]): string[] => {
  const result = new Set<string>();
  const stack = [...categoryIds];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (result.has(id)) continue;
    result.add(id);
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return [...result];
};

export const expandCategoryTargets = async (categoryIds: string[]): Promise<string[]> => {
  if (categoryIds.length === 0) return [];
  return expandWith(await loadCategoryChildren(), categoryIds);
};

/**
 * Fetch every active sale whose window is open now, parsing its targets JSON.
 * Campaign membership is checked separately via `isSaleLive`.
 */
export const getLiveSales = async (ctx: PricingContext): Promise<LiveSale[]> => {
  if (!ctx.timedSalesEnabled) return [];

  const rows = await prisma.sale.findMany({
    where: {
      isActive: true,
      archivedAt: null,
    },
    include: {
      campaign: {
        select: {
          id: true,
          isActive: true,
          startsAt: true,
          endsAt: true,
        },
      },
    },
  });

  const now = ctx.now;
  const sales: LiveSale[] = [];
  // Loaded once per call, and only if a sale targets a category.
  let categoryChildren: Map<string, string[]> | null = null;

  for (const row of rows) {
    const startsAt = new Date(row.startsAt);
    const endsAt = row.endsAt ? new Date(row.endsAt) : null;

    // Window check: includes its start, not its end (§3).
    if (now < startsAt) continue;
    if (endsAt && now >= endsAt) continue;

    // Campaign check: the campaign must also be live (§3).
    if (row.campaign) {
      const campaignStartsAt = new Date(row.campaign.startsAt);
      const campaignEndsAt = row.campaign.endsAt ? new Date(row.campaign.endsAt) : null;
      if (!row.campaign.isActive) continue;
      if (now < campaignStartsAt) continue;
      if (campaignEndsAt && now >= campaignEndsAt) continue;
    }

    const targets: LiveSale["targets"] = {};
    try {
      const parsed = row.targets as unknown as Record<string, unknown>;
      if (parsed && typeof parsed === "object") {
        if (Array.isArray(parsed.products))
          targets.products = parsed.products.filter((p): p is string => typeof p === "string");
        if (Array.isArray(parsed.categories))
          targets.categories = parsed.categories.filter((c): c is string => typeof c === "string");
        if (Array.isArray(parsed.brands))
          targets.brands = parsed.brands.filter((b): b is string => typeof b === "string");
      }
    } catch {
      // Malformed targets — skip this sale rather than pricing wrongly.
      logger.warn("[Pricing] Malformed sale targets, skipping sale", {
        saleId: row.id,
      });
      continue;
    }

    if (targets.categories && targets.categories.length > 0) {
      categoryChildren ??= await loadCategoryChildren();
      targets.categories = expandWith(categoryChildren, targets.categories);
    }

    sales.push({
      id: row.id,
      name: row.name,
      discountType: row.discountType,
      value: Number(row.value),
      targets,
      startsAt,
      endsAt,
      campaignId: row.campaignId ?? null,
    });
  }

  return sales;
};

/**
 * Does a live sale apply to this product?
 * A product matches when its id is in targets.products, or one of its
 * category ids is in targets.categories, or its brand id is in targets.brands.
 */
export const saleAppliesToProduct = (
  sale: { targets: LiveSale["targets"] },
  product: PricableProduct,
): boolean => {
  if (sale.targets.products?.includes(product.id)) return true;
  if (sale.targets.categories?.some((cat) => product.categoryIds.includes(cat))) {
    return true;
  }
  if (product.brandId && sale.targets.brands?.includes(product.brandId)) {
    return true;
  }
  return false;
};

/**
 * Apply one discount (a sale, or a quantity-deal tier) to a regular price, returning the discounted price or null
 * when the discount makes the item zero or below (§5.1).
 *
 * Percentages are 1–90. A discounted price is rounded down to whole rupees.
 * Fixed amounts are per unit.
 */
export const applyDiscountToPrice = (
  discountType: "PERCENTAGE" | "FIXED_AMOUNT",
  value: number,
  regularPrice: number,
  dealId?: string,
): { price: number; savings: number } | null => {
  let discounted: number;

  if (discountType === "PERCENTAGE") {
    if (value < 1 || value > 90) {
      logger.warn("[Pricing] Percentage out of range 1–90, skipping", { dealId, value });
      return null;
    }
    discounted = (regularPrice * (100 - value)) / 100;
  } else {
    // FIXED_AMOUNT: per unit.
    discounted = regularPrice - value;
  }

  // Round down to whole rupees (§5.1 proposed).
  const floored = Math.floor(discounted);

  // A result of zero or less is skipped for that item (§5.1).
  if (floored <= 0) return null;

  return {
    price: floored,
    savings: regularPrice - floored,
  };
};

const applySale = (
  sale: LiveSale,
  regularPrice: number,
): { price: number; savings: number } | null =>
  applyDiscountToPrice(sale.discountType, sale.value, regularPrice, sale.id);

/**
 * Price a single item: the lowest of its regular price and each live sale
 * that applies to it (§5.1).
 *
 * Returns the best price and which deal (if any) won.
 */
export const priceItem = (regularPrice: number, applicableSales: LiveSale[]): ItemPriceResult => {
  let bestPrice = regularPrice;
  let bestSale: LiveSale | null = null;

  for (const sale of applicableSales) {
    const result = applySale(sale, regularPrice);
    if (!result) continue;
    if (result.price < bestPrice) {
      bestPrice = result.price;
      bestSale = sale;
    }
  }

  if (!bestSale) {
    return {
      unitPrice: regularPrice,
      regularUnitPrice: regularPrice,
      dealType: null,
      dealName: null,
      dealEndsAt: null,
      savingsPerUnit: 0,
    };
  }

  const result = applySale(bestSale, regularPrice)!;
  return {
    unitPrice: result.price,
    regularUnitPrice: regularPrice,
    dealType: "SALE",
    dealName: bestSale.name,
    dealEndsAt: bestSale.endsAt,
    savingsPerUnit: result.savings,
  };
};

/**
 * Price a list of products, each with an optional variant.
 *
 * Variant price takes precedence over product price (§5.1: "Sales apply to
 * every option's own price").
 */
export const priceItems = (
  items: Array<{
    product: PricableProduct;
    variant?: PricableVariant | null;
    quantity: number;
  }>,
  sales: LiveSale[],
): Array<ItemPriceResult & { productId: string; variantId: string | null; quantity: number }> => {
  return items.map(({ product, variant, quantity }) => {
    const regularPrice = variant ? Number(variant.price) : Number(product.price);
    const applicable = sales.filter((sale) => saleAppliesToProduct(sale, product));
    const priced = priceItem(regularPrice, applicable);
    return {
      ...priced,
      productId: product.id,
      variantId: variant ? variant.id : null,
      quantity,
    };
  });
};

/**
 * Validate that a percentage sale value is within the allowed range (1–90).
 * Called by the admin API before saving (§8 validation).
 */
export const validateSaleValue = (
  discountType: "PERCENTAGE" | "FIXED_AMOUNT",
  value: number,
): void => {
  if (discountType === "PERCENTAGE") {
    if (value < 1 || value > 90) {
      throw new BadRequestError("Percentage discount must be between 1 and 90");
    }
  } else if (value <= 0) {
    throw new BadRequestError("Fixed amount discount must be positive");
  }
};

/**
 * Resolve a product to the minimal shape the pricing service needs,
 * including its category ids (expanded to include parent categories so a
 * category sale covers its subcategories, §5.1).
 */
export const resolvePricableProduct = async (productId: string): Promise<PricableProduct> => {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      id: true,
      price: true,
      brandId: true,
      categories: {
        select: { categoryId: true },
      },
    },
  });

  if (!product) {
    throw new NotFoundError("Product not found");
  }

  return {
    id: product.id,
    price: Number(product.price),
    brandId: product.brandId ?? undefined,
    categoryIds: product.categories.map((c) => c.categoryId),
  };
};

/**
 * Resolve a variant to the minimal shape the pricing service needs.
 */
export const resolvePricableVariant = async (variantId: string): Promise<PricableVariant> => {
  const variant = await prisma.productVariant.findUnique({
    where: { id: variantId },
    select: { id: true, productId: true, price: true },
  });

  if (!variant) {
    throw new NotFoundError("Variant not found");
  }

  return {
    id: variant.id,
    productId: variant.productId,
    price: Number(variant.price),
  };
};

/**
 * Check whether the timed sales feature is on for the current context.
 */
export const isTimedSalesEnabled = async (): Promise<boolean> => isFeatureEnabled("timedSales");

/** The four fields every storefront product answer carries (spec 057 §5.1). */
export interface SalePricingFields {
  regularPrice: number;
  salePrice: number | null;
  saleEndsAt: Date | null;
  dealName: string | null;
}

/** One choice (size, colour…) of a product, priced. */
export interface VariantSalePricing {
  regularPrice: number;
  salePrice: number | null;
}

/** What a sale does to a product's options: for cards ("From …") and the option picker. */
export interface SalePricingResult extends SalePricingFields {
  /** Lowest price among the options once sales apply, or null when no sale lowers any option */
  fromSalePrice: number | null;
  /** By option id, for the options the caller listed with an id */
  variants: Record<string, VariantSalePricing>;
}

/**
 * A product as the storefront reads need it priced. Anything left `undefined` is loaded here, only when a live
 * sale could use it: `categoryIds` (category sales), `brandId` (brand sales), `variants` (option prices).
 * `brandId: null` means "known: no brand".
 */
export interface SalePricingInput {
  id: string;
  price: number | string | { toString(): string };
  brandId?: string | null | undefined;
  categoryIds?: string[] | undefined;
  variants?: Array<{ id?: string; price: number | string | { toString(): string } }> | undefined;
}

/**
 * Sale pricing for storefront reads: lists and product pages.
 *
 * Decided on every read, never stored in a cached answer, so a switch, edit or archive shows at once.
 * With `timedSales` off it returns the plain price and costs no query.
 */
export const getSalePricingMap = async (
  items: SalePricingInput[],
): Promise<Map<string, SalePricingResult>> => {
  const result = new Map<string, SalePricingResult>();
  const plain = (item: SalePricingInput): SalePricingResult => ({
    regularPrice: Number(item.price),
    salePrice: null,
    saleEndsAt: null,
    dealName: null,
    fromSalePrice: null,
    variants: {},
  });

  const sales = (await isTimedSalesEnabled())
    ? await getLiveSales({ now: new Date(), timedSalesEnabled: true })
    : [];
  if (sales.length === 0) {
    for (const item of items) result.set(item.id, plain(item));
    return result;
  }

  const group = <T extends { productId: string }, V>(rows: T[], pick: (row: T) => V) => {
    const map = new Map<string, V[]>();
    for (const row of rows) {
      const list = map.get(row.productId);
      if (list) list.push(pick(row));
      else map.set(row.productId, [pick(row)]);
    }
    return map;
  };

  const idsWhere = (missing: (item: SalePricingInput) => boolean) =>
    items.filter(missing).map((item) => item.id);

  const linkIds = idsWhere((item) => item.categoryIds === undefined);
  const linked =
    linkIds.length > 0 && sales.some((sale) => (sale.targets.categories ?? []).length > 0)
      ? group(
          await prisma.productCategory.findMany({
            where: { productId: { in: linkIds } },
            select: { productId: true, categoryId: true },
          }),
          (row) => row.categoryId,
        )
      : new Map<string, string[]>();

  const brandIds = idsWhere((item) => item.brandId === undefined);
  const brandOf = new Map<string, string | null>();
  if (brandIds.length > 0 && sales.some((sale) => (sale.targets.brands ?? []).length > 0)) {
    // `brandId` is hidden by the client's global omit, so it is asked for by name.
    const rows = await prisma.product.findMany({
      where: { id: { in: brandIds } },
      select: { id: true, brandId: true },
    });
    for (const row of rows) brandOf.set(row.id, row.brandId ?? null);
  }

  const variantIds = idsWhere((item) => item.variants === undefined);
  const loadedVariants =
    variantIds.length > 0
      ? group(
          await prisma.productVariant.findMany({
            where: { productId: { in: variantIds }, isActive: true },
            select: { id: true, productId: true, price: true },
          }),
          (row) => ({ id: row.id, price: row.price }),
        )
      : new Map<string, Array<{ id?: string; price: unknown }>>();

  for (const item of items) {
    const product: PricableProduct = {
      id: item.id,
      price: Number(item.price),
      brandId: item.brandId === undefined ? (brandOf.get(item.id) ?? null) : item.brandId,
      categoryIds: item.categoryIds ?? linked.get(item.id) ?? [],
    };
    const applicable = sales.filter((sale) => saleAppliesToProduct(sale, product));
    const priced = priceItem(Number(item.price), applicable);

    const options = item.variants ?? loadedVariants.get(item.id) ?? [];
    const variants: Record<string, VariantSalePricing> = {};
    let cheapest: number | null = null;
    let anyDeal = false;
    for (const option of options) {
      const optionPrice = Number(option.price);
      const optionPriced = priceItem(optionPrice, applicable);
      const effective = optionPriced.dealType ? optionPriced.unitPrice : optionPrice;
      cheapest = cheapest === null ? effective : Math.min(cheapest, effective);
      if (optionPriced.dealType) anyDeal = true;
      if (option.id) {
        variants[option.id] = {
          regularPrice: optionPrice,
          salePrice: optionPriced.dealType ? optionPriced.unitPrice : null,
        };
      }
    }

    result.set(item.id, {
      regularPrice: priced.regularUnitPrice,
      salePrice: priced.dealType ? priced.unitPrice : null,
      saleEndsAt: priced.dealEndsAt,
      dealName: priced.dealName,
      fromSalePrice: anyDeal ? cheapest : null,
      variants,
    });
  }
  return result;
};
