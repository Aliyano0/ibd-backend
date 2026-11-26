/**
 * Order-receipt assembly & recipient resolution (spec 041 §10 — gaps G-1 + G-2).
 *
 * The XPay notifications need a database and an SMTP server, so their *transitions*
 * are pinned by the DB-backed suites (which deliberately stub the notification
 * layer) and their *content* is pinned here, through the one pure surface the
 * notification path has: turning a loaded order into the shape the templates read,
 * and deciding who the mail goes to.
 *
 * That surface is where a silent mistake costs the most — a paid order whose receipt
 * is addressed to nobody, a guest receipt with a blank greeting, variant attributes
 * printed as the raw JSON string Prisma hands back. None of it needs a database.
 *
 * The receipt also has two callers (checkout and the XPay success path) precisely
 * because they must not drift, so these tests describe the shared contract rather
 * than one caller's habit.
 */

import { jest } from "@jest/globals";

// The mapper logs nothing itself, but it shares a module graph with the email
// service; automocking the logger keeps the suite quiet and matches the convention
// used by the other suites that reach into service modules.
jest.mock("@utils/logger.js");

import {
  buildOrderReceiptData,
  resolveOrderRecipient,
  type OrderReceiptSource,
} from "@services/order-email.service.js";

/** A paid XPay order for a registered customer, as Prisma returns it. */
const makeOrder = (overrides: Partial<OrderReceiptSource> = {}): OrderReceiptSource => ({
  id: "ord_1",
  orderNumber: "IBD-2026-0001",
  createdAt: new Date("2026-09-24T10:15:00Z"),
  userId: "usr_1",
  paymentMethod: "XPAY_ONLINE",
  subtotal: "1500.00",
  total: "1649.00",
  shippingAddress: JSON.stringify({
    fullName: "Ayesha Khan",
    phoneNumber: "+923001234567",
    addressLine1: "12 Mall Road",
    addressLine2: "Gulberg III",
    city: "Lahore",
    postalCode: "54000",
    country: "Pakistan",
  }),
  items: [
    {
      productName: "Atomic Habits",
      sku: "BK-001",
      quantity: 2,
      unitPrice: "500.00",
      totalPrice: "1000.00",
      variantName: "Paperback",
      variantAttributes: JSON.stringify({ format: "Paperback", language: "English" }),
    },
  ],
  ...overrides,
});

const identity = { customerEmail: "buyer@example.com", customerName: "Ayesha Khan" };

describe("buildOrderReceiptData (spec 041 §10)", () => {
  it("maps Decimal and JSON columns into the plain values the templates read", () => {
    const data = buildOrderReceiptData(makeOrder(), identity);

    expect(data.orderId).toBe("ord_1");
    expect(data.orderNumber).toBe("IBD-2026-0001");
    expect(data.subtotal).toBe(1500);
    expect(data.total).toBe(1649);
    expect(data.items).toEqual([
      {
        name: "Atomic Habits",
        sku: "BK-001",
        quantity: 2,
        unitPrice: 500,
        totalPrice: 1000,
        variantName: "Paperback",
        variantAttributes: { format: "Paperback", language: "English" },
        giftWrap: null,
      },
    ]);
    expect(data.giftWrapTotal).toBe(0);
  });

  it("carries a gift-wrapped line with its fee and message, and the wrap total (spec 047)", () => {
    const data = buildOrderReceiptData(
      makeOrder({
        giftWrapTotal: "200.00",
        items: [
          {
            ...makeOrder().items[0]!,
            giftWrap: true,
            giftWrapFee: "200.00",
            giftMessage: "Happy birthday!",
          },
        ],
      }),
      identity,
    );
    expect(data.items[0]!.giftWrap).toEqual({ fee: 200, message: "Happy birthday!" });
    expect(data.giftWrapTotal).toBe(200);
  });

  it("accepts an already-parsed address as well as the stored string", () => {
    const parsed = makeOrder({
      shippingAddress: {
        fullName: "Bilal Ahmed",
        phoneNumber: "+923009876543",
        addressLine1: "5 Test Street",
        city: "Karachi",
        postalCode: "75500",
        country: "Pakistan",
      },
    });

    const data = buildOrderReceiptData(parsed, identity);

    expect(data.shippingAddress.fullName).toBe("Bilal Ahmed");
    expect(data.shippingAddress.city).toBe("Karachi");
  });

  it("omits a missing second address line instead of sending `undefined`", () => {
    // `exactOptionalPropertyTypes` is on, and the template joins these with `<br>`,
    // so an explicit `undefined` would render as the literal string "undefined".
    const data = buildOrderReceiptData(
      makeOrder({
        shippingAddress: JSON.stringify({
          fullName: "Ayesha Khan",
          phoneNumber: "+923001234567",
          addressLine1: "12 Mall Road",
          city: "Lahore",
          postalCode: "54000",
          country: "Pakistan",
        }),
      }),
      identity,
    );

    expect("addressLine2" in data.shippingAddress).toBe(false);
  });

  it("defaults the country, and survives an address that cannot be parsed", () => {
    // A malformed address must never be able to block the receipt for a paid order.
    const data = buildOrderReceiptData(makeOrder({ shippingAddress: "not json" }), identity);

    expect(data.shippingAddress.country).toBe("Pakistan");
    expect(data.shippingAddress.fullName).toBe("");
    expect(data.shippingAddress.addressLine1).toBe("");
  });

  it("drops variant attributes that are not strings", () => {
    const base = makeOrder().items[0]!;

    const data = buildOrderReceiptData(
      makeOrder({
        items: [{ ...base, variantAttributes: JSON.stringify({ size: 42, colour: "Blue" }) }],
      }),
      identity,
    );

    expect(data.items[0]?.variantAttributes).toEqual({ colour: "Blue" });
  });

  it("reports no variant attributes when there are none to report", () => {
    const base = makeOrder().items[0]!;

    const data = buildOrderReceiptData(
      makeOrder({ items: [{ ...base, variantAttributes: null }] }),
      identity,
    );

    expect(data.items[0]?.variantAttributes).toBeNull();
  });
});

