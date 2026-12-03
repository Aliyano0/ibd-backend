/**
 * Kit maths (spec 057 §6): splitting the kit price over its parts to the paisa, and a kit's stock.
 */
import { describe, it, expect } from "@jest/globals";
import { splitKitPrice, kitAvailableQuantity, toPaisa } from "../../src/services/kit-pricing.ts";

const paisaSum = (shares: number[]) => shares.reduce((sum, share) => sum + toPaisa(share), 0);

describe("splitKitPrice", () => {
  it("splits in proportion to the regular prices", () => {
    expect(splitKitPrice(900, [600, 300])).toEqual([600, 300]);
    expect(splitKitPrice(450, [600, 300])).toEqual([300, 150]);
  });

  it("gives one part the whole price", () => {
    expect(splitKitPrice(1234.56, [999])).toEqual([1234.56]);
  });

  it("adds up exactly when the split does not divide evenly", () => {
    // Rs. 100 over three equal parts: 33.33 each leaves 1 paisa, which goes to the first part.
    const shares = splitKitPrice(100, [1, 1, 1]);
    expect(shares).toEqual([33.34, 33.33, 33.33]);
    expect(paisaSum(shares)).toBe(10000);
  });

  it("gives the left-over paisa to the largest fractional remainders", () => {
    // 10.00 over weights 1,1,2: exact shares 2.5, 2.5, 5 → no remainder problem; use 0.10 over 1,1,1 → 3,3,3 +1.
    expect(splitKitPrice(0.1, [1, 1, 1])).toEqual([0.04, 0.03, 0.03]);
    // 0.05 over 2,1 → exact 3.33 and 1.67 paisa: floors 3 and 1, the extra goes to the larger remainder (the second).
    expect(splitKitPrice(0.05, [2, 1])).toEqual([0.03, 0.02]);
  });

  it("splits equally when every regular price is zero", () => {
    const shares = splitKitPrice(10, [0, 0, 0]);
    expect(paisaSum(shares)).toBe(1000);
    expect(shares).toEqual([3.34, 3.33, 3.33]);
  });

  it("handles no parts, and never hands out a negative share", () => {
    expect(splitKitPrice(100, [])).toEqual([]);
    expect(splitKitPrice(100, [-5, 10]).every((share) => share >= 0)).toBe(true);
  });

  it("is exact at the top of the price range without losing precision", () => {
    const shares = splitKitPrice(99_999_999.99, [99_999_999.99, 99_999_999.98, 0.01]);
    expect(paisaSum(shares)).toBe(toPaisa(99_999_999.99));
  });

  it("always adds up to the kit price, and each share is within a paisa of the exact proportion", () => {
    // Deterministic pseudo-random cases (no flaky test): 2,000 awkward prices and part counts.
    let seed = 12345;
    const next = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let round = 0; round < 2000; round += 1) {
      const kitPaisa = Math.floor(next() * 5_000_000) + 1;
      const count = 1 + Math.floor(next() * 8);
      const weights = Array.from({ length: count }, () => Math.floor(next() * 200_000));
      const shares = splitKitPrice(
        kitPaisa / 100,
        weights.map((w) => w / 100),
      );
      expect(paisaSum(shares)).toBe(kitPaisa);
      const total = weights.reduce((a, b) => a + b, 0);
      if (total > 0) {
        shares.forEach((share, index) => {
          const exact = (kitPaisa * weights[index]!) / total;
          expect(Math.abs(toPaisa(share) - exact)).toBeLessThan(1);
        });
      }
    }
  });
});

describe("kitAvailableQuantity", () => {
  it("is the tightest part, in whole kits", () => {
    expect(
      kitAvailableQuantity([
        { quantity: 1, stock: 10 },
        { quantity: 3, stock: 10 }, // 3 kits
        { quantity: 2, stock: 5 }, // 2 kits
      ]),
    ).toBe(2);
  });

  it("is 0 when any part is out of stock, or the stock is short of one kit", () => {
    expect(
      kitAvailableQuantity([
        { quantity: 1, stock: 10 },
        { quantity: 1, stock: 0 },
      ]),
    ).toBe(0);
    expect(kitAvailableQuantity([{ quantity: 4, stock: 3 }])).toBe(0);
  });

  it("is 0 for a kit with no parts and never negative", () => {
    expect(kitAvailableQuantity([])).toBe(0);
    expect(kitAvailableQuantity([{ quantity: 1, stock: -3 }])).toBe(0);
  });
});
