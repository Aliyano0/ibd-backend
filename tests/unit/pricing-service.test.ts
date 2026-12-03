/**
 * Pricing service — item pricing (spec 057 §5.1).
 *
 * Table tests for the pure part of the pricing service: given a regular price
 * and the live sales that already apply to an item, the item's price is the
 * lowest of the regular price and each sale, calculated from the regular price,
 * rounded down to whole rupees, with a zero-or-below result skipped.
 */
import { describe, it, expect } from "@jest/globals";
import {
  priceItem,
  priceItems,
  validateSaleValue,
  type LiveSale,
} from "../../src/services/pricing.service.ts";

const sale = (overrides: Partial<LiveSale> = {}): LiveSale => ({
  id: "sale-1",
  name: "Test sale",
  discountType: "PERCENTAGE",
  value: 10,
  targets: {},
  startsAt: new Date("2026-01-01T00:00:00Z"),
  endsAt: new Date("2026-02-01T00:00:00Z"),
  campaignId: null,
  ...overrides,
});

describe("priceItem", () => {
  it("returns the regular price when no sale applies", () => {
    expect(priceItem(1000, [])).toEqual({
      unitPrice: 1000,
      regularUnitPrice: 1000,
      dealType: null,
      dealName: null,
      dealEndsAt: null,
      savingsPerUnit: 0,
    });
  });

  it("applies a percentage sale", () => {
    const priced = priceItem(1000, [sale({ value: 10 })]);
    expect(priced.unitPrice).toBe(900);
    expect(priced.savingsPerUnit).toBe(100);
    expect(priced.dealType).toBe("SALE");
    expect(priced.dealName).toBe("Test sale");
  });

  it("rounds a percentage result down to whole rupees", () => {
    // 999 × 0.9 = 899.1 → 899, never 900 or 899.1.
    expect(priceItem(999, [sale({ value: 10 })]).unitPrice).toBe(899);
    // 199 × 0.85 = 169.15 → 169.
    expect(priceItem(199, [sale({ value: 15 })]).unitPrice).toBe(169);
  });

  it("applies a fixed-amount sale per unit", () => {
    const priced = priceItem(500, [sale({ discountType: "FIXED_AMOUNT", value: 125 })]);
    expect(priced.unitPrice).toBe(375);
    expect(priced.savingsPerUnit).toBe(125);
  });

  it("skips a fixed amount that would make the price zero or below", () => {
    const priced = priceItem(500, [sale({ discountType: "FIXED_AMOUNT", value: 500 })]);
    expect(priced.unitPrice).toBe(500);
    expect(priced.dealType).toBeNull();

    const above = priceItem(500, [sale({ discountType: "FIXED_AMOUNT", value: 700 })]);
    expect(above.unitPrice).toBe(500);
    expect(above.dealType).toBeNull();
  });

  it("picks the lowest price when several sales apply", () => {
    const fifteen = sale({ id: "a", name: "15% off", value: 15 });
    const hundred = sale({
      id: "b",
      name: "Rs. 100 off",
      discountType: "FIXED_AMOUNT",
      value: 100,
    });
    // 1000 − 15% = 850; 1000 − 100 = 900. The percentage wins.
    const priced = priceItem(1000, [fifteen, hundred]);
    expect(priced.unitPrice).toBe(850);
    expect(priced.dealName).toBe("15% off");
  });

  it("accepts the 1% and 90% boundaries", () => {
    expect(priceItem(1000, [sale({ value: 1 })]).unitPrice).toBe(990);
    expect(priceItem(1000, [sale({ value: 90 })]).unitPrice).toBe(100);
  });

  it("skips a percentage outside 1–90", () => {
    expect(priceItem(1000, [sale({ value: 0 })]).unitPrice).toBe(1000);
    expect(priceItem(1000, [sale({ value: 91 })]).unitPrice).toBe(1000);
    expect(priceItem(1000, [sale({ value: 91 })]).dealType).toBeNull();
  });

  it("reports the winning sale's end date for the storefront", () => {
    const endsAt = new Date("2026-03-15T00:00:00.000Z");
    expect(priceItem(1000, [sale({ value: 20, endsAt })]).dealEndsAt).toEqual(endsAt);
  });
});

describe("priceItems", () => {
  it("uses the variant's own price when a variant is given", () => {
    const priced = priceItems(
      [
        {
          product: { id: "p1", price: 1000, categoryIds: [] },
          variant: { id: "v1", productId: "p1", price: 2000 },
          quantity: 1,
        },
      ],
      [sale({ value: 10, targets: { products: ["p1"] } })],
    );
    // 2000 − 10% = 1800, not the product's 1000-based price.
    expect(priced[0].unitPrice).toBe(1800);
    expect(priced[0].variantId).toBe("v1");
  });

  it("filters sales to the ones that target the item", () => {
    const targeted = sale({
      id: "targeted",
      name: "Category sale",
      value: 20,
      targets: { categories: ["cat-1"] },
    });
    const other = sale({
      id: "other",
      name: "Other",
      value: 50,
      targets: { products: ["p2"] },
    });

    const priced = priceItems(
      [
        {
          product: { id: "p1", price: 1000, categoryIds: ["cat-1"] },
          quantity: 2,
        },
        {
          product: { id: "p2", price: 1000, categoryIds: ["cat-2"] },
          quantity: 1,
        },
      ],
      [targeted, other],
    );

    expect(priced[0].unitPrice).toBe(800);
    expect(priced[0].quantity).toBe(2);
    expect(priced[1].unitPrice).toBe(500);
  });
});

describe("validateSaleValue", () => {
  it("accepts percentages 1–90 and any positive fixed amount", () => {
    expect(() => validateSaleValue("PERCENTAGE", 1)).not.toThrow();
    expect(() => validateSaleValue("PERCENTAGE", 90)).not.toThrow();
    expect(() => validateSaleValue("FIXED_AMOUNT", 1)).not.toThrow();
  });

  it("rejects percentages outside 1–90 and non-positive fixed amounts", () => {
    expect(() => validateSaleValue("PERCENTAGE", 0)).toThrow();
    expect(() => validateSaleValue("PERCENTAGE", 91)).toThrow();
    expect(() => validateSaleValue("FIXED_AMOUNT", 0)).toThrow();
  });
});
