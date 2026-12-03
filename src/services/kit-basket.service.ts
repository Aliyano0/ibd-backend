/**
 * Kits in a basket (spec 057 §6, §8): resolving what the shopper asked for, and turning it into order lines.
 *
 * One resolver for the quote, the web order, the account cart, a saved checkout and manual orders, so they agree.
 * A request is `{ kitId, quantity, choices }`: `quantity` kits that share one set of `choices` (the option picked
 * for each part the shopper chooses, keyed by the part's id). Picking differently is a second request.
 *
 * - A kit is orderable when it is live (§3), every part is active and the stock covers `quantity` kits.
 * - No other deal or code applies inside a kit; the kit price is the same whatever the choices.
 * - In an order each part is its own line, all sharing a `kitGroupId`. The kit price is split over the parts in
 *   proportion to their regular prices so the lines add up to the kit price exactly (`splitKitPrice`). For these
 *   lines `totalPrice` is the truth; `unitPrice` is the share per unit, rounded for display.
 */
import crypto from "node:crypto";
import { prisma } from "@config/database.js";
import { BadRequestError } from "@utils/errors.js";
import { getLiveKitRows } from "@services/kit.service.js";
import { splitKitPrice, toPaisa } from "@services/kit-pricing.js";

/** The most kits one line may hold (owner, 2026-12-02). To buy more, add the kit again. */
export const MAX_KITS_PER_LINE = 10;

export interface KitRequest {
  kitId: string;
  quantity: number;
  /** Part id → the option chosen for it. Only parts the shopper chooses need an entry. */
  choices?: Record<string, string> | undefined;
}

export type KitIssueReason =
  | "KIT_UNAVAILABLE"
  | "PRODUCT_UNAVAILABLE"
  | "OPTION_REQUIRED"
  | "OPTION_UNAVAILABLE"
  | "OUT_OF_STOCK";

export interface KitIssue {
  reason: KitIssueReason;
  message: string;
  /** The part concerned, when it is one part */
  partId?: string;
}

export interface ResolvedKitPart {
  /** The kit's part id (what `choices` is keyed by) */
  partId: string;
  productId: string;
  variantId: string | null;
  productName: string;
  sku: string;
  variantName: string | null;
  variantAttributes: Record<string, string> | null;
  /** Regular price of one unit of this part (its option's own price) */
  regularUnitPrice: number;
  /** Units of this part in ONE kit */
  unitsPerKit: number;
  /** Units in stock for this part's product or option */
  stock: number;
  /** The shopper chose this part's option (as opposed to the kit fixing it) */
  chosen: boolean;
}

export interface ResolvedKit {
  /** Position in the request list */
  index: number;
  request: KitRequest;
  kit: {
    id: string;
    name: string;
    slug: string;
    price: number;
    description: string | null;
    images: string[];
    endsAt: Date | null;
  } | null;
  parts: ResolvedKitPart[];
  issues: KitIssue[];
  /** What the shopper pays for this line: kit price × quantity (0 when the kit could not be resolved) */
  lineTotal: number;
}

const parseAttributes = (value: unknown): Record<string, string> | null => {
  try {
    const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : null;
  } catch {
    return null;
  }
};

/** The same kit with the same picks is one cart line: a stable text form of the choices. */
export const choicesKey = (choices: Record<string, string> | undefined | null): string =>
  Object.entries(choices ?? {})
    .filter(([, optionId]) => typeof optionId === "string" && optionId.length > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([partId, optionId]) => `${partId}:${optionId}`)
    .join("|");

/** Reads a stored `choices` JSON back into a clean map. */
export const parseChoices = (value: unknown): Record<string, string> => {
  const result: Record<string, string> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [partId, optionId] of Object.entries(value as Record<string, unknown>)) {
      if (typeof optionId === "string" && optionId.length > 0) result[partId] = optionId;
    }
  }
  return result;
};

/**
 * Resolves kit requests against the live kits. Never throws for a shopper's mistake: each request carries its
 * `issues`, and the caller decides (the quote reports them, an order refuses). `lineTotal` is set whenever the kit
 * itself is live, whether or not the stock covers it, so the quote can still show the price.
 */
