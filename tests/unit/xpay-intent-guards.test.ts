/**
 * XPay intent guards & validation (spec 041 §5.1, §5.6, §5.7).
 *
 * These checks decide whether a payment attempt may start at all. They are pure
 * functions over plain data, so they run without a database — and the cases that
 * matter most are the *negative* ones: a wrong caller, a method we do not offer,
 * a missing contact detail, a half-supplied guest proof.
 */

import {
  xpayCreateIntentSchema,
  xpayIntentIdParamSchema,
  xpayStatusQuerySchema,
} from "@validators/payment.validator.js";
import {
  isRefreshRequested,
  resolveCheckoutMethod,
  assertOrderPayable,
  buildCustomerDetails,
  type OrderForPayment,
} from "@services/xpay.service.js";
import {
  AlreadyPaidError,
  InvalidPaymentMethodError,
  OrderNotPayableError,
  PaymentConfigurationError,
  UnsupportedPaymentMethodError,
} from "@utils/payment-errors.js";
import { XPAY_METHODS } from "@services/xpay.constants.js";

/** Minimal order fixture — only the fields the guards read. */
const makeOrder = (overrides: Partial<OrderForPayment> = {}): OrderForPayment =>
  ({
    id: "ord_1",
    orderNumber: "IBD-2026-0001",
    status: "PENDING",
    paymentMethod: "XPAY_ONLINE",
    paymentStatus: "PENDING",
    total: "1649.00",
    guestEmail: "buyer@example.com",
    guestPhone: "+923001234567",
    userId: null,
    shippingAddress: JSON.stringify({
      fullName: "Ayesha Khan",
      phoneNumber: "+923001234567",
      addressLine1: "12 Mall Road",
      city: "Lahore",
      state: "Punjab",
      postalCode: "54000",
      country: "Pakistan",
    }),
    billingAddress: null,
    user: null,
    payment: { id: "pay_1", xpayAttemptCount: 0, xpayPaymentIntentId: null },
    ...overrides,
  }) as OrderForPayment;

describe("xpayCreateIntentSchema (spec 041 §5.7)", () => {
  it("accepts a guest payload with both proof fields", () => {
    const result = xpayCreateIntentSchema.safeParse({
      orderId: "ord_1",
      paymentMethod: "jazzcash",
      guestEmail: "buyer@example.com",
      orderNumber: "IBD-2026-0001",
    });
    expect(result.success).toBe(true);
  });

  it("defaults the method to card", () => {
    expect(xpayCreateIntentSchema.parse({ orderId: "ord_1" }).paymentMethod).toBe("card");
  });

  it("rejects a guest proof carrying only one of the two fields", () => {
    // Half a proof reads as "no proof" at the ownership check, so it must be
    // rejected here rather than silently downgraded.
    expect(xpayCreateIntentSchema.safeParse({ orderId: "o", guestEmail: "a@b.com" }).success).toBe(
      false,
    );
    expect(xpayCreateIntentSchema.safeParse({ orderId: "o", orderNumber: "IBD-1" }).success).toBe(
      false,
    );
  });

  it("rejects a method outside the SDK vocabulary", () => {
    expect(
      xpayCreateIntentSchema.safeParse({ orderId: "o", paymentMethod: "bitcoin" }).success,
    ).toBe(false);
  });

  it("rejects the honeypot and a missing order id", () => {
    expect(xpayCreateIntentSchema.safeParse({ orderId: "o", _honeypot: "bot" }).success).toBe(
      false,
    );
    expect(xpayCreateIntentSchema.safeParse({ orderId: "" }).success).toBe(false);
  });
});

describe("xpayIntentIdParamSchema (spec 041 §5.7)", () => {
  it("accepts a well-formed intent id", () => {
    expect(
      xpayIntentIdParamSchema.safeParse({ paymentIntentId: "xpay_pi_abc123-XYZ" }).success,
    ).toBe(true);
  });

  it("rejects junk before it reaches the ledger lookup", () => {
    for (const value of ["", "abc", "xpaypi_1", "xpay_pi_' OR 1=1"]) {
      expect(xpayIntentIdParamSchema.safeParse({ paymentIntentId: value }).success).toBe(false);
    }
  });
});

describe("xpayStatusQuerySchema (spec 041 §5.2)", () => {
  it("accepts an empty query (a pure DB read)", () => {
    expect(xpayStatusQuerySchema.safeParse({}).success).toBe(true);
  });

  it("accepts the documented refresh values and rejects arbitrary ones", () => {
    for (const refresh of ["1", "true", "0", "false"]) {
      expect(xpayStatusQuerySchema.safeParse({ refresh }).success).toBe(true);
    }
    expect(xpayStatusQuerySchema.safeParse({ refresh: "yes" }).success).toBe(false);
  });

  it("is the only definition of the refresh semantics", () => {
    expect(isRefreshRequested("1")).toBe(true);
    expect(isRefreshRequested("true")).toBe(true);
    for (const value of ["0", "false", "", undefined, "yes"]) {
      expect(isRefreshRequested(value as string | undefined)).toBe(false);
    }
  });
});

