/**
 * What follows any change to a deal, campaign or deal switch (spec 057 §7): drop cached product answers,
 * refresh the listing prices and work out the next boundary again.
 */
import { invalidateProductCache } from "@utils/cache.js";
import { refreshListingPricesSafely } from "@services/listing-price.service.js";
import { rescheduleDealBoundary } from "@services/deal-boundary.service.js";

export const afterDealChange = async (reason: string): Promise<void> => {
  invalidateProductCache();
  await refreshListingPricesSafely(reason);
  await rescheduleDealBoundary();
};

/**
 * After a quantity-deal or spend-and-save change. These never change a listing price (§7.4), so only the cached
 * product answers (which will carry quantity tiers) and the next boundary need attention.
 */
export const afterBasketDealChange = async (): Promise<void> => {
  invalidateProductCache();
  await rescheduleDealBoundary();
};
