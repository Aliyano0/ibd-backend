/**
 * The transaction verdict and the failure classification behind it (spec 041 §6.15).
 *
 * The defect these pin was found live, not reasoned about: a JazzCash wallet payment
 * that the customer's bank had **definitively failed** arrived as a notification
 * carrying `status: requires_payment_method` — XPay's way of saying "you may try a
 * payment method again", which is also what a genuinely in-progress attempt says.
 * Reading only `pi_status` therefore filed a dead payment as *still live*: the
 * Payment stayed `PENDING`, no failure reason was recorded, and the panel stayed on
 * "still confirming" forever.
 *
 * The stub below is the shape XPay actually sent on 2026-09-29, trimmed to the
 * fields we act on.
 */

import { jest } from "@jest/globals";
import {
  XPAY_FAILURE_CODE,
  XPAY_TRANSACTION_STATUS,
  classifyProviderFailure,
  deriveIntentVerdict,
  isTransactionFailure,
  normaliseTransactionStatus,
} from "@services/xpay.mapper.js";

jest.setTimeout(20_000);

/** The live JazzCash failure, as `failureSignalsFromPayload` hands it to the classifier. */
const JAZZCASH_FAILURE = {
  // `transaction_details.status` on the wire
  transactionStatus: XPAY_TRANSACTION_STATUS.FAILED,
  gateway: "jazzcash-wallet",
  // `transaction_details.status_code_from_bank`
  statusCodeFromBank: "156",
  // `transaction_details.response_from_bank` — the prose the classifier reads and
  // never passes on. Wire names are mapped in `failureSignalsFromPayload`, which the
  // webhook path exercises end-to-end.
  responseFromBank:
    "Transaction failed. The CNIC and mobile number you provided do not match or the provided mobile number does not have a JazzCash Wallet. Please verify your details and try again.",
};

