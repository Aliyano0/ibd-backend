/**
 * Kit service (spec 057 §4, §6, §8): a fixed set of products sold at one set price.
 *
 * Admin API (create, edit, switch, archive, copy, preview), the part rules, availability, the "you save" figure and
 * the public reads. Putting kits in the cart and the order is 4b; the price split is `kit-pricing.ts`.
 *
 * - A part is a product with a quantity. A product with options is either **fixed** to one option or the shopper
 *   **chooses** among its active options; the kit price is the same for every choice.
 * - A kit is available when every part is active and in stock; its stock is the tightest part.
 * - "You save" = the parts' current best single-unit prices (sale applied, quantity deals not; the cheapest
 *   active option for a part the shopper chooses, so it is never overstated) minus the kit price, shown only above zero.
 * - A used kit is archived, never deleted.
 */
import { prisma } from "@config/database.js";
import { BadRequestError, ConflictError, NotFoundError } from "@utils/errors.js";
import { getSalePricingMap } from "@services/pricing.service.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import { isCampaignLive } from "@services/live-deals.service.js";
import { assertEndAfterStart, assertInsideCampaign } from "@services/deal-campaign.js";
import { afterBasketDealChange } from "@services/deal-change.service.js";
import { kitAvailableQuantity } from "@services/kit-pricing.js";
import type { Prisma } from "@prisma/client";

// ───────────────────────── Types ─────────────────────────

export interface KitPartInput {
  productId: string;
  variantId?: string | null | undefined;
  shopperChoosesOption?: boolean | undefined;
  quantity: number;
}

export interface KitInput {
  name: string;
  slug: string;
  description?: string | null | undefined;
  images?: string[] | undefined;
  price: number;
  items: KitPartInput[];
  startsAt?: Date | null | undefined;
  endsAt?: Date | null | undefined;
  isActive?: boolean | undefined;
  campaignId?: string | null | undefined;
}

/** An option the shopper may choose for a part. */
export interface KitPartOption {
  id: string;
  name: string;
  attributes: unknown;
  regularPrice: number;
  salePrice: number | null;
  stockQuantity: number;
  inStock: boolean;
}

/** One part of a kit as the screens need it, with today's prices and stock. */
export interface KitPartView {
  /** The stored part's id; null while previewing */
  id: string | null;
  productId: string;
  productName: string;
  productSlug: string;
  image: string | null;
  productActive: boolean;
  quantity: number;
  shopperChoosesOption: boolean;
  variantId: string | null;
  variantName: string | null;
  /** The active options a shopper chooses from (only for a part the shopper chooses) */
  options: KitPartOption[];
  /** Regular price of one unit (the fixed option, or the plain product; the cheapest active option if chosen) */
  regularUnitPrice: number;
  /** Today's best single-unit price: a live sale applied, quantity deals not */
  bestUnitPrice: number;
  /** Units in stock (the best option when the shopper chooses) */
  stock: number;
  /** Active and holding at least the quantity one kit needs */
  available: boolean;
  /** The options the shopper chooses between have different prices (the kit price is the same for all) */
  optionsDiffer: boolean;
}

export interface KitFigures {
  parts: KitPartView[];
  /** Sum of the parts' regular single-unit prices × quantity */
  regularTotal: number;
  /** Sum of the parts' best single-unit prices × quantity */
  singleUnitTotal: number;
  /** `singleUnitTotal` − kit price, shown only above zero; null otherwise */
  saving: number | null;
  /** Whole kits the stock allows (the tightest part); 0 when a part is inactive */
  availableQuantity: number;
  available: boolean;
  warnings: string[];
}

