/**
 * Spend-and-save service (spec 057 §4, §5.3, §8).
 *
 * Admin API: create, edit, switch, archive, copy, preview. The deal counts and discounts full-price items only;
 * the pricing is in `basket-pricing.ts`. A used deal is archived, never deleted.
 */
import { prisma } from "@config/database.js";
import { BadRequestError, NotFoundError } from "@utils/errors.js";
import { getLiveSpendDeals } from "@services/live-deals.service.js";
import { assertEndAfterStart, assertInsideCampaign } from "@services/deal-campaign.js";
import { afterBasketDealChange } from "@services/deal-change.service.js";
import { isFeatureEnabled } from "@services/store-settings.service.js";
import {
  spendDealSaving,
  type DiscountType,
  type LiveSpendDeal,
} from "@services/basket-pricing.js";
import type { Prisma } from "@prisma/client";

export interface AdminSpendDeal {
  id: string;
  name: string;
  minimum: number;
  discountType: DiscountType;
  value: number;
  maximum: number | null;
  startsAt: Date;
  endsAt: Date | null;
  isActive: boolean;
  campaignId: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** An edit: any field may be left out or `undefined` (strict optional properties). */
type Patch<T> = { [K in keyof T]?: T[K] | undefined };

export interface SpendDealInput {
  name: string;
  minimum: number;
  discountType: DiscountType;
  value: number;
  maximum?: number | null | undefined;
  startsAt: Date;
  endsAt?: Date | null | undefined;
  isActive?: boolean | undefined;
  campaignId?: string | null | undefined;
}

const select = {
  id: true,
  name: true,
  minimum: true,
  discountType: true,
  value: true,
  maximum: true,
  startsAt: true,
  endsAt: true,
  isActive: true,
  campaignId: true,
  archivedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SpendDealSelect;

type Row = Prisma.SpendDealGetPayload<{ select: typeof select }>;

const toAdmin = (row: Row): AdminSpendDeal => ({
  id: row.id,
  name: row.name,
  minimum: Number(row.minimum),
  discountType: row.discountType,
  value: Number(row.value),
  maximum: row.maximum === null ? null : Number(row.maximum),
  startsAt: row.startsAt,
  endsAt: row.endsAt,
  isActive: row.isActive,
  campaignId: row.campaignId ?? null,
  archivedAt: row.archivedAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export const listSpendDealsForAdmin = async (): Promise<AdminSpendDeal[]> => {
  const rows = await prisma.spendDeal.findMany({
    select,
    orderBy: [{ startsAt: "desc" }, { name: "asc" }],
  });
  return rows.map(toAdmin);
};

export const getSpendDealForAdmin = async (id: string): Promise<AdminSpendDeal> => {
  const row = await prisma.spendDeal.findUnique({ where: { id }, select });
  if (!row) throw new NotFoundError("Spend and save deal not found");
  return toAdmin(row);
};

export const createSpendDeal = async (data: SpendDealInput): Promise<AdminSpendDeal> => {
  assertEndAfterStart(data.startsAt, data.endsAt);
  await assertInsideCampaign(data.campaignId, data.startsAt, data.endsAt, "spend and save deal");

  const row = await prisma.spendDeal.create({
    data: {
      name: data.name.trim(),
      minimum: data.minimum,
      discountType: data.discountType,
      value: data.value,
      maximum: data.maximum ?? null,
      startsAt: data.startsAt,
      endsAt: data.endsAt ?? null,
      isActive: data.isActive ?? true,
      campaignId: data.campaignId ?? null,
    },
    select,
  });
  await afterBasketDealChange();
  return toAdmin(row);
};

export const updateSpendDeal = async (
  id: string,
  data: Patch<SpendDealInput>,
): Promise<AdminSpendDeal> => {
  const existing = await prisma.spendDeal.findUnique({ where: { id }, select });
  if (!existing) throw new NotFoundError("Spend and save deal not found");

  const startsAt = data.startsAt ?? new Date(existing.startsAt);
  const endsAt = data.endsAt !== undefined ? data.endsAt : existing.endsAt;
  assertEndAfterStart(startsAt, endsAt);
  const campaignId = data.campaignId !== undefined ? data.campaignId : existing.campaignId;
  await assertInsideCampaign(campaignId, startsAt, endsAt, "spend and save deal");

  // The result must still make sense after this change (percentage 1–90, a cap only on percentages).
  const type = data.discountType ?? existing.discountType;
  const value = data.value ?? Number(existing.value);
  const maximum = data.maximum !== undefined ? data.maximum : existing.maximum;
  if (type === "PERCENTAGE" && (value < 1 || value > 90)) {
    throw new BadRequestError("Percentage discount must be between 1 and 90");
  }
  if (type === "FIXED_AMOUNT" && maximum !== null && maximum !== undefined) {
    throw new BadRequestError("A maximum saving only makes sense for a percentage deal");
  }

  const changes: Prisma.SpendDealUncheckedUpdateInput = {};
  if (data.name !== undefined) changes.name = data.name.trim();
  if (data.minimum !== undefined) changes.minimum = data.minimum;
  if (data.discountType !== undefined) changes.discountType = data.discountType;
  if (data.value !== undefined) changes.value = data.value;
  if (data.maximum !== undefined) changes.maximum = data.maximum ?? null;
  if (data.startsAt !== undefined) changes.startsAt = data.startsAt;
  if (data.endsAt !== undefined) changes.endsAt = data.endsAt ?? null;
  if (data.isActive !== undefined) changes.isActive = data.isActive;
  if (data.campaignId !== undefined) changes.campaignId = data.campaignId ?? null;

  const row = await prisma.spendDeal.update({ where: { id }, data: changes, select });
  await afterBasketDealChange();
  return toAdmin(row);
};

export const switchSpendDeal = async (id: string, isActive: boolean): Promise<AdminSpendDeal> => {
  const existing = await prisma.spendDeal.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new NotFoundError("Spend and save deal not found");
  const row = await prisma.spendDeal.update({ where: { id }, data: { isActive }, select });
  await afterBasketDealChange();
  return toAdmin(row);
};

export const archiveSpendDeal = async (id: string): Promise<void> => {
  const existing = await prisma.spendDeal.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw new NotFoundError("Spend and save deal not found");
  await prisma.spendDeal.update({
    where: { id },
    data: { isActive: false, archivedAt: new Date() },
  });
  await afterBasketDealChange();
};

export const copySpendDeal = async (id: string, newName: string): Promise<AdminSpendDeal> => {
  const original = await prisma.spendDeal.findUnique({ where: { id }, select });
  if (!original) throw new NotFoundError("Spend and save deal not found");
  const row = await prisma.spendDeal.create({
    data: {
      name: newName.trim(),
      minimum: original.minimum,
      discountType: original.discountType,
      value: original.value,
      maximum: original.maximum,
      startsAt: original.startsAt,
      endsAt: original.endsAt,
      isActive: false, // copies start off
      campaignId: null, // and outside any campaign
    },
    select,
  });
  await afterBasketDealChange();
  return toAdmin(row);
};

// ───────────────────────── Preview ─────────────────────────

export interface SpendDealPreview {
  deal: Omit<AdminSpendDeal, "id" | "archivedAt" | "createdAt" | "updatedAt" | "campaignId">;
  /** What the deal saves on a few full-price totals, beside the best other live deal at the same total */
  examples: Array<{
    fullPriceTotal: number;
    saving: number;
    bestOtherSaving: number;
    bestOtherName: string | null;
    /** This deal gives the bigger saving (a tie goes to the deal with the higher minimum) */
    wins: boolean;
  }>;
  overlappingDeals: Array<{ dealId: string; dealName: string; minimum: number }>;
  warnings: string[];
}

export const previewSpendDeal = async (data: SpendDealInput): Promise<SpendDealPreview> => {
  const proposed: LiveSpendDeal = {
    id: "preview",
    name: data.name,
    minimum: data.minimum,
    discountType: data.discountType,
    value: data.value,
    maximum: data.maximum ?? null,
    startsAt: data.startsAt,
    endsAt: data.endsAt ?? null,
  };
  const others = await getLiveSpendDeals(new Date());

  const examples = [1, 2, 5].map((multiple) => {
    const total = data.minimum * multiple;
    const saving = spendDealSaving(proposed, total);
    let bestOtherSaving = 0;
    let bestOther: LiveSpendDeal | null = null;
    for (const other of others) {
      const otherSaving = spendDealSaving(other, total);
      if (otherSaving > bestOtherSaving) {
        bestOtherSaving = otherSaving;
        bestOther = other;
      }
    }
    return {
      fullPriceTotal: total,
      saving,
      bestOtherSaving,
      bestOtherName: bestOther ? bestOther.name : null,
      wins:
        saving > bestOtherSaving ||
        (saving === bestOtherSaving &&
          saving > 0 &&
          (!bestOther || data.minimum >= bestOther.minimum)),
    };
  });

  const warnings: string[] = [];
  if (!(await isFeatureEnabled("spendAndSave"))) {
    warnings.push("The Spend and save switch is off, so no spend and save deal is live yet.");
  }
  if (examples[0]!.saving <= 0) {
    warnings.push("At the minimum spend this deal saves nothing.");
  }
  if (data.discountType === "FIXED_AMOUNT" && data.value >= data.minimum) {
    warnings.push(
      "The fixed saving is as large as the minimum spend: the shopper would pay nothing at the minimum.",
    );
  }
  if (examples.every((e) => !e.wins)) {
    warnings.push("Another live deal saves more at these totals, so this one would rarely apply.");
  }

  return {
    deal: {
      name: data.name,
      minimum: data.minimum,
      discountType: data.discountType,
      value: data.value,
      maximum: data.maximum ?? null,
      startsAt: data.startsAt,
      endsAt: data.endsAt ?? null,
      isActive: data.isActive ?? true,
    },
    examples,
    overlappingDeals: others.map((o) => ({ dealId: o.id, dealName: o.name, minimum: o.minimum })),
    warnings,
  };
};

// ───────────────────────── Public ─────────────────────────

/** What a shopper may see of a live spend-and-save deal (spec 057 §8). Empty while the switch is off. */
export interface PublicSpendDeal {
  id: string;
  name: string;
  minimum: number;
  discountType: DiscountType;
  value: number;
  maximum: number | null;
  endsAt: Date | null;
}

export const listSpendDealsPublic = async (): Promise<PublicSpendDeal[]> => {
  const deals = await getLiveSpendDeals(new Date());
  return deals
    .map((deal) => ({
      id: deal.id,
      name: deal.name,
      minimum: deal.minimum,
      discountType: deal.discountType,
      value: deal.value,
      maximum: deal.maximum,
      endsAt: deal.endsAt,
    }))
    .sort((a, b) => a.minimum - b.minimum || a.id.localeCompare(b.id));
};
