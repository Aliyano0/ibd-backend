/**
 * Spec 051 §7.7: an order must say how it is delivered. Delivery cost comes from the chosen method, so an order
 * without one was charged Rs. 0. No database needed: the request schema is the only way in over HTTP.
 */
import { createOrderSchema } from "../../src/validators/order.validator.ts";

describe("order request: delivery method", () => {
  const order = {
    shippingAddress: {
      fullName: "Delivery Test Buyer",
      phoneNumber: "+923005556667",
      addressLine1: "7 Delivery Lane",
      city: "Karachi",
      state: "Sindh",
      postalCode: "75120",
    },
    paymentMethod: "COD",
    guestEmail: "delivery@example.test",
    guestPhone: "+923005556667",
    guestFullName: "Delivery Test Buyer",
    items: [{ productId: "product-id", quantity: 1 }],
  };
  const problems = (body: unknown) => {
    const result = createOrderSchema.safeParse(body);
    return result.success
      ? []
      : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  };

  it.each(["COD", "XPAY_ONLINE"])("is required for a %s order", (paymentMethod) => {
    expect(problems({ ...order, paymentMethod })).toEqual([
      "shippingMethodId: Please select a delivery method",
    ]);
  });

  it("is required for a bank transfer too", () => {
    expect(
      problems({
        ...order,
        paymentMethod: "BANK_TRANSFER",
        paymentAccountSelected: "bank",
        receiptToken: "public-id.signature",
      }),
    ).toEqual(["shippingMethodId: Please select a delivery method"]);
  });

  it("is required for a signed-in order, which sends no guest fields or items", () => {
    expect(problems({ shippingAddress: order.shippingAddress, paymentMethod: "COD" })).toEqual([
      "shippingMethodId: Please select a delivery method",
    ]);
  });

  it.each([
    ["empty", ""],
    ["null", null],
    ["a number", 5],
  ])("cannot be %s", (_label, shippingMethodId) => {
    expect(problems({ ...order, shippingMethodId })).toEqual([
      "shippingMethodId: Please select a delivery method",
    ]);
  });

  it("accepts an order that names one", () => {
    expect(problems({ ...order, shippingMethodId: "method-id" })).toEqual([]);
  });
});