export const resolveKits = async (
  requests: KitRequest[],
  now: Date = new Date(),
): Promise<ResolvedKit[]> => {
  if (requests.length === 0) return [];

  const live = new Map((await getLiveKitRows(now)).map((row) => [row.id, row]));
  const productIds = new Set<string>();
  for (const request of requests) {
    for (const item of live.get(request.kitId)?.items ?? []) productIds.add(item.productId);
  }
  const products =
    productIds.size === 0
      ? []
      : await prisma.product.findMany({
          where: { id: { in: [...productIds] } },
          select: {
            id: true,
            name: true,
            sku: true,
            isActive: true,
            price: true,
            stockQuantity: true,
            // The first picture, for a kit that has none of its own (same fallback as the public kit)
            images: { take: 1, orderBy: { displayOrder: "asc" }, select: { url: true } },
            variants: {
              select: {
                id: true,
                name: true,
                sku: true,
                price: true,
                isActive: true,
                stockQuantity: true,
                attributes: true,
              },
            },
          },
        });
  const productById = new Map(products.map((product) => [product.id, product]));

  return requests.map((request, index): ResolvedKit => {
    const row = live.get(request.kitId);
    if (!row) {
      return {
        index,
        request,
        kit: null,
        parts: [],
        issues: [{ reason: "KIT_UNAVAILABLE", message: "This kit is no longer available" }],
        lineTotal: 0,
      };
    }

    const issues: KitIssue[] = [];
    const parts: ResolvedKitPart[] = [];
    const choices = request.choices ?? {};

    for (const item of row.items) {
      const product = productById.get(item.productId);
      if (!product || !product.isActive) {
        issues.push({
          reason: "PRODUCT_UNAVAILABLE",
          partId: item.id,
          message: `${product?.name ?? "A part of this kit"} is no longer available`,
        });
        continue;
      }

      let variant: (typeof product.variants)[number] | undefined;
      if (item.variantId) {
        variant = product.variants.find((option) => option.id === item.variantId);
        if (!variant || !variant.isActive) {
          issues.push({
            reason: "OPTION_UNAVAILABLE",
            partId: item.id,
            message: `That option of ${product.name} is no longer available`,
          });
          continue;
        }
      } else if (item.shopperChoosesOption) {
        const chosen = choices[item.id];
        if (!chosen) {
          issues.push({
            reason: "OPTION_REQUIRED",
            partId: item.id,
            message: `Choose a size or colour for ${product.name}`,
          });
          continue;
        }
        variant = product.variants.find((option) => option.id === chosen);
        if (!variant || !variant.isActive) {
          issues.push({
            reason: "OPTION_UNAVAILABLE",
            partId: item.id,
            message: `That option of ${product.name} is no longer available`,
          });
          continue;
        }
      }

      const stock = variant ? variant.stockQuantity : product.stockQuantity;
      const needed = item.quantity * request.quantity;
      if (stock < needed) {
        issues.push({
          reason: "OUT_OF_STOCK",
          partId: item.id,
          message: `Insufficient stock for "${product.name}${variant ? ` - ${variant.name}` : ""}". Only ${stock} available`,
        });
      }

      parts.push({
        partId: item.id,
        productId: product.id,
        variantId: variant?.id ?? null,
        productName: product.name,
        sku: variant ? variant.sku : product.sku,
        variantName: variant?.name ?? null,
        variantAttributes: variant ? parseAttributes(variant.attributes) : null,
        regularUnitPrice: Number(variant ? variant.price : product.price),
        unitsPerKit: item.quantity,
        stock,
        chosen: item.shopperChoosesOption,
      });
    }

    const price = Number(row.price);
    return {
      index,
      request,
      kit: {
        id: row.id,
        name: row.name,
        slug: row.slug,
        price,
        description: row.description,
        // A kit with no picture of its own shows each product's first one, like the public kit page does, so a
        // cart or quote line never has a blank picture (frontend spec 054 FE 5b)
        images:
          row.images.length > 0
            ? row.images
            : row.items
                .map((item) => productById.get(item.productId)?.images[0]?.url)
                .filter((url): url is string => typeof url === "string"),
        endsAt: row.endsAt,
      },
      parts,
      issues,
      lineTotal: (toPaisa(price) * request.quantity) / 100,
    };
  });
};

/** Refuses the first problem, in the shopper's words: an order does not go ahead with a broken kit. */
export const assertKitsOrderable = (resolved: ResolvedKit[]): void => {
  for (const kit of resolved) {
    const first = kit.issues[0];
    if (first) throw new BadRequestError(first.message);
  }
};

/** One part of a kit as an order line. */
export interface KitOrderLine {
  productId: string;
  variantId: string | null;
  quantity: number;
  /** The share of the kit price per unit, rounded to the paisa for display. `totalPrice` is the truth. */
  unitPrice: number;
  totalPrice: number;
  regularUnitPrice: number;
  dealType: "KIT";
  dealName: string;
  productName: string;
  sku: string;
  variantName: string | null;
  variantAttributes: Record<string, string> | null;
  giftWrap: false;
  giftWrapFee: 0;
  giftMessage: null;
  kitId: string;
  kitName: string;
  kitGroupId: string;
  kitQuantity: number;
}

