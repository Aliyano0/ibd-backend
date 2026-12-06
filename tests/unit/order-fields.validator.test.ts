/**
 * Spec 061 B4: web orders, checkout drafts and manual orders read addresses, lines and phone numbers through the same
 * pieces. Drafts follow the order phone rule since 2026-12-06 (owner decision, spec 061 §6).
 */
import { createManualOrderSchema, createOrderSchema } from "@validators/order.validator.js";
import { createDraftOrderSchema } from "@validators/payment.validator.js";

const address = {
  fullName: "Test Buyer",
  phoneNumber: "0300 123-4567",
  addressLine1: "12 Main Road, Landhi",
  city: "Karachi",
  state: "Sindh",
  postalCode: "75160",
};
const line = { productId: "p1", quantity: 2, giftWrap: true, giftMessage: "  Happy birthday  " };

const order = (over: Record<string, unknown> = {}) => ({
  shippingAddress: address,
  billingAddress: address,
  paymentMethod: "COD",
  shippingMethodId: "s1",
  items: [line],
  ...over,
});
const draft = (over: Record<string, unknown> = {}) => ({
  shippingAddress: address,
  billingAddress: address,
  paymentMethod: "COD",
  items: [line],
  subtotal: 100,
  total: 100,
  ...over,
});

const schemas = [
  ["web order", createOrderSchema, order],
  ["checkout draft", createDraftOrderSchema, draft],
] as const;

const issues = (result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => (result.error?.issues ?? []).map((i) => `${i.path.join(".")}: ${i.message}`);

describe.each(schemas)("%s fields", (_name, schema, body) => {
  it("normalises both phone numbers and defaults the country", () => {
    const parsed = schema.parse(body());
    for (const a of [parsed.shippingAddress, parsed.billingAddress!]) {
      expect(a.phoneNumber).toBe("+923001234567");
      expect(a.country).toBe("Pakistan");
    }
  });

  it.each(["+92 300 1234567", "923001234567", "3001234567"])("accepts %s", (phoneNumber) => {
    const parsed = schema.parse(body({ shippingAddress: { ...address, phoneNumber } }));
    expect(parsed.shippingAddress.phoneNumber).toBe("+923001234567");
  });

  it.each(["", "12345", "call me", "+44 20 7946 0958"])("refuses the phone %j", (phoneNumber) => {
    for (const key of ["shippingAddress", "billingAddress"]) {
      const result = schema.safeParse(body({ [key]: { ...address, phoneNumber } }));
      expect(issues(result)).toEqual([`${key}.phoneNumber: Invalid Pakistani phone number`]);
    }
  });

  it("names every missing address field", () => {
    const empty = {
      fullName: "",
      phoneNumber: "0300 1234567",
      addressLine1: "",
      city: "",
      state: "",
      postalCode: "",
    };
    expect(issues(schema.safeParse(body({ shippingAddress: empty })))).toEqual([
      "shippingAddress.fullName: Full name is required",
      "shippingAddress.addressLine1: Address line 1 is required",
      "shippingAddress.city: City is required",
      "shippingAddress.state: State is required",
      "shippingAddress.postalCode: Postal code is required",
    ]);
  });

  it("checks each line and the guest email", () => {
    const result = schema.safeParse(
      body({ items: [{ productId: "", quantity: 0 }], guestEmail: "not-an-email" }),
    );
    expect(issues(result).sort()).toEqual([
      "guestEmail: Valid email is required",
      "items.0.productId: Product ID is required",
      "items.0.quantity: Quantity must be positive",
    ]);
  });

  it("drops unknown fields from addresses and lines", () => {
    const parsed = schema.parse(
      body({ shippingAddress: { ...address, extra: 1 }, items: [{ ...line, unitPrice: 1 }] }),
    );
    expect(parsed.shippingAddress).not.toHaveProperty("extra");
    expect(parsed.items![0]).not.toHaveProperty("unitPrice");
  });
});

describe("manual order phone", () => {
  const manual = (phoneNumber: string) =>
    createManualOrderSchema.safeParse({
      channel: "PHONE",
      fullName: "Test Buyer",
      phoneNumber,
      addressLine1: "12 Main Road",
      city: "Karachi",
      items: [{ productId: "p1", quantity: 1 }],
      shippingMethodId: "s1",
      paymentMethod: "COD",
      expectedTotal: 100,
    });

  it("follows the same rule", () => {
    expect(manual("0300-1234567").data?.phoneNumber).toBe("+923001234567");
    expect(issues(manual("12345"))).toEqual(["phoneNumber: Invalid Pakistani phone number"]);
  });
});
