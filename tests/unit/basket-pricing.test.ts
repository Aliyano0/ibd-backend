/**
 * Basket pricing — quantity deals and spend and save (spec 057 §5.2, §5.3).
 *
 * Pure table tests: every rule in the spec, the worked example, rounding and tie-breaks.
 */
import { describe, it, expect } from "@jest/globals";
import {
  priceBasketLines,
  evaluateSpendDeals,
  spendDealSaving,
  fullPriceTotal,
  type BasketLine,
  type LiveQuantityDeal,
  type LiveSpendDeal,
} from "../../src/services/basket-pricing.ts";
import type { LiveSale } from "../../src/services/pricing.service.ts";

const START = new Date("2026-01-01T00:00:00Z");
const END = new Date("2026-02-01T00:00:00Z");

const sale = (o: Partial<LiveSale> = {}): LiveSale => ({
  id: "sale-1",
  name: "Sale",
  discountType: "PERCENTAGE",
  value: 10,
  targets: {},
  startsAt: START,
  endsAt: END,
  campaignId: null,
  ...o,
});

const qdeal = (o: Partial<LiveQuantityDeal> = {}): LiveQuantityDeal => ({
  id: "qd-1",
  name: "Buy more",
  scope: "SAME_PRODUCT",
  targets: { products: ["p1"] },
  tiers: [{ minQuantity: 3, type: "PERCENTAGE", value: 10 }],
  startsAt: START,
  endsAt: END,
  campaignId: null,
  ...o,
});

const line = (
  productId: string,
  price: number,
  quantity: number,
  extra: Partial<BasketLine> = {},
): BasketLine => ({
  key: `${productId}-${extra.variantId ?? "base"}`,
  product: { id: productId, price, categoryIds: [], brandId: null },
  variantId: null,
  regularUnitPrice: price,
  quantity,
  ...extra,
});

const spend = (o: Partial<LiveSpendDeal> = {}): LiveSpendDeal => ({
  id: "sd-1",
  name: "Spend",
  minimum: 3000,
  discountType: "FIXED_AMOUNT",
  value: 200,
  maximum: null,
  startsAt: START,
  endsAt: END,
  campaignId: null,
  ...o,
});