export interface AdminKit extends KitFigures {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  images: string[];
  price: number;
  startsAt: Date | null;
  endsAt: Date | null;
  isActive: boolean;
  campaignId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface KitPreview extends KitFigures {
  kit: {
    name: string;
    slug: string;
    price: number;
    startsAt: Date | null;
    endsAt: Date | null;
  };
}

// ───────────────────────── Parts ─────────────────────────

interface LoadedPart {
  input: KitPartInput & { id?: string };
  product: {
    id: string;
    name: string;
    slug: string;
    price: unknown;
    isActive: boolean;
    stockQuantity: number;
    images: Array<{ url: string }>;
    variants: Array<{
      id: string;
      name: string;
      price: unknown;
      isActive: boolean;
      stockQuantity: number;
      attributes: unknown;
    }>;
  } | null;
}

const loadParts = async (inputs: Array<KitPartInput & { id?: string }>): Promise<LoadedPart[]> => {
  const ids = [...new Set(inputs.map((input) => input.productId))];
  const products =
    ids.length === 0
      ? []
      : await prisma.product.findMany({
          where: { id: { in: ids } },
          select: {
            id: true,
            name: true,
            slug: true,
            price: true,
            isActive: true,
            stockQuantity: true,
            images: { take: 1, orderBy: { displayOrder: "asc" }, select: { url: true } },
            variants: {
              select: {
                id: true,
                name: true,
                price: true,
                isActive: true,
                stockQuantity: true,
                attributes: true,
              },
              orderBy: { createdAt: "asc" },
            },
          },
        });
  const byId = new Map(products.map((product) => [product.id, product]));
  return inputs.map((input) => ({ input, product: byId.get(input.productId) ?? null }));
};

/** The rules that need the database. An empty list means the parts are fine to save. */
const partProblems = (loaded: LoadedPart[]): string[] => {
  const problems: string[] = [];
  for (const { input, product } of loaded) {
    if (!product) {
      problems.push(`Product ${input.productId} was not found`);
      continue;
    }
    const activeOptions = product.variants.filter((option) => option.isActive);
    if (product.variants.length === 0 && (input.variantId || input.shopperChoosesOption)) {
      problems.push(`"${product.name}" has no options, so a part cannot name or offer one`);
    }
    if (input.variantId) {
      const option = product.variants.find((candidate) => candidate.id === input.variantId);
      if (!option) problems.push(`That option does not belong to "${product.name}"`);
      else if (!option.isActive)
        problems.push(`The option "${option.name}" of "${product.name}" is switched off`);
    } else if (input.shopperChoosesOption) {
      if (activeOptions.length === 0) {
        problems.push(`"${product.name}" has no active option for the shopper to choose`);
      }
    } else if (activeOptions.length > 0) {
      problems.push(
        `"${product.name}" has options: fix one option for this part, or let the shopper choose`,
      );
    }
  }
  return problems;
};

const describeParts = async (
  loaded: LoadedPart[],
  kitPrice: number,
): Promise<KitFigures & { problems: string[] }> => {
  const problems = partProblems(loaded);

  // Today's sale prices, option by option (a sale wins over nothing; quantity deals never apply in a kit).
  const salePricing = await getSalePricingMap(
    loaded
      .filter((entry) => entry.product)
      .map((entry) => ({
        id: entry.product!.id,
        price: Number(entry.product!.price),
        variants: entry
          .product!.variants.filter((option) => option.isActive)
          .map((option) => ({ id: option.id, price: Number(option.price) })),
      })),
  );

  const warnings: string[] = [];
  const parts: KitPartView[] = [];

  for (const { input, product } of loaded) {
    if (!product) continue;
    const sale = salePricing.get(product.id);
    const chooses = input.shopperChoosesOption === true;
    const fixed = input.variantId
      ? product.variants.find((o) => o.id === input.variantId)
      : undefined;

    const optionView = (option: (typeof product.variants)[number]): KitPartOption => {
      const regular = Number(option.price);
      const salePrice = sale?.variants[option.id]?.salePrice ?? null;
      return {
        id: option.id,
        name: option.name,
        attributes: option.attributes,
        regularPrice: regular,
        salePrice,
        stockQuantity: option.stockQuantity,
        inStock: option.stockQuantity >= input.quantity,
      };
    };

    let options: KitPartOption[] = [];
    let regularUnitPrice = Number(product.price);
    let bestUnitPrice = sale?.salePrice ?? Number(product.price);
    let stock = product.stockQuantity;
    let optionsDiffer = false;
    let active = product.isActive;

    if (fixed) {
      regularUnitPrice = Number(fixed.price);
      bestUnitPrice = sale?.variants[fixed.id]?.salePrice ?? regularUnitPrice;
      stock = fixed.stockQuantity;
      active = active && fixed.isActive;
    } else if (chooses) {
      options = product.variants.filter((option) => option.isActive).map(optionView);
      if (options.length > 0) {
        regularUnitPrice = Math.min(...options.map((o) => o.regularPrice));
        bestUnitPrice = Math.min(...options.map((o) => o.salePrice ?? o.regularPrice));
        stock = Math.max(...options.map((o) => o.stockQuantity));
        optionsDiffer = new Set(options.map((o) => o.regularPrice)).size > 1;
      } else {
        active = false;
        stock = 0;
      }
    }

    const available = active && stock >= input.quantity;
    parts.push({
      id: input.id ?? null,
      productId: product.id,
      productName: product.name,
      productSlug: product.slug,
      image: product.images[0]?.url ?? null,
      productActive: product.isActive,
      quantity: input.quantity,
      shopperChoosesOption: chooses,
      variantId: fixed?.id ?? null,
      variantName: fixed?.name ?? null,
      options,
      regularUnitPrice,
      bestUnitPrice,
      stock: active ? stock : 0,
      available,
      optionsDiffer,
    });

    if (!product.isActive)
      warnings.push(`"${product.name}" is switched off, so the kit is unavailable.`);
    else if (!available) warnings.push(`"${product.name}" is out of stock for this kit.`);
    if (optionsDiffer) {
      warnings.push(
        `The options of "${product.name}" differ in price. The kit price is the same for every choice, so the saving differs too.`,
      );
    }
  }

  const regularTotal = parts.reduce((sum, part) => sum + part.regularUnitPrice * part.quantity, 0);
  const singleUnitTotal = parts.reduce((sum, part) => sum + part.bestUnitPrice * part.quantity, 0);
  const rawSaving = singleUnitTotal - kitPrice;
  const saving = rawSaving > 0 ? rawSaving : null;
  if (parts.length > 0 && saving === null) {
    warnings.push(
      "The kit costs as much as buying its parts one by one (or more), so no saving is shown. Lower the price or it will not look like a deal.",
    );
  }

  const availableQuantity = parts.every((part) => part.productActive)
    ? kitAvailableQuantity(parts.map((part) => ({ quantity: part.quantity, stock: part.stock })))
    : 0;

  return {
    parts,
    regularTotal,
    singleUnitTotal,
    saving,
    availableQuantity,
    available: parts.length > 0 && parts.every((part) => part.available) && availableQuantity >= 1,
    warnings,
    problems,
  };
};

// ───────────────────────── Rows ─────────────────────────

const kitSelect = {
  id: true,
  name: true,
  slug: true,
  description: true,
  images: true,
  price: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
  campaignId: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
  items: {
    select: {
      id: true,
      productId: true,
      variantId: true,
      shopperChoosesOption: true,
      quantity: true,
    },
    orderBy: { id: "asc" },
  },
} satisfies Prisma.KitSelect;

type KitRow = Prisma.KitGetPayload<{ select: typeof kitSelect }>;

const toInputs = (row: KitRow): Array<KitPartInput & { id: string }> =>
  row.items.map((item) => ({
    id: item.id,
    productId: item.productId,
    variantId: item.variantId,
    shopperChoosesOption: item.shopperChoosesOption,
    quantity: item.quantity,
  }));

const toAdminKit = async (row: KitRow): Promise<AdminKit> => {
  const price = Number(row.price);
  const figures = await describeParts(await loadParts(toInputs(row)), price);
  const { problems: _problems, ...rest } = figures;
  void _problems;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    images: row.images,
    price,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    isActive: row.isActive,
    campaignId: row.campaignId ?? null,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...rest,
  };
};

