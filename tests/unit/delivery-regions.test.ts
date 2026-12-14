/**
 * Spec 063: which region an address is in, and what a method charges there. No database.
 * The storefront tests the same spellings (`tests/unit/delivery-regions.test.ts` there): keep the two tables alike.
 */
import { DELIVERY_REGIONS, resolveRegion } from "@config/delivery-regions.js";
import {
  assertEveryRegionCovered,
  regionCost,
  regionsWithoutMethod,
  type PricedMethod,
} from "@services/delivery-pricing.js";
import { updateShippingRatesSchema } from "@validators/shippingMethod.validator.js";
import { createManualOrderSchema } from "@validators/order.validator.js";

describe("resolveRegion", () => {
  it.each([
    ["Sindh", "Karachi", "KARACHI"],
    ["sindh", "  KARACHI East ", "KARACHI"],
    ["Sindh", "KHI", "KARACHI"],
    ["Karachi", "", "KARACHI"],
    ["Sindh", "Hyderabad", "SINDH"],
    ["Sindh", "Landhi", "SINDH"],
    ["Sindh", undefined, "SINDH"],
    ["Sindh (outside Karachi)", "Sukkur", "SINDH"],
    ["Punjab", "Lahore", "PUNJAB"],
    ["Punjab", "Karachi", "PUNJAB"],
    ["Khyber Pakhtunkhwa", "Peshawar", "KPK"],
    ["K.P.K", "Peshawar", "KPK"],
    ["Balochistan", "Quetta", "BALOCHISTAN"],
    ["Baluchistan", "Quetta", "BALOCHISTAN"],
    ["Islamabad Capital Territory", "Islamabad", "ISLAMABAD"],
    ["ICT", "Islamabad", "ISLAMABAD"],
    ["Azad Kashmir", "Mirpur", "AJK"],
    ["Azad Jammu & Kashmir", "Mirpur", "AJK"],
    ["AJK", "Mirpur", "AJK"],
    ["Gilgit-Baltistan", "Gilgit", "GB"],
    ["gilgit baltistan", "Skardu", "GB"],
    ["", "Karachi", null],
    [undefined, "Karachi", null],
    [null, null, null],
    ["Texas", "Dallas", null],
    ["constructor", "", null],
  ])("%s / %s is %s", (state, city, region) => {
    expect(resolveRegion(state, city)).toBe(region);
  });
});

const standard: PricedMethod = {
  isActive: true,
  baseCost: 500,
  conditionalCost: 400,
  freeShippingThreshold: 4500,
  karachiOnly: false,
  offeredInKarachi: true,
  rates: [
    { region: "PUNJAB", isActive: true, charge: 600, freeShippingThreshold: null },
    { region: "SINDH", isActive: true, charge: 450, freeShippingThreshold: 8000 },
    { region: "GB", isActive: false, charge: 900, freeShippingThreshold: null },
  ],
};

describe("regionCost", () => {
  it("keeps Karachi on the method's own price and threshold", () => {
    expect(regionCost(standard, "KARACHI", 4499.99)).toBe(400);
    expect(regionCost(standard, "KARACHI", 4500)).toBe(0);
    expect(regionCost({ ...standard, conditionalCost: null }, "KARACHI", 1)).toBe(500);
    expect(regionCost({ ...standard, freeShippingThreshold: null }, "KARACHI", 99999)).toBe(500);
  });

  it("has no free delivery elsewhere unless the region has its own amount", () => {
    expect(regionCost(standard, "PUNJAB", 1_000_000)).toBe(600);
    expect(regionCost(standard, "SINDH", 7999)).toBe(450);
    expect(regionCost(standard, "SINDH", 8000)).toBe(0);
  });

  it("is null, never another region's price, where the method is not offered", () => {
    expect(regionCost(standard, "GB", 100)).toBeNull();
    expect(regionCost(standard, "AJK", 100)).toBeNull();
    expect(regionCost({ ...standard, karachiOnly: true }, "PUNJAB", 100)).toBeNull();
    expect(regionCost({ ...standard, offeredInKarachi: false }, "KARACHI", 100)).toBeNull();
    expect(regionCost({ ...standard, isActive: false }, "KARACHI", 100)).toBeNull();
  });
});

describe("every region needs a method", () => {
  it("names the regions without one", () => {
    expect(regionsWithoutMethod([standard])).toEqual([
      "KPK",
      "BALOCHISTAN",
      "ISLAMABAD",
      "AJK",
      "GB",
    ]);
    expect(() => assertEveryRegionCovered([standard], "Add one.")).toThrow(
      "No delivery method for: Khyber Pakhtunkhwa, Balochistan, Islamabad, Azad Kashmir, Gilgit-Baltistan. Add one.",
    );
    expect(regionsWithoutMethod([])).toHaveLength(DELIVERY_REGIONS.length);
  });

  it("is satisfied by several methods together", () => {
    const rest: PricedMethod = {
      ...standard,
      offeredInKarachi: false,
      rates: ["KPK", "BALOCHISTAN", "ISLAMABAD", "AJK", "GB"].map((region) => ({
        region,
        isActive: true,
        charge: 700,
        freeShippingThreshold: null,
      })),
    };
    expect(regionsWithoutMethod([standard, rest])).toEqual([]);
  });
});

describe("rates request", () => {
  const rate = { region: "PUNJAB", charge: 600, duration: "3-5 business days" };
  const ok = (rates: unknown) => updateShippingRatesSchema.safeParse({ rates }).success;

  it("leaves free delivery out unless it is given", () => {
    expect(updateShippingRatesSchema.parse({ rates: [rate] }).rates[0]).toEqual({
      ...rate,
      isActive: true,
      freeShippingThreshold: null,
    });
  });

  it("refuses Karachi, unknown or repeated regions and bad amounts", () => {
    expect(ok([rate])).toBe(true);
    expect(ok([])).toBe(true);
    expect(ok([{ ...rate, region: "KARACHI" }])).toBe(false);
    expect(ok([{ ...rate, region: "TEXAS" }])).toBe(false);
    expect(ok([rate, rate])).toBe(false);
    expect(ok([{ ...rate, charge: -1 }])).toBe(false);
    expect(ok([{ ...rate, charge: 100001 }])).toBe(false);
    expect(ok([{ ...rate, freeShippingThreshold: 0 }])).toBe(false);
    expect(ok([{ ...rate, duration: "  " }])).toBe(false);
  });
});

describe("manual order request", () => {
  it("does not guess Sindh when the province is left out", () => {
    const parsed = createManualOrderSchema.parse({
      channel: "PHONE",
      fullName: "Buyer",
      phoneNumber: "+923001234567",
      addressLine1: "1 Lane",
      city: "Lahore",
      items: [{ productId: "p", quantity: 1 }],
      shippingMethodId: "m",
      paymentMethod: "COD",
      expectedTotal: 1,
    });
    expect(parsed.state).toBeUndefined();
  });
});