describe("quantity deals (§5.2)", () => {
  it("does nothing below the minimum", () => {
    const [priced] = priceBasketLines([line("p1", 1000, 2)], [], [qdeal()]);
    expect(priced!.unitPrice).toBe(1000);
    expect(priced!.dealType).toBeNull();
    expect(priced!.isFullPrice).toBe(true);
  });

  it("applies the tier at the minimum, from the regular price, rounded down", () => {
    const [priced] = priceBasketLines([line("p1", 999, 3)], [], [qdeal()]);
    expect(priced!.unitPrice).toBe(899); // 999 × 0.9 = 899.1
    expect(priced!.dealType).toBe("QUANTITY");
    expect(priced!.dealName).toBe("Buy more");
    expect(priced!.lineTotal).toBe(2697);
    expect(priced!.isFullPrice).toBe(false);
    expect(priced!.dealEndsAt).toEqual(END);
  });

  it("SAME_PRODUCT counts every option of the product together", () => {
    const lines = [
      line("p1", 1000, 1, { variantId: "a", key: "a" }),
      line("p1", 1000, 2, { variantId: "b", key: "b" }),
    ];
    const priced = priceBasketLines(lines, [], [qdeal()]);
    expect(priced.map((p) => p.unitPrice)).toEqual([900, 900]);
  });

  it("SAME_PRODUCT does not mix different products", () => {
    const deal = qdeal({ targets: { products: ["p1", "p2"] } });
    const priced = priceBasketLines([line("p1", 1000, 2), line("p2", 1000, 1)], [], [deal]);
    expect(priced.map((p) => p.unitPrice)).toEqual([1000, 1000]);
  });

  it("MIXED_GROUP counts all targeted items together", () => {
    const deal = qdeal({ scope: "MIXED_GROUP", targets: { products: ["p1", "p2"] } });
    const priced = priceBasketLines([line("p1", 1000, 2), line("p2", 500, 1)], [], [deal]);
    expect(priced.map((p) => p.unitPrice)).toEqual([900, 450]);
  });

  it("MIXED_GROUP ignores items outside the targets", () => {
    const deal = qdeal({ scope: "MIXED_GROUP", targets: { products: ["p1"] } });
    const priced = priceBasketLines([line("p1", 1000, 2), line("other", 500, 5)], [], [deal]);
    expect(priced.map((p) => p.unitPrice)).toEqual([1000, 500]);
  });

  it("matches category and brand targets", () => {
    const deal = qdeal({ scope: "MIXED_GROUP", targets: { categories: ["c1"], brands: ["b1"] } });
    const inCategory = line("p1", 1000, 2, {
      product: { id: "p1", price: 1000, categoryIds: ["c1"], brandId: null },
    });
    const inBrand = line("p2", 1000, 1, {
      product: { id: "p2", price: 1000, categoryIds: [], brandId: "b1" },
    });
    const priced = priceBasketLines([inCategory, inBrand], [], [deal]);
    expect(priced.map((p) => p.unitPrice)).toEqual([900, 900]);
  });

  it("the highest reached tier gives the lowest price", () => {
    const deal = qdeal({
      tiers: [
        { minQuantity: 3, type: "PERCENTAGE", value: 10 },
        { minQuantity: 6, type: "PERCENTAGE", value: 20 },
      ],
    });
    expect(priceBasketLines([line("p1", 1000, 5)], [], [deal])[0]!.unitPrice).toBe(900);
    expect(priceBasketLines([line("p1", 1000, 6)], [], [deal])[0]!.unitPrice).toBe(800);
  });

  it("a fixed-amount tier is per unit; a result of zero or less is skipped", () => {
    const deal = qdeal({ tiers: [{ minQuantity: 2, type: "FIXED_AMOUNT", value: 150 }] });
    expect(priceBasketLines([line("p1", 1000, 2)], [], [deal])[0]!.unitPrice).toBe(850);
    expect(priceBasketLines([line("p1", 100, 2)], [], [deal])[0]!.unitPrice).toBe(100);
  });

  it("with several deals each unit gets the lowest price", () => {
    const a = qdeal({
      id: "a",
      name: "A",
      tiers: [{ minQuantity: 2, type: "PERCENTAGE", value: 10 }],
    });
    const b = qdeal({
      id: "b",
      name: "B",
      tiers: [{ minQuantity: 2, type: "PERCENTAGE", value: 25 }],
    });
    const [priced] = priceBasketLines([line("p1", 1000, 2)], [], [a, b]);
    expect(priced!.unitPrice).toBe(750);
    expect(priced!.dealName).toBe("B");
  });

  it("an eligible unit counts toward the minimum even when a sale already makes it cheaper", () => {
    // Sale 5% on p1 → 950. Three units reach the 3-unit tier; 10% off regular = 900 wins.
    const [priced] = priceBasketLines(
      [line("p1", 1000, 3)],
      [sale({ value: 5, targets: { products: ["p1"] } })],
      [qdeal()],
    );
    expect(priced!.unitPrice).toBe(900);
    expect(priced!.dealType).toBe("QUANTITY");
  });

  it("a cheaper sale stays the winner, and a tie goes to the sale", () => {
    const cheaperSale = sale({ value: 30, targets: { products: ["p1"] } });
    const [a] = priceBasketLines([line("p1", 1000, 3)], [cheaperSale], [qdeal()]);
    expect(a!.unitPrice).toBe(700);
    expect(a!.dealType).toBe("SALE");

    const tie = sale({ value: 10, targets: { products: ["p1"] }, name: "Tie sale" });
    const [b] = priceBasketLines([line("p1", 1000, 3)], [tie], [qdeal()]);
    expect(b!.unitPrice).toBe(900);
    expect(b!.dealType).toBe("SALE");
    expect(b!.dealName).toBe("Tie sale");
  });

  it("matches the worked example: notebook 170 after sales, 160 at 6 or more", () => {
    const sales = [
      sale({ id: "brand", value: 10, targets: { brands: ["b1"] } }),
      sale({ id: "cat", discountType: "FIXED_AMOUNT", value: 30, targets: { categories: ["c1"] } }),
    ];
    const notebook = (quantity: number): BasketLine => ({
      key: "nb",
      product: { id: "nb", price: 200, categoryIds: ["c1"], brandId: "b1" },
      variantId: null,
      regularUnitPrice: 200,
      quantity,
    });
    const deal = qdeal({
      scope: "SAME_PRODUCT",
      targets: { products: ["nb"] },
      tiers: [{ minQuantity: 6, type: "PERCENTAGE", value: 20 }],
    });
    expect(priceBasketLines([notebook(1)], sales, [deal])[0]!.unitPrice).toBe(170);
    expect(priceBasketLines([notebook(5)], sales, [deal])[0]!.unitPrice).toBe(170);
    expect(priceBasketLines([notebook(6)], sales, [deal])[0]!.unitPrice).toBe(160);
  });

  it("an item an unreached deal targets is still full price", () => {
    const [priced] = priceBasketLines([line("p1", 1000, 2)], [], [qdeal()]);
    expect(priced!.isFullPrice).toBe(true);
  });
});