/**
 * The delivery charge the customer actually paid.
 *
 * This was a real, customer-facing defect: the receipt hard-coded "FREE" while the
 * total printed directly beneath it came from the same row and *did* include delivery,
 * so an order under the free-shipping threshold produced a receipt saying "Shipping:
 * FREE" and then adding Rs. 200 to the total. Delivery is threshold-dependent
 * (order.service.ts charges `conditionalCost` below `freeShippingThreshold`, 0 at or
 * above), so the stored value is the only one that can be printed honestly.
 */
describe("the receipt reports the delivery charge it actually applied", () => {
  it("carries a charged delivery through as a number, so the total can be checked against it", () => {
    // 1500 subtotal + Rs. 200 delivery (a Rs. 1200 threshold this order did not reach)
    // = 1700. The total is overridden rather than reusing the fixture's 1649, which
    // predates this field and is asserted elsewhere for its own sake.
    const data = buildOrderReceiptData(
      makeOrder({ shippingCost: "200.00", total: "1700.00" }),
      identity,
    );

    expect(data.shippingCost).toBe(200);
    expect(data.subtotal + data.shippingCost!).toBe(data.total);
  });

  it('reports zero as zero, which is what makes "FREE" true rather than assumed', () => {
    // At or above the threshold the charge is 0 — that is the only case where FREE is
    // a statement about the order rather than a literal someone typed.
    const data = buildOrderReceiptData(
      makeOrder({ shippingCost: "0.00", total: "1500.00" }),
      identity,
    );

    expect(data.shippingCost).toBe(0);
    expect(data.subtotal + data.shippingCost!).toBe(data.total);
  });

  it("omits the field when the row has none, so the template cannot invent a FREE", () => {
    // An absent value must not become 0: that would print "FREE" for an order whose
    // delivery cost we simply do not know.
    expect(buildOrderReceiptData(makeOrder(), identity).shippingCost).toBeUndefined();
    expect(
      buildOrderReceiptData(makeOrder({ shippingCost: null }), identity).shippingCost,
    ).toBeUndefined();
  });
});

describe("resolveOrderRecipient (spec 041 §10)", () => {
  it("prefers the account holder for a registered order", () => {
    expect(
      resolveOrderRecipient({
        guestEmail: null,
        user: { email: "account@example.com", fullName: "Ayesha Khan" },
        shippingAddress: "{}",
      }),
    ).toEqual({ email: "account@example.com", name: "Ayesha Khan" });
  });

  it("falls back to the guest email and the delivery name for a guest order", () => {
    // A guest order has `guestEmail` but no guest-name column, so the name has to
    // come out of the delivery address — otherwise the receipt opens with a blank
    // greeting, which is exactly the kind of detail that only shows up in production.
    expect(
      resolveOrderRecipient({
        guestEmail: "guest@example.com",
        user: null,
        shippingAddress: JSON.stringify({ fullName: "Bilal Ahmed" }),
      }),
    ).toEqual({ email: "guest@example.com", name: "Bilal Ahmed" });
  });

  it("reports an empty email when the order has no reachable recipient", () => {
    // Callers treat this as skip-and-log: an `EmailLog` row addressed to nobody is
    // worse than no row at all.
    expect(resolveOrderRecipient({ guestEmail: null, user: null, shippingAddress: "{}" })).toEqual({
      email: "",
      name: "",
    });
  });
});
