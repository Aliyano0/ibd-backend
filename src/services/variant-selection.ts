/**
 * Spec 051 §7.6: a product with at least one **active** variant (size, colour…) is sold by variant.
 *
 * `Product.hasVariants` is not used for this: it can be stale in both directions. The variants themselves decide.
 */
import type { Prisma } from "@prisma/client";
import { ApiError } from "@utils/errors.js";
import { ERROR_CODES, HTTP_STATUS } from "@utils/constants.js";

/** Include or select this under `variants` to summarise a product's choices. */
export const activeVariantPrices = {
  where: { isActive: true },
  select: { price: true },
} satisfies Prisma.Product$variantsArgs;

/** The error for a line that must name a variant and does not. The storefront reads the code. */
export const variantRequiredError = (product: { id: string; name: string }, advice: string) =>
  new ApiError(
    HTTP_STATUS.BAD_REQUEST,
    ERROR_CODES.VARIANT_REQUIRED,
    `Choose an option for "${product.name}". ${advice}`,
    { productId: product.id },
  );

/**
 * What a card needs to know: `null` when there is nothing to choose, otherwise the lowest price among the choices
 * and whether they differ.
 */
export const summarizeVariantOptions = (variants: ReadonlyArray<{ price: unknown }>) => {
  if (variants.length === 0) return null;
  const prices = variants.map((variant) => Number(variant.price));
  const fromPrice = Math.min(...prices);
  return { fromPrice, priceVaries: Math.max(...prices) !== fromPrice };
};

/** For list answers: replaces the variant rows, loaded only to be summarised, with the summary. */
export const withVariantOptions = <T extends { variants: ReadonlyArray<{ price: unknown }> }>(
  product: T,
) => {
  const { variants, ...rest } = product;
  return { ...rest, variantOptions: summarizeVariantOptions(variants) };
};