describe("quantity hints (next tier)", () => {
  it("names the nearest tier that would lower the price", () => {
    const deal = qdeal({
      tiers: [
        { minQuantity: 3, type: "PERCENTAGE", value: 10 },
        { minQuantity: 6, type: "PERCENTAGE", value: 20 },
      ],
    });
    const [priced] = priceBasketLines([line("p1", 1000, 2)], [], [deal]);
    expect(priced!.nextTier).toMatchObject({
      dealId: "qd-1",
      minQuantity: 3,
      unitsToAdd: 1,
      unitPriceAtTier: 900,
    });
    const [atThree] = priceBasketLines([line("p1", 1000, 3)], [], [deal]);
    expect(atThree!.nextTier).toMatchObject({
      minQuantity: 6,
      unitsToAdd: 3,
      unitPriceAtTier: 800,
    });
    const [atSix] = priceBasketLines([line("p1", 1000, 6)], [], [deal]);
    expect(atSix!.nextTier).toBeNull();
  });

  it("gives no hint when a sale is already as cheap as the tier", () => {
    const [priced] = priceBasketLines(
      [line("p1", 1000, 1)],
      [sale({ value: 30, targets: { products: ["p1"] } })],
      [qdeal()],
    );
    expect(priced!.nextTier).toBeNull();
  });

  it("gives no hint for an item no deal targets", () => {
    const [priced] = priceBasketLines([line("zzz", 1000, 1)], [], [qdeal()]);
    expect(priced!.nextTier).toBeNull();
  });

  it("counts units across options for the hint", () => {
    const lines = [
      line("p1", 1000, 1, { variantId: "a", key: "a" }),
      line("p1", 1000, 1, { variantId: "b", key: "b" }),
    ];
    const priced = priceBasketLines(lines, [], [qdeal()]);
    expect(priced.map((p) => p.nextTier?.unitsToAdd)).toEqual([1, 1]);
  });
});