const assertSlugIsFree = async (slug: string, ownId?: string): Promise<void> => {
  const existing = await prisma.kit.findUnique({ where: { slug }, select: { id: true } });
  if (existing && existing.id !== ownId) {
    throw new ConflictError(`A kit with the slug "${slug}" already exists`);
  }
};

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: string }).code === "P2002";

const partCreateData = (items: KitPartInput[]) =>
  items.map((item) => ({
    productId: item.productId,
    variantId: item.variantId ?? null,
    shopperChoosesOption: item.shopperChoosesOption === true,
    quantity: item.quantity,
  }));

// ───────────────────────── Admin ─────────────────────────

export const listKitsForAdmin = async (): Promise<AdminKit[]> => {
  const rows = await prisma.kit.findMany({
    select: kitSelect,
    orderBy: [{ createdAt: "desc" }, { name: "asc" }],
  });
  return Promise.all(rows.map(toAdminKit));
};

export const getKitForAdmin = async (id: string): Promise<AdminKit> => {
  const row = await prisma.kit.findUnique({ where: { id }, select: kitSelect });
  if (!row) throw new NotFoundError("Kit not found");
  return toAdminKit(row);
};

const assertPartsFine = (problems: string[]): void => {
  if (problems.length > 0) throw new BadRequestError(problems.join(". "));
};

