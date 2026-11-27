/**
 * What a product answer says about its brand (spec 052 §5).
 *
 * `brandId` is hidden on every query by the client's global `omit` (src/config/database.ts), so the cart, order,
 * wishlist and other product queries cannot return it. Answers that name the brand select the relation and pass
 * through here.
 */
import type { Prisma } from "@prisma/client";

export const productBrandSelect = {
  id: true,
  name: true,
  slug: true,
  type: true,
  isActive: true,
} satisfies Prisma.BrandSelect;

type BrandRow = Prisma.BrandGetPayload<{ select: typeof productBrandSelect }>;

interface WithBrand {
  brand?: BrandRow | null;
}

/** Shoppers: the brand if it is visible, otherwise `null`. No `brandId`, which would reveal a hidden one. */
export const presentPublicBrand = <T extends WithBrand>(product: T) => {
  const { brand, ...rest } = product;
  const shown = brand?.isActive
    ? { id: brand.id, name: brand.name, slug: brand.slug, type: brand.type }
    : null;
  const answer: typeof rest & { brandId?: unknown } = { ...rest };
  delete answer.brandId;
  return { ...answer, brand: shown };
};

/** Staff screens: the assignment as stored, including whether the brand is hidden. */
export const presentStaffBrand = <T extends WithBrand>(product: T) => ({
  ...product,
  brandId: product.brand?.id ?? null,
  brand: product.brand ?? null,
});
