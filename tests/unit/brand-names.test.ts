/** Spec 052 §3: how a brand name becomes its unique key and its URL slug. No database. */
import { brandNameKey, brandSlug, cleanBrandName } from "../../src/utils/brand-name.ts";
import { createBrandSchema, updateBrandSchema } from "../../src/validators/brand.validator.ts";

describe("brand names", () => {
  it("trims, single-spaces and drops invisible characters", () => {
    expect(cleanBrandName("  Kids \t\n Wish  ")).toBe("Kids Wish");
    expect(cleanBrandName("Dol​lar﻿")).toBe("Dollar");
  });

  it("gives the same key to names that differ only in case, spacing or character width", () => {
    const key = brandNameKey("Dollar");
    for (const same of ["dollar", "  DOLLAR ", "Ｄｏｌｌａｒ"]) {
      expect(brandNameKey(same)).toBe(key);
    }
    expect(brandNameKey("Dollar Pro")).not.toBe(key);
  });

  it.each([
    ["M&G", "m-and-g"],
    ["Kids Wish", "kids-wish"],
    ["  STD  ", "std"],
    ["Crayola®", "crayola"],
    ["Café Noir", "cafe-noir"],
    ["A,B / C", "a-b-c"],
    ["3M", "3m"],
  ])("slug of %j is %j", (name, slug) => {
    expect(brandSlug(name)).toBe(slug);
  });
});

describe("brand request bodies", () => {
  it("cleans the name and defaults the type to BRAND", () => {
    expect(createBrandSchema.parse({ name: "  Euro   Pen " })).toEqual({
      name: "Euro Pen",
      type: "BRAND",
    });
  });

  it("drops fields a caller may not set", () => {
    const parsed = createBrandSchema.parse({
      name: "Casio",
      slug: "mine",
      nameKey: "mine",
      displayOrder: 1,
      isActive: false,
    });
    expect(parsed).toEqual({ name: "Casio", type: "BRAND" });
  });

  it.each(["", "   ", "&&&", "پیانو", "x".repeat(61)])("rejects the name %j", (name) => {
    expect(createBrandSchema.safeParse({ name }).success).toBe(false);
  });

  it("rejects an unknown type", () => {
    expect(createBrandSchema.safeParse({ name: "Oxford", type: "AUTHOR" }).success).toBe(false);
  });

  it("does not add a type to an update that has none", () => {
    expect(updateBrandSchema.parse({ isActive: true })).toEqual({ isActive: true });
  });

  it.each([{}, { slug: "new-slug" }])("rejects an update that changes nothing: %j", (body) => {
    expect(updateBrandSchema.safeParse(body).success).toBe(false);
  });
});
