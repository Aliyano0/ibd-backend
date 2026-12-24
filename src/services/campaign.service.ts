/**
 * Campaign service (spec 057 §3, §4, §8).
 *
 * Campaigns group sales and other deals under one name, slug and date window.
 * A deal in a campaign is live only while both the deal and the campaign are
 * live. Campaigns can have a homepage banner and their own page.
 */
import { prisma } from "@config/database.js";
import { BadRequestError, ConflictError, NotFoundError } from "@utils/errors.js";
import { cache, invalidateProductCache } from "@utils/cache.js";
import { afterDealChange } from "@services/deal-change.service.js";
import { getLiveSales } from "@services/pricing.service.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import type { Prisma } from "@prisma/client";

/** Public view of a campaign for the storefront. */
export interface PublicCampaign {
  id: string;
  name: string;
  slug: string;
  title: string | null;
  intro: string | null;
  heroImage: string | null;
  heroColor: string | null;
  bannerText: string | null;
  showOnHomepage: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  startsAt: Date;
  endsAt: Date | null;
  isActive: boolean;
  /** "live" now; "ended" once its end has passed (the page stays up, spec 054 FE 3). Never "scheduled": that is a 404. */
  status: "live" | "ended";
}

/** Admin view of a campaign. */
export interface AdminCampaign {
  id: string;
  name: string;
  slug: string;
  title: string | null;
  intro: string | null;
  heroImage: string | null;
  heroColor: string | null;
  bannerText: string | null;
  showOnHomepage: boolean;
  seoTitle: string | null;
  seoDescription: string | null;
  startsAt: Date;
  endsAt: Date | null;
  isActive: boolean;
  archivedAt: Date | null;
  saleCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const campaignSelect = {
  id: true,
  name: true,
  slug: true,
  title: true,
  intro: true,
  heroImage: true,
  heroColor: true,
  bannerText: true,
  showOnHomepage: true,
  seoTitle: true,
  seoDescription: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
  archivedAt: true,
  _count: { select: { sales: true } },
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CampaignSelect;

type CampaignRow = Prisma.CampaignGetPayload<{ select: typeof campaignSelect }>;

const toAdminCampaign = (row: CampaignRow): AdminCampaign => {
  const { _count, ...rest } = row;
  return {
    ...rest,
    saleCount: _count?.sales ?? 0,
  };
};

/** A campaign's slug must not collide with any existing storefront route (§8: reserved slugs). */
export const RESERVED_SLUGS = [
  // Storefront pages (ibd-frontend/app). Re-check this list when a top-level page is added.
  "about",
  "account",
  "brand",
  "bulk-order",
  "cart",
  "category",
  "checkout",
  "contact",
  "faq",
  "forgot-password",
  "login",
  "orders",
  "privacy-policy",
  "product",
  "products",
  "register",
  "reset-password",
  "review",
  "shipping-and-returns",
  "terms-and-conditions",
  "track-order",
  "user",
  "verify-email",
  // Files and special routes the storefront serves
  "sitemap",
  "robots",
  "manifest",
  "favicon",
  "opengraph-image",
  "homepage",
  // Planned or API-side names
  "categories",
  "track",
  "wishlist",
  "kits",
  "admin",
  "auth",
  "users",
  "health",
  "shipping-methods",
  "inquiries",
  "store-settings",
  "webhooks",
  "metrics",
  "api",
];

const assertSlugIsFree = async (slug: string, ownId?: string): Promise<void> => {
  const lower = slug.toLowerCase();
  if (RESERVED_SLUGS.includes(lower)) {
    throw new BadRequestError(
      `"${slug}" is a reserved storefront route and cannot be used as a campaign slug`,
    );
  }

  const existing = await prisma.campaign.findUnique({ where: { slug: lower } });
  if (!existing || existing.id === ownId) return;

  throw new ConflictError(`A campaign with the slug "${slug}" already exists`);
};

export const listCampaignsForAdmin = async (): Promise<AdminCampaign[]> => {
  const rows = await prisma.campaign.findMany({
    select: campaignSelect,
    orderBy: [{ startsAt: "desc" }, { name: "asc" }],
  });
  return rows.map(toAdminCampaign);
};

/** Timed sales, kits, quantity deals or spend and save: a campaign may hold any of them (spec 057 §1 decision 10). */
const anyDealSwitchOn = async (): Promise<boolean> =>
  (
    await Promise.all(
      (["timedSales", "kits", "quantityDeals", "spendAndSave"] as const).map((id) =>
        isFeatureEnabled(id),
      ),
    )
  ).some(Boolean);

const publicCampaignSelect = {
  id: true,
  name: true,
  slug: true,
  title: true,
  intro: true,
  heroImage: true,
  heroColor: true,
  bannerText: true,
  showOnHomepage: true,
  seoTitle: true,
  seoDescription: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
} satisfies Prisma.CampaignSelect;

type PublicCampaignRow = Prisma.CampaignGetPayload<{ select: typeof publicCampaignSelect }>;

const toPublicCampaign = (row: PublicCampaignRow, now: Date): PublicCampaign => ({
  ...row,
  status: row.endsAt && row.endsAt <= now ? "ended" : "live",
});

/** A campaign that is switched on, not archived and has started: live or ended. A future or off one is not public. */
const visibleCampaignWhere = (now: Date): Prisma.CampaignWhereInput => ({
  isActive: true,
  archivedAt: null,
  startsAt: { lte: now },
});

export const listCampaignsPublic = async (): Promise<PublicCampaign[]> => {
  // A campaign page can carry any deal type, so it is public while any of the four deal switches is on.
  if (!(await anyDealSwitchOn())) return [];

  const now = new Date();
  const rows = await prisma.campaign.findMany({
    where: {
      ...visibleCampaignWhere(now),
      OR: [{ endsAt: null }, { endsAt: { gt: now } }],
    },
    select: publicCampaignSelect,
    orderBy: [{ endsAt: "asc" }, { name: "asc" }],
  });
  return rows.map((row) => toPublicCampaign(row, now));
};

/**
 * Every slug the storefront may serve a page for (live and ended), so the top-level `/<slug>` route can answer
 * 404 for an unknown address without asking for a campaign (spec 054 FE 3). Cheap: two small columns.
 */
export const listCampaignSlugsPublic = async (): Promise<
  Array<{ slug: string; status: "live" | "ended"; endsAt: Date | null }>
> => {
  if (!(await anyDealSwitchOn())) return [];
  const now = new Date();
  const rows = await prisma.campaign.findMany({
    where: visibleCampaignWhere(now),
    select: { slug: true, endsAt: true },
    orderBy: { slug: "asc" },
  });
  return rows.map((row) => ({
    slug: row.slug,
    endsAt: row.endsAt,
    status: row.endsAt && row.endsAt <= now ? "ended" : "live",
  }));
};

export const getCampaignBySlug = async (slug: string): Promise<PublicCampaign> => {
  if (!(await anyDealSwitchOn())) {
    throw new NotFoundError("Campaign not found");
  }

  const now = new Date();
  const row = await prisma.campaign.findFirst({
    where: { slug: slug.toLowerCase(), ...visibleCampaignWhere(now) },
    select: publicCampaignSelect,
  });

  if (!row) {
    throw new NotFoundError("Campaign not found");
  }

  return toPublicCampaign(row, now);
};

/**
 * The products a live campaign puts on sale: the targets of its live sales (products, categories with their
 * subcategories, brands) as one product filter. `null` when the campaign is not live or has no live sale, so the
 * page shows an empty list instead of the whole shop. Prices are not decided here; the product list adds them.
 */
export const getCampaignProductScope = async (
  slug: string,
): Promise<Prisma.ProductWhereInput | null> => {
  const campaign = await getCampaignBySlug(slug);
  if (campaign.status !== "live") return null;

  const sales = (
    await getLiveSales({ now: new Date(), timedSalesEnabled: await isFeatureEnabled("timedSales") })
  ).filter((sale) => sale.campaignId === campaign.id);
  const products = [...new Set(sales.flatMap((sale) => sale.targets.products ?? []))];
  const categories = [...new Set(sales.flatMap((sale) => sale.targets.categories ?? []))];
  const brands = [...new Set(sales.flatMap((sale) => sale.targets.brands ?? []))];

  const any: Prisma.ProductWhereInput[] = [];
  if (products.length > 0) any.push({ id: { in: products } });
  // `getLiveSales` has already added each category's subcategories.
  if (categories.length > 0) any.push({ categories: { some: { categoryId: { in: categories } } } });
  // A hidden brand's products are not offered through it (spec 052), same as the brand filter.
  if (brands.length > 0) any.push({ brand: { is: { isActive: true, id: { in: brands } } } });
  return any.length > 0 ? { OR: any } : null;
};

export const getCampaignForAdmin = async (id: string): Promise<AdminCampaign> => {
  const row = await prisma.campaign.findUnique({
    where: { id },
    select: campaignSelect,
  });

  if (!row) {
    throw new NotFoundError("Campaign not found");
  }

  return toAdminCampaign(row);
};

export const createCampaign = async (data: {
  name: string;
  slug: string;
  title?: string | null | undefined;
  intro?: string | null | undefined;
  heroImage?: string | null | undefined;
  heroColor?: string | null | undefined;
  bannerText?: string | null | undefined;
  showOnHomepage?: boolean | undefined;
  seoTitle?: string | null | undefined;
  seoDescription?: string | null | undefined;
  startsAt: Date;
  endsAt?: Date | null | undefined;
  isActive?: boolean | undefined;
}): Promise<AdminCampaign> => {
  const slug = data.slug.trim().toLowerCase();
  await assertSlugIsFree(slug);

  // Validate dates: end after start (§8).
  if (data.endsAt && data.endsAt <= data.startsAt) {
    throw new BadRequestError("End date must be after start date");
  }

  const row = await prisma.campaign.create({
    data: {
      name: data.name.trim(),
      slug,
      title: data.title ?? null,
      intro: data.intro ?? null,
      heroImage: data.heroImage ?? null,
      heroColor: data.heroColor ?? null,
      bannerText: data.bannerText ?? null,
      showOnHomepage: data.showOnHomepage ?? false,
      seoTitle: data.seoTitle ?? null,
      seoDescription: data.seoDescription ?? null,
      startsAt: data.startsAt,
      endsAt: data.endsAt ?? null,
      isActive: data.isActive ?? true,
    },
    select: campaignSelect,
  });

  await afterDealChange("deal change");
  return toAdminCampaign(row);
};

export const updateCampaign = async (
  id: string,
  data: {
    name?: string | undefined;
    slug?: string | undefined;
    title?: string | null | undefined;
    intro?: string | null | undefined;
    heroImage?: string | null | undefined;
    heroColor?: string | null | undefined;
    bannerText?: string | null | undefined;
    showOnHomepage?: boolean | undefined;
    seoTitle?: string | null | undefined;
    seoDescription?: string | null | undefined;
    startsAt?: Date | undefined;
    endsAt?: Date | null | undefined;
    isActive?: boolean | undefined;
  },
): Promise<AdminCampaign> => {
  await getCampaignForAdmin(id); // throws if not found

  const changes: Prisma.CampaignUpdateInput = {};
  if (data.name !== undefined) changes.name = data.name.trim();
  if (data.slug !== undefined) {
    const slug = data.slug.trim().toLowerCase();
    await assertSlugIsFree(slug, id);
    changes.slug = slug;
  }
  if (data.title !== undefined) changes.title = data.title;
  if (data.intro !== undefined) changes.intro = data.intro;
  if (data.heroImage !== undefined) changes.heroImage = data.heroImage;
  if (data.heroColor !== undefined) changes.heroColor = data.heroColor;
  if (data.bannerText !== undefined) changes.bannerText = data.bannerText;
  if (data.showOnHomepage !== undefined) changes.showOnHomepage = data.showOnHomepage;
  if (data.seoTitle !== undefined) changes.seoTitle = data.seoTitle;
  if (data.seoDescription !== undefined) changes.seoDescription = data.seoDescription;
  if (data.startsAt !== undefined) changes.startsAt = data.startsAt;
  if (data.endsAt !== undefined) changes.endsAt = data.endsAt ?? null;
  if (data.isActive !== undefined) changes.isActive = data.isActive;

  // Validate dates if both are being set or one is being changed.
  const existing = await prisma.campaign.findUnique({
    where: { id },
    select: { startsAt: true, endsAt: true },
  });
  const startsAt = data.startsAt ?? existing!.startsAt;
  const endsAt = data.endsAt !== undefined ? data.endsAt : existing!.endsAt;
  if (endsAt && endsAt <= startsAt) {
    throw new BadRequestError("End date must be after start date");
  }

  const row = await prisma.campaign.update({
    where: { id },
    data: changes,
    select: campaignSelect,
  });

  await afterDealChange("deal change");
  return toAdminCampaign(row);
};

export const switchCampaign = async (id: string, isActive: boolean): Promise<AdminCampaign> => {
  const row = await prisma.campaign.update({
    where: { id },
    data: { isActive },
    select: campaignSelect,
  });

  await afterDealChange("deal change");
  return toAdminCampaign(row);
};

export const archiveCampaign = async (id: string): Promise<void> => {
  const row = await prisma.campaign.findUnique({
    where: { id },
    select: { id: true, isActive: true },
  });
  if (!row) throw new NotFoundError("Campaign not found");

  await prisma.campaign.update({
    where: { id },
    data: { isActive: false, archivedAt: new Date() },
  });

  await afterDealChange("deal change");
};

export const copyCampaign = async (
  id: string,
  newName: string,
  newSlug: string,
): Promise<AdminCampaign> => {
  const original = await prisma.campaign.findUnique({
    where: { id },
    select: campaignSelect,
  });
  if (!original) throw new NotFoundError("Campaign not found");

  const slug = newSlug.trim().toLowerCase();
  await assertSlugIsFree(slug);

  const row = await prisma.campaign.create({
    data: {
      name: newName.trim(),
      slug,
      title: original.title,
      intro: original.intro,
      heroImage: original.heroImage,
      heroColor: original.heroColor,
      bannerText: original.bannerText,
      showOnHomepage: false, // copies start off the homepage
      seoTitle: original.seoTitle,
      seoDescription: original.seoDescription,
      startsAt: original.startsAt,
      endsAt: original.endsAt,
      isActive: false, // copies start off
    },
    select: campaignSelect,
  });

  await afterDealChange("deal change");
  return toAdminCampaign(row);
};

/** Cache key helper for the public campaign list. */
export const campaignCacheKeys = {
  list: () => "campaigns:list",
  bySlug: (slug: string) => `campaigns:slug:${slug}`,
};

/** Clear campaign-related caches after any campaign write. */
export const invalidateCampaignCaches = (): void => {
  cache.delete(campaignCacheKeys.list());
  cache.deletePattern("campaigns:slug:*");
  invalidateProductCache();
};
