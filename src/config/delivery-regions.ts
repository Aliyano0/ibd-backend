/**
 * Delivery regions (spec 063 §3.1). The shop delivers all over Pakistan and prices eight regions apart: every province,
 * with Karachi separate from the rest of Sindh. Addresses keep their plain province and city; the region is always
 * worked out here from those two, so one sent by a browser is never trusted.
 *
 * The storefront holds the same list and the same reading rule (`ibd-frontend/lib/deliveryRegions.ts`), because
 * checkout picks the methods to show before any request is made. Change both together.
 */
export const DELIVERY_REGIONS = [
  { code: "KARACHI", label: "Karachi" },
  { code: "SINDH", label: "Sindh (outside Karachi)" },
  { code: "PUNJAB", label: "Punjab" },
  { code: "KPK", label: "Khyber Pakhtunkhwa" },
  { code: "BALOCHISTAN", label: "Balochistan" },
  { code: "ISLAMABAD", label: "Islamabad" },
  { code: "AJK", label: "Azad Kashmir" },
  { code: "GB", label: "Gilgit-Baltistan" },
] as const;

export type DeliveryRegion = (typeof DELIVERY_REGIONS)[number]["code"];

/** Regions priced by their own `ShippingRate` row. Karachi is priced by the method's own fields. */
export const RATE_REGIONS = [
  "SINDH",
  "PUNJAB",
  "KPK",
  "BALOCHISTAN",
  "ISLAMABAD",
  "AJK",
  "GB",
] as const satisfies readonly DeliveryRegion[];

export const regionLabel = (code: DeliveryRegion): string =>
  DELIVERY_REGIONS.find((region) => region.code === code)!.label;

/** Every spelling accepted for a province, lower case with only letters kept. */
const PROVINCE_SPELLINGS: Record<string, DeliveryRegion> = {
  sindh: "SINDH",
  sind: "SINDH",
  sindhoutsidekarachi: "SINDH",
  karachi: "KARACHI",
  punjab: "PUNJAB",
  panjab: "PUNJAB",
  khyberpakhtunkhwa: "KPK",
  khyberpakhtoonkhwa: "KPK",
  kpk: "KPK",
  kp: "KPK",
  nwfp: "KPK",
  balochistan: "BALOCHISTAN",
  baluchistan: "BALOCHISTAN",
  islamabad: "ISLAMABAD",
  islamabadcapitalterritory: "ISLAMABAD",
  ict: "ISLAMABAD",
  azadkashmir: "AJK",
  azadjammuandkashmir: "AJK",
  azadjammukashmir: "AJK",
  ajk: "AJK",
  gilgitbaltistan: "GB",
  gb: "GB",
};

const KARACHI_CITY = /\b(karachi|khi)\b/i;

/** The region of an address, or null when its province cannot be read. */
export const resolveRegion = (
  state: string | null | undefined,
  city: string | null | undefined,
): DeliveryRegion | null => {
  const key = (state ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (!Object.prototype.hasOwnProperty.call(PROVINCE_SPELLINGS, key)) return null;
  const region = PROVINCE_SPELLINGS[key]!;
  return region === "SINDH" && KARACHI_CITY.test(city ?? "") ? "KARACHI" : region;
};