describe("assertOrderPayable (spec 041 §5.1 preconditions)", () => {
  it("passes for a payable XPay order", () => {
    expect(() => assertOrderPayable(makeOrder())).not.toThrow();
  });

  it("rejects a COD / bank-transfer order", () => {
    expect(() => assertOrderPayable(makeOrder({ paymentMethod: "COD" }))).toThrow(
      InvalidPaymentMethodError,
    );
  });

  it("rejects an already-paid order", () => {
    expect(() => assertOrderPayable(makeOrder({ paymentStatus: "PAID" }))).toThrow(
      AlreadyPaidError,
    );
  });

  it("rejects a cancelled or refunded order", () => {
    expect(() => assertOrderPayable(makeOrder({ status: "CANCELLED" }))).toThrow(
      OrderNotPayableError,
    );
    expect(() => assertOrderPayable(makeOrder({ status: "REFUNDED" }))).toThrow(
      OrderNotPayableError,
    );
  });
});

describe("resolveCheckoutMethod (spec 041 G3)", () => {
  it("resolves the MVP methods to their API values", () => {
    expect(resolveCheckoutMethod("card").apiValue).toBe("card");
    // §6.14: the intent type for a wallet is `bank`; the element is what says *which*
    // wallet. The old value here (`jazzcash-wallet`) came from the hosted-checkout
    // vocabulary and was rejected by the Payments API on a live attempt.
    expect(resolveCheckoutMethod("jazzcash").apiValue).toBe("bank");
  });

  it("refuses to send an intent type the provider does not accept", () => {
    // Mutation test: put the exact value that broke live JazzCash back into the registry
    // and prove the request is never attempted. Without this guard the 400 comes back
    // mapped as PROVIDER_METHOD_NOT_ENABLED, i.e. the customer is told *their* method is
    // unavailable — the misdiagnosis §6.14 exists to prevent.
    const original = XPAY_METHODS.card.apiValue;
    XPAY_METHODS.card.apiValue = "jazzcash-wallet" as never;
    try {
      expect(() => resolveCheckoutMethod("card")).toThrow(PaymentConfigurationError);
    } finally {
      XPAY_METHODS.card.apiValue = original;
    }

    // …and the guard is about the *value*, not the method: restoring it fixes the call.
    expect(resolveCheckoutMethod("card").apiValue).toBe("card");
  });

  it("refuses a method whose intent type has never been established", () => {
    // `null` is not "unset by accident": easypaisa/Google Pay/Raast cannot be enabled
    // until their intent type is confirmed with the provider (§2.7, §6.14).
    const original = XPAY_METHODS.easypaisa.enabled;
    XPAY_METHODS.easypaisa.enabled = true;
    try {
      expect(XPAY_METHODS.easypaisa.apiValue).toBeNull();
      expect(() => resolveCheckoutMethod("easypaisa")).toThrow(PaymentConfigurationError);
    } finally {
      XPAY_METHODS.easypaisa.enabled = original;
    }
  });

  it("refuses a method that is not enabled for our account", () => {
    expect(() => resolveCheckoutMethod("easypaisa")).toThrow(UnsupportedPaymentMethodError);
  });

  it("refuses a method that is not embedded", () => {
    // Prevents a later "every method is an element" assumption.
    expect(() => resolveCheckoutMethod("jazzcash_bnpl")).toThrow(UnsupportedPaymentMethodError);
  });

  it("refuses an unknown method", () => {
    expect(() => resolveCheckoutMethod("bitcoin")).toThrow(UnsupportedPaymentMethodError);
  });
});

describe("buildCustomerDetails (spec 041 §2.3)", () => {
  it("prefers the account details and parses the JSON shipping address", () => {
    const details = buildCustomerDetails(
      makeOrder({
        user: {
          id: "u1",
          email: "member@example.com",
          fullName: "Member Name",
          phoneNumber: "+920000000000",
        },
      }),
    );

    expect(details.email).toBe("member@example.com");
    expect(details.name).toBe("Member Name");
    expect(details.phone).toBe("+920000000000");
    expect(details.shipping.city).toBe("Lahore");
    expect(details.shipping.country).toBe("Pakistan");
  });

  it("falls back to the guest fields for a guest order", () => {
    const details = buildCustomerDetails(makeOrder());
    expect(details.email).toBe("buyer@example.com");
    expect(details.name).toBe("Ayesha Khan");
    expect(details.shipping.address1).toBe("12 Mall Road");
  });

  it("fails with a customer-safe error when a required field is missing", () => {
    // XPay requires all three fields, so this must surface here rather than as an
    // opaque provider 400 after we have already asked for a card.
    expect(() =>
      buildCustomerDetails(makeOrder({ guestPhone: null, shippingAddress: "{}" })),
    ).toThrow(OrderNotPayableError);
  });
});
