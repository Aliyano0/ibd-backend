/**
 * Inquiry + category-image validation (spec 045).
 * Pure: no database, no network.
 */

import { describe, it, expect } from "@jest/globals";
import { createInquirySchema, normalizePhone } from "@validators/inquiry.validator.js";
import { createCategorySchema, updateCategorySchema } from "@validators/product.validator.js";

const valid = {
  type: "BULK_ORDER" as const,
  name: "Ahmed Khan",
  phone: "0333 235 9864",
  message: "I need 50 reams of A4 paper for our office.",
};

describe("normalizePhone", () => {
  it.each([
    ["0333 235 9864", "923332359864"],
    ["03332359864", "923332359864"],
    ["+92 333 2359864", "923332359864"],
    ["0092-333-2359864", "923332359864"],
    ["(021) 3500 1234", "922135001234"],
    ["923332359864", "923332359864"],
  ])("normalises %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each(["", "abc", "12345", "0333-ABC-9864", "+", "9".repeat(16), "12 34"])(
    "rejects %j",
    (input) => {
      expect(normalizePhone(input)).toBeNull();
    },
  );
});

describe("createInquirySchema", () => {
  it("accepts a complete valid submission and stores the phone as international digits", () => {
    const parsed = createInquirySchema.parse(valid);
    expect(parsed.phone).toBe("923332359864");
    expect(parsed.email).toBeUndefined();
  });

  it('trims text fields and turns an empty email into "not provided"', () => {
    const parsed = createInquirySchema.parse({ ...valid, name: "  Ahmed Khan  ", email: "" });
    expect(parsed.name).toBe("Ahmed Khan");
    expect(parsed.email).toBeUndefined();
  });

  it("accepts a real email and every allowed source", () => {
    expect(
      createInquirySchema.parse({ ...valid, email: "a@b.pk", source: "hero-school" }).email,
    ).toBe("a@b.pk");
  });

  it.each([
    ["unknown type", { type: "RETAIL" }],
    ["one-letter name", { name: "A" }],
    ["name over 100 chars", { name: "x".repeat(101) }],
    ["bad phone", { phone: "call me" }],
    ["bad email", { email: "not-an-email" }],
    ["message under 10 chars", { message: "need pens" }],
    ["message over 2000 chars", { message: "x".repeat(2001) }],
    ["quantity over 100 chars", { quantity: "x".repeat(101) }],
    ["delivery area over 150 chars", { deliveryArea: "x".repeat(151) }],
    ["unknown source", { source: "somewhere-else" }],
  ])("rejects %s", (_label, override) => {
    expect(createInquirySchema.safeParse({ ...valid, ...override }).success).toBe(false);
  });

  it("lets the honeypot field through validation — the service is what discards it", () => {
    expect(createInquirySchema.parse({ ...valid, website: "http://spam.example" }).website).toBe(
      "http://spam.example",
    );
  });
});

describe("category imageUrl", () => {
  const category = { name: "Pens", slug: "pens" };

  it("accepts a Cloudinary URL and null (clears the photo)", () => {
    const url = "https://res.cloudinary.com/dcfbribvg/image/upload/v1/pens.jpg";
    expect(createCategorySchema.parse({ ...category, imageUrl: url }).imageUrl).toBe(url);
    expect(updateCategorySchema.parse({ imageUrl: null }).imageUrl).toBeNull();
    expect(createCategorySchema.parse(category).imageUrl).toBeUndefined();
  });

  it.each([
    "https://evil.example/pens.jpg",
    "http://res.cloudinary.com/x/y.jpg",
    "javascript:alert(1)",
    "not a url",
  ])("rejects %s", (imageUrl) => {
    expect(createCategorySchema.safeParse({ ...category, imageUrl }).success).toBe(false);
    expect(updateCategorySchema.safeParse({ imageUrl }).success).toBe(false);
  });
});