/**
 * The order lines for resolved, issue-free kits: one line per part, the kit price split over the parts in proportion
 * to their regular prices so they add up exactly. A new `kitGroupId` for every kit request.
 */
export const buildKitOrderLines = (resolved: ResolvedKit[]): KitOrderLine[] => {
  const lines: KitOrderLine[] = [];
  for (const entry of resolved) {
    if (!entry.kit || entry.issues.length > 0) continue;
    const quantity = entry.request.quantity;
    const groupId = crypto.randomUUID();
    const regularTotals = entry.parts.map(
      (part) => part.regularUnitPrice * part.unitsPerKit * quantity,
    );
    const shares = splitKitPrice(entry.kit.price * quantity, regularTotals);

    entry.parts.forEach((part, position) => {
      const units = part.unitsPerKit * quantity;
      const total = shares[position] ?? 0;
      lines.push({
        productId: part.productId,
        variantId: part.variantId,
        quantity: units,
        unitPrice: Math.round((total / units) * 100) / 100,
        totalPrice: total,
        regularUnitPrice: part.regularUnitPrice,
        dealType: "KIT",
        dealName: entry.kit!.name,
        productName: part.productName,
        sku: part.sku,
        variantName: part.variantName,
        variantAttributes: part.variantAttributes,
        giftWrap: false,
        giftWrapFee: 0,
        giftMessage: null,
        kitId: entry.kit!.id,
        kitName: entry.kit!.name,
        kitGroupId: groupId,
        kitQuantity: quantity,
      });
    });
  }
  return lines;
};

/**
 * Whether a kit counts toward the goods total: it resolved, and the only thing wrong (if anything) is the stock.
 * A short stock is still priced in a quote, as it is for an item; the order refuses it before this is used.
 */
export const countsTowardTotal = (entry: ResolvedKit): boolean =>
  entry.kit !== null && entry.issues.every((issue) => issue.reason === "OUT_OF_STOCK");

/** Sum of the kit lines' prices: what kits add to the goods total. */
export const kitsTotal = (resolved: ResolvedKit[]): number =>
  resolved.reduce((sum, entry) => sum + (countsTowardTotal(entry) ? entry.lineTotal : 0), 0);

/** A kit line as the quote and the cart show it: `quantity` kits at one set price, with the parts the shopper gets. */
export interface KitLineView {
  /** Position in the request's `kits` list */
  index: number;
  kitId: string;
  name: string | null;
  slug: string | null;
  quantity: number;
  /** The set price of one kit */
  kitPrice: number;
  /** `kitPrice` × `quantity`; what the line adds to the goods total (0 when the kit cannot be resolved) */
  lineTotal: number;
  /** What the same parts cost one by one at their regular prices, and what the kit saves against that (null unless above zero) */
  regularTotal: number;
  saving: number | null;
  images: string[];
  endsAt: Date | null;
  /** True when nothing is wrong: the kit is live, every choice is made and the stock covers it */
  available: boolean;
  issues: KitIssue[];
  /** The parts across all `quantity` kits, with the option each resolved to */
  parts: Array<{
    partId: string;
    productId: string;
    variantId: string | null;
    name: string;
    variantName: string | null;
    quantity: number;
    inStock: boolean;
  }>;
}

export const toKitLineView = (entry: ResolvedKit): KitLineView => {
  const quantity = entry.request.quantity;
  const regularTotal = entry.parts.reduce(
    (sum, part) => sum + part.regularUnitPrice * part.unitsPerKit * quantity,
    0,
  );
  const counts = countsTowardTotal(entry);
  return {
    index: entry.index,
    kitId: entry.request.kitId,
    name: entry.kit?.name ?? null,
    slug: entry.kit?.slug ?? null,
    quantity,
    kitPrice: entry.kit?.price ?? 0,
    lineTotal: counts ? entry.lineTotal : 0,
    regularTotal,
    saving: counts && regularTotal > entry.lineTotal ? regularTotal - entry.lineTotal : null,
    images: entry.kit?.images ?? [],
    endsAt: entry.kit?.endsAt ?? null,
    available: entry.issues.length === 0,
    issues: entry.issues,
    parts: entry.parts.map((part) => ({
      partId: part.partId,
      productId: part.productId,
      variantId: part.variantId,
      name: part.productName,
      variantName: part.variantName,
      quantity: part.unitsPerKit * quantity,
      inStock: part.stock >= part.unitsPerKit * quantity,
    })),
  };
};

/** The choices as a cart line stores them: only the parts the shopper chooses, each with the option it resolved to. */
export const canonicalChoices = (entry: ResolvedKit): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const part of entry.parts) {
    if (part.chosen && part.variantId) result[part.partId] = part.variantId;
  }
  return result;
};
