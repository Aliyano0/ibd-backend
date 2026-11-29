/**
 * Brand and publisher management (spec 052). "Removing" a brand hides it: products keep the link, the name stays
 * taken, and it can be restored.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@config/database.js";
import { ConflictError, NotFoundError } from "@utils/errors.js";
import { cache } from "@utils/cache.js";
import { brandNameKey, brandSlug } from "@utils/brand-name.js";
import { parseBrandSlugs } from "@utils/brand-filter.js";
import { buildProductWhere } from "@services/product-filters.js";
import type { BrandOptionsQuery } from "@validators/product.validator.js";
import type {
  CreateBrandData,
  ReorderBrandsData,
  UpdateBrandData,
} from "@validators/brand.validator.js";

/** What the admin screens get. `nameKey` is internal. */
const adminSelect = {
  id: true,
  name: true,
  slug: true,
  type: true,
  displayOrder: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { products: { where: { isActive: true } } } },
} satisfies Prisma.BrandSelect;

type AdminBrandRow = Prisma.BrandGetPayload<{ select: typeof adminSelect }>;

const toAdminBrand = (row: AdminBrandRow) => {
  const { _count, ...brand } = row;
  return { ...brand, productCount: _count.products };
};

/** Product lists and pages carry the brand's name, so a brand change makes them stale. */
const invalidateBrandCaches = (): void => {
  cache.deletePattern("products:*");
};

const assertNameIsFree = async (nameKey: string, ownId?: string): Promise<void> => {
  const existing = await prisma.brand.findUnique({
    where: { nameKey },
    select: { id: true, name: true, isActive: true },
  });
  if (!existing || existing.id === ownId) return;

  throw new ConflictError(
    existing.isActive
      ? `A brand named "${existing.name}" already exists`
      : `A hidden brand is already named "${existing.name}". Restore it instead.`,
  );
};

/** "kids-wish", then "kids-wish-2": different names can reduce to the same slug. */
const freeSlug = async (base: string): Promise<string> => {
  const rows = await prisma.brand.findMany({
    where: { OR: [{ slug: base }, { slug: { startsWith: `${base}-` } }] },
    select: { slug: true },
  });
  const taken = new Set(rows.map((row) => row.slug));
  if (!taken.has(base)) return base;

  let number = 2;
  while (taken.has(`${base}-${number}`)) number += 1;
  return `${base}-${number}`;
};

const assertBrandExists = async (id: string): Promise<void> => {
  const brand = await prisma.brand.findUnique({ where: { id }, select: { id: true } });
  if (!brand) throw new NotFoundError("Brand not found");
};

/**
 * The storefront's brand filter (spec 052 §4.1): visible brands with how many active products match every filter
 * except the brand itself. A selected brand stays listed at 0, so it can be unticked.
 */
export const listBrandOptions = async (query: BrandOptionsQuery) => {
  // Fields are picked one by one: the raw query may carry others, and `includeInactive` must not get through.
  const where = await buildProductWhere({
    categoryId: query.categoryId,
    categoryIds: query.categoryIds,
    search: query.search,
    isFeatured: query.isFeatured,
    isNewArrival: query.isNewArrival,
    locallyManufactured: query.locallyManufactured,
    minPrice: query.minPrice,
    maxPrice: query.maxPrice,
    inStock: query.inStock,
  });

  const grouped = await prisma.product.groupBy({
    by: ["brandId"],
    where: { AND: [where, { brand: { is: { isActive: true } } }] },
    _count: { _all: true },
  });
  const counts = new Map(grouped.map((group) => [group.brandId, group._count._all]));

  const brands = await prisma.brand.findMany({
    where: {
      isActive: true,
      OR: [
        { id: { in: grouped.flatMap((group) => group.brandId ?? []) } },
        { slug: { in: parseBrandSlugs(query.brand) ?? [] } },
      ],
    },
    select: { id: true, name: true, slug: true, type: true },
    orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
  });

  return brands.map((brand) => ({ ...brand, count: counts.get(brand.id) ?? 0 }));
};

export const listBrandsForAdmin = async () => {
  const rows = await prisma.brand.findMany({
    select: adminSelect,
    orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
  });
  return rows.map(toAdminBrand);
};

export const createBrand = async (data: CreateBrandData) => {
  const nameKey = brandNameKey(data.name);
  await assertNameIsFree(nameKey);

  const last = await prisma.brand.aggregate({ _max: { displayOrder: true } });
  const row = await prisma.brand.create({
    data: {
      name: data.name,
      nameKey,
      slug: await freeSlug(brandSlug(data.name)),
      type: data.type,
      displayOrder: (last._max.displayOrder ?? -1) + 1,
    },
    select: adminSelect,
  });

  invalidateBrandCaches();
  return toAdminBrand(row);
};

export const updateBrand = async (id: string, data: UpdateBrandData) => {
  await assertBrandExists(id);

  const changes: Prisma.BrandUpdateInput = {};
  if (data.name !== undefined) {
    const nameKey = brandNameKey(data.name);
    await assertNameIsFree(nameKey, id);
    changes.name = data.name;
    changes.nameKey = nameKey;
  }
  if (data.type !== undefined) changes.type = data.type;
  if (data.isActive !== undefined) changes.isActive = data.isActive;

  const row = await prisma.brand.update({ where: { id }, data: changes, select: adminSelect });

  invalidateBrandCaches();
  return toAdminBrand(row);
};

export const hideBrand = async (id: string) => updateBrand(id, { isActive: false });

/** All positions are saved together, or none. */
export const reorderBrands = async ({ order }: ReorderBrandsData): Promise<void> => {
  const known = await prisma.brand.count({ where: { id: { in: order.map((item) => item.id) } } });
  if (known !== order.length) throw new NotFoundError("One or more brands not found");

  await prisma.$transaction(
    order.map((item) =>
      prisma.brand.update({
        where: { id: item.id },
        data: { displayOrder: item.displayOrder },
      }),
    ),
  );

  invalidateBrandCaches();
};