describe("spend and save (§5.3)", () => {
  it("saves nothing below the minimum, and the minimum itself counts", () => {
    expect(spendDealSaving(spend(), 2999)).toBe(0);
    expect(spendDealSaving(spend(), 3000)).toBe(200);
  });

  it("percentage is rounded down and capped by the maximum", () => {
    const pct = spend({ discountType: "PERCENTAGE", value: 7, minimum: 1000 });
    expect(spendDealSaving(pct, 1999)).toBe(139); // 139.93
    const capped = spend({ discountType: "PERCENTAGE", value: 10, minimum: 1000, maximum: 150 });
    expect(spendDealSaving(capped, 5000)).toBe(150);
  });

  it("never discounts below zero", () => {
    expect(spendDealSaving(spend({ minimum: 50, value: 500 }), 100)).toBe(100);
  });

  it("an out-of-range percentage saves nothing instead of guessing", () => {
    expect(spendDealSaving(spend({ discountType: "PERCENTAGE", value: 95 }), 5000)).toBe(0);
  });

  it("with several deals the biggest saving applies", () => {
    const outcome = evaluateSpendDeals(
      [
        spend({ id: "a", name: "A", minimum: 1000, value: 100 }),
        spend({ id: "b", name: "B", minimum: 3000, value: 400 }),
      ],
      3500,
    );
    expect(outcome.applied).toMatchObject({ dealId: "b", saving: 400 });
  });

  it("a tie goes to the higher minimum, then the earlier id", () => {
    const outcome = evaluateSpendDeals(
      [
        spend({ id: "a", minimum: 1000, value: 200 }),
        spend({ id: "b", minimum: 2000, value: 200 }),
      ],
      3000,
    );
    expect(outcome.applied!.dealId).toBe("b");
    const sameMin = evaluateSpendDeals(
      [spend({ id: "z", value: 200 }), spend({ id: "a", value: 200 })],
      3000,
    );
    expect(sameMin.applied!.dealId).toBe("a");
  });

  it("hints at the nearest unreached deal that beats the current saving", () => {
    const deals = [
      spend({ id: "a", name: "A", minimum: 1000, value: 100 }),
      spend({ id: "b", name: "B", minimum: 3000, value: 400 }),
      spend({ id: "c", name: "C", minimum: 5000, value: 900 }),
    ];
    const outcome = evaluateSpendDeals(deals, 2600);
    expect(outcome.applied).toMatchObject({ dealId: "a", saving: 100 });
    expect(outcome.hint).toMatchObject({ dealId: "b", remaining: 400, savingAtMinimum: 400 });
  });

  it("gives no hint when nothing better is ahead, and a hint when nothing applies yet", () => {
    expect(evaluateSpendDeals([spend()], 4000).hint).toBeNull();
    expect(evaluateSpendDeals([spend()], 2500).hint).toMatchObject({ remaining: 500 });
    expect(evaluateSpendDeals([], 2500)).toEqual({ applied: null, hint: null });
  });

  it("does not hint at a deal that would save no more than the current one", () => {
    const deals = [
      spend({ id: "a", minimum: 1000, value: 300 }),
      spend({ id: "b", minimum: 2000, value: 300 }),
    ];
    expect(evaluateSpendDeals(deals, 1500).hint).toBeNull();
  });
});

describe("full-price total (§5.3)", () => {
  it("counts only lines no sale or quantity price lowered", () => {
    const deal = qdeal({ targets: { products: ["notebook"] } });
    const lines = priceBasketLines(
      [line("notebook", 200, 3), line("pens", 1000, 3), line("bag", 500, 1)],
      [sale({ value: 20, targets: { products: ["bag"] } })],
      [deal],
    );
    // notebook: quantity price; bag: sale price; pens: full price.
    expect(fullPriceTotal(lines)).toBe(3000);
  });

  it("matches the spec example: Rs. 3,200 of pens earns Rs. 200 off", () => {
    const lines = priceBasketLines(
      [line("pens", 3200, 1), line("notebook", 200, 6)],
      [sale({ value: 10, targets: { products: ["notebook"] } })],
      [],
    );
    const outcome = evaluateSpendDeals([spend()], fullPriceTotal(lines));
    expect(outcome.applied!.saving).toBe(200);
  });
});
