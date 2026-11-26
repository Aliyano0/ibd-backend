/**
 * XPay constants tests (spec 041 §2.3, §2.7, §6.4 — finding G3).
 *
 * The amount rule is a money-handling contract: `amount` is whole PKR and
 * fractional totals round **up** (§2.3, product-owner decision). Rounding the
 * wrong way silently undercharges the customer relative to the order total.
 */

import { PaymentMethod, Prisma } from "@prisma/client";
import {
  XPAY_INTENT_METHOD_TYPES,
  XPAY_METHODS,
  XPAY_PI_STATUS,
  XPAY_WALLET_INTENT_METHOD,
  getXPayCheckoutMethods,
  getXPayMethodBySdkValue,
  isFractionalTotal,
  isNonTerminalPiStatus,
  isSucceededPiStatus,
  isXPayIntentMethodType,
  toXPayAmount,
} from "@services/xpay.constants.js";

describe("xpay.constants (spec 041 §2.3, §2.7, §6.4)", () => {
  describe("toXPayAmount", () => {
    it("passes through whole rupee totals with no adjustment", () => {
      expect(toXPayAmount(1649)).toEqual({
        amount: 1649,
        roundingAdjustment: new Prisma.Decimal(0),
      });
    });

    it("treats x.00 as exact (no adjustment)", () => {
      const result = toXPayAmount("1499.00");
      expect(result.amount).toBe(1499);
      expect(result.roundingAdjustment.isZero()).toBe(true);
    });

    it("rounds x.01 UP and records the 0.99 adjustment", () => {
      const result = toXPayAmount("1499.01");
      expect(result.amount).toBe(1500);
      expect(result.roundingAdjustment.toString()).toBe("0.99");
    });

    it("rounds x.50 UP and records the 0.50 adjustment", () => {
      const result = toXPayAmount("1499.50");
      expect(result.amount).toBe(1500);
      expect(result.roundingAdjustment.toString()).toBe("0.5");
    });

    it("never rounds down — a fractional total always rounds up", () => {
      for (const total of ["1000.01", "1000.33", "1000.99", "0.01"]) {
        const { amount } = toXPayAmount(total);
        expect(amount).toBeGreaterThanOrEqual(Number(total));
        expect(Number.isInteger(amount)).toBe(true);
      }
    });

    it("accepts Prisma Decimal, number and string inputs identically", () => {
      const fromDecimal = toXPayAmount(new Prisma.Decimal("2499.40"));

      expect(fromDecimal.amount).toBe(2500);
      expect(toXPayAmount(2499.4).amount).toBe(fromDecimal.amount);
      expect(toXPayAmount("2499.40").amount).toBe(fromDecimal.amount);
    });

    it("is exact for values that are lossy in binary floating point", () => {
      // 0.1 + 0.2 === 0.30000000000000004 in IEEE-754; Decimal keeps 0.30 exact.
      expect(toXPayAmount("0.30").amount).toBe(1);
      expect(toXPayAmount(new Prisma.Decimal("0.30")).roundingAdjustment.toString()).toBe("0.7");
      // The float path is not our input type, but must never crash.
      expect(Number.isInteger(toXPayAmount(0.1 + 0.2).amount)).toBe(true);
    });

    it("handles large totals without precision loss", () => {
      expect(toXPayAmount("999999.99").amount).toBe(1_000_000);
      expect(toXPayAmount(1_000_000).amount).toBe(1_000_000);
    });

    it("rejects zero and negative totals (invalid orders)", () => {
      expect(() => toXPayAmount(0)).toThrow(RangeError);
      expect(() => toXPayAmount("0.00")).toThrow(RangeError);
      expect(() => toXPayAmount(-1)).toThrow(RangeError);
      expect(() => toXPayAmount("-0.01")).toThrow(RangeError);
    });
  });

  describe("isFractionalTotal", () => {
    it("distinguishes paisa totals from whole-rupee totals", () => {
      expect(isFractionalTotal("1499.50")).toBe(true);
      expect(isFractionalTotal("1499.01")).toBe(true);
      expect(isFractionalTotal("1499.00")).toBe(false);
      expect(isFractionalTotal(1499)).toBe(false);
    });
  });

  describe("method registry (G3)", () => {
    it("offers exactly the MVP methods — Card and JazzCash", () => {
      const offered = getXPayCheckoutMethods()
        .map((method) => method.sdkValue)
        .sort();

      expect(offered).toEqual(["card", "jazzcash"]);
    });

    it("never offers a non-embedded or disabled method", () => {
      for (const method of getXPayCheckoutMethods()) {
        expect(method.enabled).toBe(true);
        expect(method.integrationMode).toBe("embedded");
      }
    });

    it("sends the API the intent type the provider accepts — `bank` for JazzCash", () => {
      // §6.14. This assertion is the fix for a live failure, and it used to assert the
      // opposite: `jazzcash-wallet` is the *hosted-checkout* spelling
      // (`payment_methods`), and this test encoded it as the PaymentIntent value
      // because §2.7's table compared the SDK against the hosted page. The endpoint
      // rejected it with `"payment_method_types" must be one of [card, bank, token]`,
      // and a probe of the sandbox confirmed `bank` as the accepted value.
      expect(getXPayMethodBySdkValue("jazzcash")?.apiValue).toBe("bank");
      expect(getXPayMethodBySdkValue("card")?.apiValue).toBe("card");
    });

    it("never carries a payment_method_types value the endpoint would reject", () => {
      // The invariant that makes §6.14 unrepeatable: whatever the registry holds, an
      // *offered* method must have a confirmed intent type from the probed enum. A new
      // method is added by establishing its value, not by guessing a plausible one.
      for (const method of getXPayCheckoutMethods()) {
        expect(XPAY_INTENT_METHOD_TYPES).toContain(method.apiValue);
      }
      // Non-offered methods may be unestablished (`null`), but never an unverified string.
      for (const method of Object.values(XPAY_METHODS)) {
        if (method.apiValue === null) continue;
        expect(XPAY_INTENT_METHOD_TYPES).toContain(method.apiValue);
      }
    });

    it("documents the provider enum exactly as the endpoint reported it", () => {
      // The message is the evidence: `must be one of [card, bank, token]`.
      expect([...XPAY_INTENT_METHOD_TYPES]).toEqual(["card", "bank", "token"]);
      expect(XPAY_WALLET_INTENT_METHOD).toBe("bank");
      expect(isXPayIntentMethodType("bank")).toBe(true);
      expect(isXPayIntentMethodType("jazzcash-wallet")).toBe(false);
      expect(isXPayIntentMethodType(null)).toBe(false);
      expect(isXPayIntentMethodType(undefined)).toBe(false);
    });

    it("records that JazzCash BNPL is NOT an embedded method", () => {
      // Prevents a later "assume every method is an element" mistake.
      expect(getXPayMethodBySdkValue("jazzcash_bnpl")?.integrationMode).toBe("server-to-server");
      expect(getXPayMethodBySdkValue("jazzcash_bnpl")?.enabled).toBe(false);
    });

    it("returns undefined for an unknown method", () => {
      expect(getXPayMethodBySdkValue("bitcoin")).toBeUndefined();
    });

    it("has a unique sdkValue per registry entry", () => {
      const keys = [
        "card",
        "jazzcash",
        "easypaisa",
        "googlepay",
        "bnpl",
        "raast_rtp",
        "raast_dqr",
        "jazzcash_bnpl",
      ];
      const sdkValues = keys.map((key) => getXPayMethodBySdkValue(key)?.sdkValue);

      expect(new Set(sdkValues).size).toBe(sdkValues.length);
    });
  });

  describe("generated Prisma client matches the applied migration", () => {
    it("exposes XPAY_ONLINE and no longer exposes PAYFAST_ONLINE", () => {
      // Guards the §4.1 rename end-to-end: the migration renames the Postgres
      // enum value in place, and the generated client must agree. If these ever
      // disagree, every order created through checkout would fail at insert time.
      expect(PaymentMethod.XPAY_ONLINE).toBe("XPAY_ONLINE");
      expect((PaymentMethod as unknown as Record<string, unknown>).PAYFAST_ONLINE).toBeUndefined();
    });

    it("keeps the pre-existing payment methods intact", () => {
      expect(PaymentMethod.COD).toBe("COD");
      expect(PaymentMethod.BANK_TRANSFER).toBe("BANK_TRANSFER");
    });
  });

  describe("PaymentIntent status helpers", () => {
    it("classifies non-terminal statuses — including requires_action", () => {
      expect(isNonTerminalPiStatus(XPAY_PI_STATUS.REQUIRES_PAYMENT_METHOD)).toBe(true);
      expect(isNonTerminalPiStatus(XPAY_PI_STATUS.REQUIRES_ACTION)).toBe(true);
      expect(isNonTerminalPiStatus(XPAY_PI_STATUS.REQUIRES_CAPTURE)).toBe(true);
      expect(isNonTerminalPiStatus(XPAY_PI_STATUS.SUCCEEDED)).toBe(false);
    });

    it("is defensive about missing or unexpected statuses", () => {
      expect(isNonTerminalPiStatus(undefined)).toBe(false);
      expect(isNonTerminalPiStatus(null)).toBe(false);
      expect(isNonTerminalPiStatus("")).toBe(false);
      expect(isNonTerminalPiStatus("some_future_status")).toBe(false);
    });

    it("recognises succeeded exactly", () => {
      expect(isSucceededPiStatus(XPAY_PI_STATUS.SUCCEEDED)).toBe(true);
      expect(isSucceededPiStatus("Succeeded")).toBe(false);
      expect(isSucceededPiStatus(undefined)).toBe(false);
    });
  });
});