export const createKit = async (data: KitInput): Promise<AdminKit> => {
  assertEndAfterStart(data.startsAt ?? new Date(0), data.endsAt);
  await assertInsideCampaign(data.campaignId, data.startsAt, data.endsAt, "kit");
  await assertSlugIsFree(data.slug);
  assertPartsFine((await describeParts(await loadParts(data.items), data.price)).problems);

  try {
    const row = await prisma.kit.create({
      data: {
        name: data.name.trim(),
        slug: data.slug,
        description: data.description?.trim() || null,
        images: data.images ?? [],
        price: data.price,
        startsAt: data.startsAt ?? null,
        endsAt: data.endsAt ?? null,
        isActive: data.isActive ?? true,
        campaignId: data.campaignId ?? null,
        items: { create: partCreateData(data.items) },
      },
      select: kitSelect,
    });
    await afterBasketDealChange();
    return toAdminKit(row);
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ConflictError(`A kit with the slug "${data.slug}" already exists`);
    throw error;
  }
};

export const updateKit = async (
  id: string,
  data: { [K in keyof KitInput]?: KitInput[K] | undefined },
): Promise<AdminKit> => {
  const existing = await prisma.kit.findUnique({ where: { id }, select: kitSelect });
  if (!existing) throw new NotFoundError("Kit not found");

  const startsAt = data.startsAt !== undefined ? data.startsAt : existing.startsAt;
  const endsAt = data.endsAt !== undefined ? data.endsAt : existing.endsAt;
  assertEndAfterStart(startsAt ?? new Date(0), endsAt);
  const campaignId = data.campaignId !== undefined ? data.campaignId : existing.campaignId;
  await assertInsideCampaign(campaignId, startsAt, endsAt, "kit");
  if (data.slug !== undefined) await assertSlugIsFree(data.slug, id);

  const price = data.price ?? Number(existing.price);
  if (data.items !== undefined) {
    assertPartsFine((await describeParts(await loadParts(data.items), price)).problems);
  }

  const changes: Prisma.KitUncheckedUpdateInput = {};
  if (data.name !== undefined) changes.name = data.name.trim();
  if (data.slug !== undefined) changes.slug = data.slug;
  if (data.description !== undefined) changes.description = data.description?.trim() || null;
  if (data.images !== undefined) changes.images = data.images;
  if (data.price !== undefined) changes.price = data.price;
  if (data.startsAt !== undefined) changes.startsAt = data.startsAt ?? null;
  if (data.endsAt !== undefined) changes.endsAt = data.endsAt ?? null;
  if (data.isActive !== undefined) changes.isActive = data.isActive;
  if (data.campaignId !== undefined) changes.campaignId = data.campaignId ?? null;

  try {
    const row = await prisma.$transaction(async (tx) => {
      if (data.items !== undefined) {
        await tx.kitItem.deleteMany({ where: { kitId: id } });
        await tx.kitItem.createMany({
          data: partCreateData(data.items).map((item) => ({ ...item, kitId: id })),
        });
      }
      return tx.kit.update({ where: { id }, data: changes, select: kitSelect });
    });
    await afterBasketDealChange();
    return toAdminKit(row);
  } catch (error) {
    if (isUniqueViolation(error)) throw new ConflictError(`A kit with that slug already exists`);
    throw error;
  }
};

export const switchKit = async (id: string, isActive: boolean): Promise<AdminKit> => {
  const existing = await prisma.kit.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new NotFoundError("Kit not found");
  const row = await prisma.kit.update({ where: { id }, data: { isActive }, select: kitSelect });
  await afterBasketDealChange();
  return toAdminKit(row);
};

export const archiveKit = async (id: string): Promise<void> => {
  const existing = await prisma.kit.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new NotFoundError("Kit not found");
  await prisma.kit.update({ where: { id }, data: { isActive: false, archivedAt: new Date() } });
  await afterBasketDealChange();
};

export const copyKit = async (id: string, newName: string, newSlug: string): Promise<AdminKit> => {
  const original = await prisma.kit.findUnique({ where: { id }, select: kitSelect });
  if (!original) throw new NotFoundError("Kit not found");
  await assertSlugIsFree(newSlug);
  try {
    const row = await prisma.kit.create({
      data: {
        name: newName.trim(),
        slug: newSlug,
        description: original.description,
        images: original.images,
        price: original.price,
        startsAt: original.startsAt,
        endsAt: original.endsAt,
        isActive: false, // copies start off
        campaignId: null, // and outside any campaign
        items: { create: partCreateData(toInputs(original)) },
      },
      select: kitSelect,
    });
    await afterBasketDealChange();
    return toAdminKit(row);
  } catch (error) {
    if (isUniqueViolation(error))
      throw new ConflictError(`A kit with the slug "${newSlug}" already exists`);
    throw error;
  }
};