describe("deriveIntentVerdict — the transaction verdict (spec 041 §6.15)", () => {
  it('reads the failure out of transaction_details when pi_status only says "try again"', () => {
    const verdict = deriveIntentVerdict({
      piStatus: "requires_payment_method",
      transactionStatus: JAZZCASH_FAILURE.transactionStatus,
    });

    // The whole point: this combination used to be PENDING, which is what left the
    // customer on "still confirming" for a payment their wallet had refused.
    expect(verdict.internalStatus).toBe("FAILED");
    expect(verdict.source).toBe("transaction_details");
    expect(verdict.terminal).toBe(true);
    // Retryable on the same order — §9.1 keeps the order PENDING for a retry.
    expect(verdict.retryable).toBe(true);
    expect(verdict.unrecognised).toBe(false);
    expect(verdict.unrecognisedPiStatus).toBe(false);
    // The PI status is still mirrored verbatim, for diagnosis.
    expect(verdict.providerStatus).toBe("requires_payment_method");
    expect(verdict.transactionStatus).toBe("FAILED");
  });

  it("never lets a transaction failure block a succeeded PaymentIntent (A1)", () => {
    const verdict = deriveIntentVerdict({
      piStatus: "succeeded",
      transactionStatus: XPAY_TRANSACTION_STATUS.FAILED,
    });

    // A stale failure beside a success is the out-of-order case A1 exists for:
    // fulfilment must still be the outcome, and the source must say why.
    expect(verdict.internalStatus).toBe("PAID");
    expect(verdict.source).toBe("pi_status");
    expect(verdict.terminal).toBe(true);
  });

  it("keeps a genuinely live attempt live when there is no transaction verdict", () => {
    const verdict = deriveIntentVerdict({ piStatus: "requires_payment_method" });

    expect(verdict.internalStatus).toBe("PENDING");
    expect(verdict.source).toBe("pi_status");
    expect(verdict.retryable).toBe(true);
    expect(verdict.transactionStatus).toBeNull();
  });

  it("never lets a transaction verdict promote a payment", () => {
    // `CAPTURED` beside a non-terminal PI status: fulfilment still requires
    // `pi_status: succeeded` (§6.6 keeps CAPTURED as audit context).
    const verdict = deriveIntentVerdict({
      piStatus: "requires_payment_method",
      transactionStatus: XPAY_TRANSACTION_STATUS.CAPTURED,
    });

    expect(verdict.internalStatus).toBe("PENDING");
    expect(verdict.source).toBe("pi_status");
  });

  it("stays conservative when the payload contradicts itself", () => {
    // `requires_capture` means the authorization already succeeded and money is
    // committed, so a FAILED beside it must not turn a possibly-paid attempt into a
    // definitively failed one. The amount and fulfilment paths stay in charge.
    const verdict = deriveIntentVerdict({
      piStatus: "requires_capture",
      transactionStatus: XPAY_TRANSACTION_STATUS.FAILED,
    });

    expect(verdict.internalStatus).toBe("PENDING");
    expect(verdict.source).toBe("pi_status");
  });

  it("treats a failed challenge on a requires_action attempt as failed", () => {
    // The customer's 3-D Secure / wallet OTP prompt was on screen and failed.
    const verdict = deriveIntentVerdict({
      piStatus: "requires_action",
      transactionStatus: XPAY_TRANSACTION_STATUS.AUTHENTICATION_FAILED,
    });

    expect(verdict.internalStatus).toBe("FAILED");
    expect(verdict.source).toBe("transaction_details");
  });

  it("never acts on a PI status we do not recognise, even beside a transaction failure", () => {
    const verdict = deriveIntentVerdict({
      piStatus: "pending_authorization",
      transactionStatus: XPAY_TRANSACTION_STATUS.FAILED,
    });

    // A *present* status we cannot read might be new vocabulary whose semantics
    // contradict the failure (a future "authorised"-alike), so this stays the
    // conservative D1 case: record nothing, alert, and let ops extend the mapper.
    expect(verdict.unrecognised).toBe(true);
    expect(verdict.internalStatus).toBeNull();
    expect(verdict.source).toBe("none");
  });

  it("applies a transaction failure when the payload carries no PI status at all (D1)", () => {
    const verdict = deriveIntentVerdict({
      piStatus: "",
      transactionStatus: XPAY_TRANSACTION_STATUS.FAILED,
    });

    // No PI opinion to contradict, so the transaction verdict decides and the callers
    // apply it: a dead payment must never be reported as live merely because the
    // status field was empty.
    expect(verdict.internalStatus).toBe("FAILED");
    expect(verdict.source).toBe("transaction_details");
    // The absence is still surfaced as the D1 signal, so ops sees the odd payload…
    expect(verdict.unrecognisedPiStatus).toBe(true);
    // …but it is not unrecognised *vocabulary*, which would make the callers refuse to
    // apply a verdict they can in fact read.
    expect(verdict.unrecognised).toBe(false);
  });

  it("still changes nothing for an unrecognised status with no transaction verdict", () => {
    const verdict = deriveIntentVerdict({ piStatus: "some_future_status" });

    expect(verdict.internalStatus).toBeNull();
    expect(verdict.unrecognised).toBe(true);
    expect(verdict.source).toBe("none");
  });

  it("matches the transaction status case-insensitively and tolerates blanks", () => {
    expect(normaliseTransactionStatus("failed")).toBe("FAILED");
    expect(normaliseTransactionStatus("  FAILED ")).toBe("FAILED");
    expect(normaliseTransactionStatus("")).toBeNull();
    expect(normaliseTransactionStatus(null)).toBeNull();
    expect(normaliseTransactionStatus(undefined)).toBeNull();

    expect(isTransactionFailure("failed")).toBe(true);
    expect(isTransactionFailure("CAPTURED")).toBe(false);
    expect(isTransactionFailure(null)).toBe(false);

    const verdict = deriveIntentVerdict({
      piStatus: "requires_payment_method",
      transactionStatus: "failed",
    });
    expect(verdict.internalStatus).toBe("FAILED");
  });
});

