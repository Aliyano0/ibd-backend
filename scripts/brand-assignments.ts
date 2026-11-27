/**
 * Spec 052 §8: the approved brand for each existing product, and the logic that applies it. Run it through
 * `scripts/assign-brands.ts`.
 *
 * It only adds: it creates brands that are missing and fills empty product brands. What an admin has set in the
 * dashboard (a product's brand, a hidden brand, a brand's type) stays as it is.
 */
import type { BrandType, PrismaClient } from "@prisma/client";
import { brandNameKey, brandSlug } from "../src/utils/brand-name.js";
import { databaseHosts, isLocalHost } from "../src/utils/database-host.js";

export interface ApprovedBrand {
  name: string;
  type: BrandType;
  /** Product slugs. */
  products: string[];
}

/**
 * Approved by the owner on 2026-11-27 (spec §8.1). Built from a copy of the dev catalogue. Alphabetical, which
 * becomes the starting order of the storefront filter.
 */
export const APPROVED_BRANDS: ApprovedBrand[] = [
  { name: "BLC", type: "BRAND", products: ["a4-paper-blc-70g"] },
  {
    name: "Casio",
    type: "BRAND",
    products: [
      "casio-fx82ms-scientific-calculator",
      "casio-fx991es-plus-2nd-edition",
      "casio-scientific-calculator",
    ],
  },
  { name: "Citifree", type: "BRAND", products: ["citifree-calculator-ct-140e"] },
  { name: "Crown", type: "BRAND", products: ["office-attendance-register"] },
  {
    name: "Dollar",
    type: "BRAND",
    products: ["dollar-board-ink-15ml", "dollar-my-pencil", "dollar-pointers-wow-fineliner"],
  },
  { name: "Dux", type: "BRAND", products: ["dux-jumbo-colour-pencil"] },
  { name: "EcoTone", type: "BRAND", products: ["ecotone-laser-toner"] },
  { name: "Euro Pen", type: "BRAND", products: ["money-tester-pen"] },
  { name: "Fuji", type: "BRAND", products: ["fuji-gun-tacker-stapler"] },
  { name: "Garden", type: "BRAND", products: ["snow-spray"] },
  { name: "Goldfish", type: "BRAND", products: ["goldfish-colour-pencil"] },
  { name: "Kids Wish", type: "BRAND", products: ["kids-wish-fomic-clay"] },
  { name: "M&G", type: "BRAND", products: ["m-g-writing-pencil"] },
  { name: "Mercury", type: "BRAND", products: ["mercury-stapler"] },
  { name: "Osaka", type: "BRAND", products: ["osaka-tape"] },
  { name: "Oxford", type: "PUBLISHER", products: ["countdown-math", "oxford-salam-islamiyat"] },
  { name: "PASBAN", type: "BRAND", products: ["mouse-rat-trap-book"] },
  { name: "Pilot", type: "BRAND", products: ["pilot-master-board-marker"] },
  { name: "POLO", type: "BRAND", products: ["sticky-notes"] },
  { name: "SHENGHAN", type: "BRAND", products: ["spiral-notebook-70g-indonesia-paper"] },
  { name: "Shiny", type: "BRAND", products: ["shiny-round-stamp"] },
  {
    name: "STD",
    type: "BRAND",
    products: ["std-h-30-full-metal-hole-punch", "std-heavy-duty-hole-punch-machine"],
  },
  { name: "Tuff", type: "BRAND", products: ["hot-glue-sticks-60qty"] },
];

export interface DescriptionFix {
  slug: string;
  from: string;
  to: string;
}

export const DESCRIPTION_FIXES: DescriptionFix[] = [
  { slug: "citifree-calculator-ct-140e", from: "CTIFREE", to: "Citifree" },
];

export interface BrandSnapshot {
  brands: Array<{
    id: string;
    name: string;
    nameKey: string;
    slug: string;
    type: BrandType;
    isActive: boolean;
    displayOrder: number;
  }>;
  products: Array<{
    id: string;
    slug: string;
    name: string;
    description: string | null;
    brandId: string | null;
    isActive: boolean;
  }>;
}

export interface BrandPlan {
  create: Array<{
    name: string;
    nameKey: string;
    slug: string;
    type: BrandType;
    displayOrder: number;
  }>;
  /** `brandId` is empty for a brand that `create` will make; `nameKey` identifies it. */
  assign: Array<{
    productId: string;
    productSlug: string;
    brandName: string;
    nameKey: string;
    brandId: string | null;
  }>;
  fixes: Array<{ productId: string; productSlug: string; before: string; after: string }>;
  /** Things left alone on purpose, for the person running the script. */
  notes: string[];
  /** In the approved list, but not in this database. */
  missing: string[];
  /** Active products that have no brand and are not in the list: they stay blank. */
  unlisted: string[];
}

