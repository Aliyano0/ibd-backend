/**
 * Puts sale pricing (spec 057 §5.1) onto product answers.
 *
 * Every storefront read goes through here so a card, a list and a product page agree. Lists get the product's
 * four sale fields plus `variantOptions.fromSalePrice` (the "From" price once sales apply); a product page also gets
 * `regularPrice` and `salePrice` on each option. Pricing itself is `getSalePricingMap` in pricing.service.
 */
import { getProductQuantityDeals } from "@services/quantity-deal-display.js";
import {
  getSalePricingMap,
  type SalePricingInput,
  type SalePricingResult,
} from "@services/pricing.service.js";

type Options = { fromPrice: number; priceVaries: boolean };

const saleFields = (r: SalePricingResult) => ({
  regularPrice: r.regularPrice,
  salePrice: r.salePrice,
  saleEndsAt: r.saleEndsAt,
  dealName: r.dealName,
});

/** `variantOptions` with the "From" price once sales apply; untouched when no sale lowers any option. */
const fromSalePrice = (options: Options | null | undefined, priced: SalePricingResult) =>
  options && priced.fromSalePrice !== null
    ? { variantOptions: { ...options, fromSalePrice: priced.fromSalePrice } }
    : {};

/** For list answers. `known` carries what the caller already has (brand, option prices); the rest is loaded. */
export const withSalePricingList = async <
  T extends { id: string; price: unknown; variantOptions?: Options | null },
>(
  products: T[],
  known?: SalePricingInput[],
) => {
  const inputs = known ?? products.map((p) => ({ id: p.id, price: Number(p.price) }));
  const prices = await getSalePricingMap(inputs);
  return products.map((product) => {
    const priced = prices.get(product.id);
    if (!priced) return product;
    return {
      ...product,
      ...saleFields(priced),
      ...fromSalePrice(product.variantOptions, priced),
    };
  });
};

/** For one product page. `known.variants` should carry option ids so each option can be priced. */
export const withSalePricingDetail = async <
  T extends {
    id: string;
    price: unknown;
    variantOptions?: Options | null;
    variants?: Array<{ id: string; price: unknown }>;
  },
>(
  product: T,
  known: SalePricingInput,
) => {
  const priced = (await getSalePricingMap([known])).get(product.id);
  // Live quantity tiers (spec 057 §5.2): `[]` while the switch is off or no deal reaches this product.
  const quantityDeals = await getProductQuantityDeals(known);
  if (!priced) return { ...product, quantityDeals };
  return {
    ...product,
    quantityDeals,
    ...saleFields(priced),
    ...fromSalePrice(product.variantOptions, priced),
    ...(product.variants
      ? {
          // Only an option a sale lowers carries sale fields, so answers are unchanged while nothing is on sale.
          variants: product.variants.map((variant) => {
            const option = priced.variants[variant.id];
            return option?.salePrice == null
              ? variant
              : { ...variant, regularPrice: option.regularPrice, salePrice: option.salePrice };
          }),
        }
      : {}),
  };
};