describe("classifyProviderFailure — the reason the customer is shown (spec 041 §6.15)", () => {
  it("classifies the live JazzCash details mismatch as actionable, not generic", () => {
    const classified = classifyProviderFailure({
      ...JAZZCASH_FAILURE,
      piStatus: "requires_payment_method",
    });

    // The point of reading the verdict: "try again" is useless advice for a CNIC /
    // wallet-number mismatch, so the panel must be able to say what to check.
    expect(classified.code).toBe(XPAY_FAILURE_CODE.JAZZCASH_DETAILS_MISMATCH);
    expect(classified.detail).toBe(
      "pi=requires_payment_method txn=FAILED gateway=jazzcash-wallet bank=156",
    );
  });

  it("never puts the gateway’s own wording in the recorded detail (§8.3b rule 1)", () => {
    const classified = classifyProviderFailure({
      piStatus: "requires_payment_method",
      ...JAZZCASH_FAILURE,
    });

    // `detail` is returned by the status API to a browser, so no provider prose may
    // appear in it — not the sentence, not a fragment of it.
    expect(classified.detail).not.toMatch(/CNIC/i);
    expect(classified.detail).not.toMatch(/Transaction failed/i);
    expect(classified.detail).not.toMatch(/wallet number/i);
  });

  it("classifies any other JazzCash failure by rail, without inventing a reason", () => {
    const classified = classifyProviderFailure({
      piStatus: "requires_payment_method",
      transactionStatus: XPAY_TRANSACTION_STATUS.FAILED,
      gateway: "jazzcash-wallet",
      statusCodeFromBank: "999",
      responseFromBank: "Something went wrong at the wallet.",
    });

    expect(classified.code).toBe(XPAY_FAILURE_CODE.JAZZCASH_FAILED);
    expect(classified.detail).toBe(
      "pi=requires_payment_method txn=FAILED gateway=jazzcash-wallet bank=999",
    );
  });

  it("matches the details mismatch from the bank code or the prose alone", () => {
    // The bank code is the stable signal; the prose is the fallback if the code moves.
    expect(
      classifyProviderFailure({
        piStatus: "requires_payment_method",
        transactionStatus: "FAILED",
        gateway: "jazzcash-wallet",
        statusCodeFromBank: "156",
      }).code,
    ).toBe(XPAY_FAILURE_CODE.JAZZCASH_DETAILS_MISMATCH);

    expect(
      classifyProviderFailure({
        piStatus: "requires_payment_method",
        transactionStatus: "FAILED",
        gateway: "jazzcash-wallet",
        responseFromBank: "The CNIC you entered does not match our records.",
      }).code,
    ).toBe(XPAY_FAILURE_CODE.JAZZCASH_DETAILS_MISMATCH);
  });

  it("classifies declines, timeouts and failed authentication distinctly", () => {
    expect(
      classifyProviderFailure({
        piStatus: "requires_payment_method",
        transactionStatus: "FAILED",
        gateway: "bank-alfalah",
        responseFromBank: "Transaction declined by the issuer.",
      }).code,
    ).toBe(XPAY_FAILURE_CODE.DECLINED);

    // Acquirer decline codes, with no prose at all.
    expect(
      classifyProviderFailure({
        piStatus: "requires_payment_method",
        transactionStatus: "FAILED",
        gateway: "bank-alfalah",
        statusCodeFromBank: "51",
      }).code,
    ).toBe(XPAY_FAILURE_CODE.DECLINED);

    expect(
      classifyProviderFailure({
        piStatus: "requires_payment_method",
        transactionStatus: XPAY_TRANSACTION_STATUS.EXPIRED,
      }).code,
    ).toBe(XPAY_FAILURE_CODE.TIMED_OUT);

    expect(
      classifyProviderFailure({
        piStatus: "requires_action",
        transactionStatus: XPAY_TRANSACTION_STATUS.AUTHENTICATION_FAILED,
        gateway: "bank-alfalah",
      }).code,
    ).toBe(XPAY_FAILURE_CODE.AUTH_FAILED);
  });

  it("recognises a JazzCash rail from the notification method type alone", () => {
    // The gateway field is the primary signal; the method type is the fallback for a
    // notification that names the wallet only there.
    const classified = classifyProviderFailure({
      piStatus: "requires_payment_method",
      transactionStatus: "FAILED",
      notificationMethodType: "jazzcash-wallet",
    });

    expect(classified.code).toBe(XPAY_FAILURE_CODE.JAZZCASH_FAILED);
    expect(classified.detail).toBe("pi=requires_payment_method txn=FAILED");

    // …and a non-wallet rail must not be classified as a JazzCash problem.
    expect(
      classifyProviderFailure({
        piStatus: "requires_payment_method",
        transactionStatus: "FAILED",
        notificationMethodType: "card",
      }).code,
    ).toBe(XPAY_FAILURE_CODE.PAYMENT_FAILED);
  });

  it("falls back to a definitive generic failure when nothing is actionable", () => {
    const classified = classifyProviderFailure({
      piStatus: "requires_payment_method",
      transactionStatus: "FAILED",
    });

    expect(classified.code).toBe(XPAY_FAILURE_CODE.PAYMENT_FAILED);
    expect(classified.detail).toBe("pi=requires_payment_method txn=FAILED");
  });

  it("is total — an empty signal set still yields a usable code and detail", () => {
    const classified = classifyProviderFailure({});

    expect(classified.code).toBe(XPAY_FAILURE_CODE.PAYMENT_FAILED);
    expect(classified.detail).toBe("pi=none txn=none");
  });
});