/**
 * What a proposed kit would look like (§8 preview): its parts with today's prices and stock, the saving, how many
 * kits the stock allows, and every warning. Part problems are returned as warnings so the screen can show them
 * while the admin is still editing; saving refuses them.
 */
export const previewKit = async (data: KitInput): Promise<KitPreview> => {
  const figures = await describeParts(await loadParts(data.items), data.price);
  const warnings = [...figures.problems, ...figures.warnings];
  if (!(await isFeatureEnabled("kits"))) {
    warnings.push("The Kits switch is off, so no kit is live yet.");
  }
  const { problems: _problems, ...rest } = figures;
  void _problems;
  return {
    kit: {
      name: data.name,
      slug: data.slug,
      price: data.price,
      startsAt: data.startsAt ?? null,
      endsAt: data.endsAt ?? null,
    },
    ...rest,
    warnings,
  };
};

// ───────────────────────── Live and public ─────────────────────────

/** A live kit row with its campaign (the address of the campaign page, and the campaign's own window). */
export type LiveKitRow = KitRow & {
  campaign: { slug: string; isActive: boolean; startsAt: Date; endsAt: Date | null } | null;
};

/** Live rules (§3): the type switch, the kit's own switch, archive, its window (both ends optional) and its campaign. */
export const getLiveKitRows = async (now: Date = new Date()): Promise<LiveKitRow[]> => {
  if (!(await isFeatureEnabled("kits"))) return [];
  const rows = await prisma.kit.findMany({
    where: { isActive: true, archivedAt: null },
    select: {
      ...kitSelect,
      campaign: { select: { slug: true, isActive: true, startsAt: true, endsAt: true } },
    },
  });
  return rows.filter((row) => {
    if (row.startsAt && now < row.startsAt) return false;
    if (row.endsAt && now >= row.endsAt) return false;
    return isCampaignLive(now, row.campaign);
  });
};

/** What a shopper sees of a kit. Images fall back to the first image of each part. */
export interface PublicKit {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  images: string[];
  price: number;
  endsAt: Date | null;
  /** Address of the campaign page this kit belongs to (spec 054 FE 5c); null for a kit outside any campaign */
  campaignSlug: string | null;
  /** Every part active and in stock */
  available: boolean;
  /** Whole kits the stock allows */
  availableQuantity: number;
  /** What the shopper saves against buying the parts one by one; null unless above zero */
  saving: number | null;
  singleUnitTotal: number;
  parts: Array<{
    id: string | null;
    productId: string;
    productName: string;
    productSlug: string;
    image: string | null;
    quantity: number;
    shopperChoosesOption: boolean;
    variantId: string | null;
    variantName: string | null;
    /** The options to choose from, for a part the shopper chooses */
    options: Array<{ id: string; name: string; attributes: unknown; inStock: boolean }>;
  }>;
}

const toPublicKit = async (row: LiveKitRow): Promise<PublicKit> => {
  const price = Number(row.price);
  const figures = await describeParts(await loadParts(toInputs(row)), price);
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    images:
      row.images.length > 0
        ? row.images
        : figures.parts.map((part) => part.image).filter((url) => url !== null),
    price,
    endsAt: row.endsAt,
    campaignSlug: row.campaign?.slug ?? null,
    available: figures.available,
    availableQuantity: figures.availableQuantity,
    saving: figures.saving,
    singleUnitTotal: figures.singleUnitTotal,
    parts: figures.parts.map((part) => ({
      id: part.id,
      productId: part.productId,
      productName: part.productName,
      productSlug: part.productSlug,
      image: part.image,
      quantity: part.quantity,
      shopperChoosesOption: part.shopperChoosesOption,
      variantId: part.variantId,
      variantName: part.variantName,
      options: part.options.map((option) => ({
        id: option.id,
        name: option.name,
        attributes: option.attributes,
        inStock: option.inStock,
      })),
    })),
  };
};

export const listKitsPublic = async (): Promise<PublicKit[]> => {
  const rows = await getLiveKitRows();
  return Promise.all(rows.map(toPublicKit));
};

export const getKitBySlugPublic = async (slug: string): Promise<PublicKit> => {
  const row = (await getLiveKitRows()).find((candidate) => candidate.slug === slug);
  if (!row) throw new NotFoundError("Kit not found");
  return toPublicKit(row);
};