export const planBrandAssignments = (
  snapshot: BrandSnapshot,
  approved: ApprovedBrand[],
  descriptionFixes: DescriptionFix[],
): BrandPlan => {
  const plan: BrandPlan = {
    create: [],
    assign: [],
    fixes: [],
    notes: [],
    missing: [],
    unlisted: [],
  };
  const products = new Map(snapshot.products.map((product) => [product.slug, product]));
  const brandsById = new Map(snapshot.brands.map((brand) => [brand.id, brand]));
  const takenSlugs = new Set(snapshot.brands.map((brand) => brand.slug));
  let nextOrder = Math.max(-1, ...snapshot.brands.map((brand) => brand.displayOrder)) + 1;

  for (const entry of approved) {
    const nameKey = brandNameKey(entry.name);
    const existing = snapshot.brands.find((brand) => brand.nameKey === nameKey);
    const before = plan.assign.length;

    if (existing && existing.type !== entry.type) {
      plan.notes.push(
        `"${existing.name}" stays a ${existing.type}, as set in the dashboard (approved list: ${entry.type}).`,
      );
    }

    for (const slug of entry.products) {
      const product = products.get(slug);
      if (!product) {
        plan.missing.push(slug);
      } else if (product.brandId) {
        if (product.brandId !== existing?.id) {
          const current = brandsById.get(product.brandId)?.name ?? "another brand";
          plan.notes.push(`${slug} keeps "${current}" (approved list: "${entry.name}").`);
        }
      } else if (existing && !existing.isActive) {
        plan.notes.push(`"${existing.name}" is hidden, so ${slug} is not assigned.`);
      } else {
        plan.assign.push({
          productId: product.id,
          productSlug: slug,
          brandName: existing?.name ?? entry.name,
          nameKey,
          brandId: existing?.id ?? null,
        });
      }
    }

    if (!existing && plan.assign.length > before) {
      const base = brandSlug(entry.name);
      let slug = base;
      for (let number = 2; takenSlugs.has(slug); number += 1) slug = `${base}-${number}`;
      takenSlugs.add(slug);
      plan.create.push({
        name: entry.name,
        nameKey,
        slug,
        type: entry.type,
        displayOrder: nextOrder,
      });
      nextOrder += 1;
    }
  }

  for (const fix of descriptionFixes) {
    const product = products.get(fix.slug);
    if (product?.description?.includes(fix.from)) {
      plan.fixes.push({
        productId: product.id,
        productSlug: fix.slug,
        before: product.description,
        after: product.description.replaceAll(fix.from, fix.to),
      });
    }
  }

  const listed = new Set(approved.flatMap((entry) => entry.products));
  plan.unlisted = snapshot.products
    .filter((product) => product.isActive && !product.brandId && !listed.has(product.slug))
    .map((product) => product.slug)
    .sort();

  return plan;
};

export const loadBrandSnapshot = async (prisma: PrismaClient): Promise<BrandSnapshot> => ({
  brands: await prisma.brand.findMany({
    select: {
      id: true,
      name: true,
      nameKey: true,
      slug: true,
      type: true,
      isActive: true,
      displayOrder: true,
    },
  }),
  products: await prisma.product.findMany({
    select: {
      id: true,
      slug: true,
      name: true,
      description: true,
      brandId: true,
      isActive: true,
    },
  }),
});

/**
 * Writes a plan, all or nothing. Each update repeats its condition (brand still empty, description unchanged), so an
 * edit made in the dashboard after the plan was read is not overwritten.
 */
export const applyBrandPlan = (prisma: PrismaClient, plan: BrandPlan) =>
  prisma.$transaction(
    async (tx) => {
      const createdIds = new Map<string, string>();
      for (const brand of plan.create) {
        const row = await tx.brand.create({ data: brand, select: { id: true } });
        createdIds.set(brand.nameKey, row.id);
      }

      let assigned = 0;
      for (const item of plan.assign) {
        const brandId = item.brandId ?? createdIds.get(item.nameKey);
        if (!brandId) throw new Error(`No brand for ${item.productSlug}`);
        const result = await tx.product.updateMany({
          where: { id: item.productId, brandId: null },
          data: { brandId },
        });
        assigned += result.count;
      }

      let fixed = 0;
      for (const fix of plan.fixes) {
        const result = await tx.product.updateMany({
          where: { id: fix.productId, description: fix.before },
          data: { description: fix.after },
        });
        fixed += result.count;
      }

      return { created: createdIds.size, assigned, fixed };
    },
    // Dozens of statements to a database far away take longer than Prisma's 5 s default.
    { maxWait: 10_000, timeout: 120_000 },
  );

export interface ScriptOptions {
  apply: boolean;
  confirmHost: string | undefined;
}

export const parseArguments = (args: string[]): ScriptOptions => {
  const options: ScriptOptions = { apply: false, confirmHost: undefined };
  for (const arg of args) {
    if (arg === "--apply") options.apply = true;
    else if (arg.startsWith("--confirm-host=")) {
      options.confirmHost = arg.slice("--confirm-host=".length);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
};

/**
 * Returns "host/database" for display. Throws when no database is named, or when asked to write to a database on
 * another machine without its host being repeated. Never puts the connection string in a message.
 */
export const checkTarget = (connectionString: string | undefined, options: ScriptOptions) => {
  if (!connectionString) {
    throw new Error(
      "Name the database in the shell: DIRECT_URL=postgresql://… (this script does not read .env).",
    );
  }
  const hosts = databaseHosts(connectionString);
  let port = "";
  let database = "";
  try {
    const url = new URL(connectionString);
    port = url.port ? `:${url.port}` : "";
    database = url.pathname;
  } catch {
    // `databaseHosts` already reports an unreadable address.
  }

  const confirmed = options.confirmHost?.trim().toLowerCase();
  const unconfirmed = hosts.filter((host) => !isLocalHost(host) && host !== confirmed);
  if (options.apply && unconfirmed.length > 0) {
    throw new Error(
      `Nothing was written. This database is not on this machine. To write to it, add --confirm-host=${unconfirmed[0]}`,
    );
  }
  return `${hosts.join(",")}${port}${database}`;
};
