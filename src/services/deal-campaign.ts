/**
 * A deal inside a campaign must sit inside the campaign's window (spec 057 §3, §8).
 * Shared by the quantity-deal and spend-deal admin services.
 */
import { prisma } from "@config/database.js";
import { BadRequestError } from "@utils/errors.js";

export const assertEndAfterStart = (startsAt: Date, endsAt: Date | null | undefined): void => {
  if (endsAt && endsAt <= startsAt) {
    throw new BadRequestError("End date must be after start date");
  }
};

export const assertInsideCampaign = async (
  campaignId: string | null | undefined,
  /** A kit may have no start: it then takes the campaign's */
  startsAt: Date | null | undefined,
  endsAt: Date | null | undefined,
  what: string,
): Promise<void> => {
  if (!campaignId) return;
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    select: { id: true, isActive: true, archivedAt: true, startsAt: true, endsAt: true },
  });
  if (!campaign || campaign.archivedAt) throw new BadRequestError("Campaign not found");
  if (!campaign.isActive) throw new BadRequestError(`Cannot add a ${what} to an inactive campaign`);
  const cStarts = new Date(campaign.startsAt);
  const cEnds = campaign.endsAt ? new Date(campaign.endsAt) : null;
  if (startsAt && startsAt < cStarts)
    throw new BadRequestError(`${cap(what)} starts before its campaign starts`);
  if (cEnds && startsAt && startsAt >= cEnds) {
    throw new BadRequestError(`${cap(what)} starts after its campaign ends`);
  }
  if (endsAt && cEnds && endsAt > cEnds) {
    throw new BadRequestError(`${cap(what)} ends after its campaign ends`);
  }
};

const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
