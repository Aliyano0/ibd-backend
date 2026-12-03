/**
 * Spec 057 §6 — a kit shows once in every order email: its name, how many, its parts, the kit price.
 */
import { describe, it, expect } from "@jest/globals";
import { collapseKitLines } from "../../src/services/kit-email.ts";

const line = (over: Record<string, unknown>) => ({
  productName: "Item",
  variantName: null as string | null,
  quantity: 1,
  unitPrice: 100,
  totalPrice: 100,
  sku: "SKU",
  ...over,
});

describe("collapseKitLines", () => {
  it("leaves an order without kits untouched (same array)", () => {
    const items = [line({}), line({ productName: "Other" })];
    expect(collapseKitLines(items)).toBe(items);
  });

  it("replaces a kit's part lines with one line at the first part's position", () => {
    const items = [
      line({ productName: "Loose pen", totalPrice: 50, unitPrice: 50 }),
      line({
        productName: "Notebook",
        quantity: 4,
        totalPrice: 1846.15,
        kitGroupId: "g1",
        kitName: "School Kit",
        kitQuantity: 2,
        sku: "NB",
      }),
      line({
        productName: "Bag",
        quantity: 2,
        variantName: "Red",
        totalPrice: 553.85,
        kitGroupId: "g1",
        kitName: "School Kit",
        kitQuantity: 2,
        sku: "BG",
      }),
      line({ productName: "Ruler", totalPrice: 20, unitPrice: 20 }),
    ];
    const rows = collapseKitLines(items);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.productName)).toEqual(["Loose pen", "School Kit", "Ruler"]);
    expect(rows[1]).toMatchObject({
      quantity: 2,
      totalPrice: 2400,
      unitPrice: 1200,
      variantName: "Notebook × 2, Bag (Red) × 1",
      sku: "NB, BG",
    });
  });

  it("keeps two separate kits (or the same kit twice) as separate lines", () => {
    const part = (group: string) =>
      line({ productName: "P", totalPrice: 600, kitGroupId: group, kitName: "K", kitQuantity: 1 });
    expect(collapseKitLines([part("a"), part("b")])).toHaveLength(2);
  });

  it("adds the parts up to the paisa without floating-point drift", () => {
    const rows = collapseKitLines([
      line({ totalPrice: 0.1, kitGroupId: "g", kitName: "K", kitQuantity: 1 }),
      line({ totalPrice: 0.2, kitGroupId: "g", kitName: "K", kitQuantity: 1 }),
    ]);
    expect(rows[0]!.totalPrice).toBe(0.3);
  });
});
