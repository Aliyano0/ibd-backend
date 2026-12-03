/**
 * Spec 054 §4.5 — the manual bank-transfer pending email must not claim a receipt was received.
 * The web path keeps the receipt wording; a manual order was entered by the shop, so its copy is
 * receipt-independent. These are the pure strings the template uses, so no mail is sent.
 */
import { describe, it, expect } from "@jest/globals";
import {
  pendingVerificationMessage,
  pendingVerificationNextSteps,
} from "@services/email.service.js";

describe("manual bank-transfer pending email copy", () => {
  it("keeps the receipt wording for a web order", () => {
    const message = pendingVerificationMessage("Bank Transfer", true);
    expect(message).toContain("payment receipt");
    expect(message).toContain("verify your payment");

    const steps = pendingVerificationNextSteps(true).join(" ");
    expect(steps).toContain("verifies your payment receipt");
  });

  it("never claims a receipt for a manual order", () => {
    const message = pendingVerificationMessage("Bank Transfer", false);
    expect(message.toLowerCase()).not.toContain("receipt");
    expect(message).toContain("confirm your payment");

    const steps = pendingVerificationNextSteps(false).join(" ");
    expect(steps.toLowerCase()).not.toContain("receipt");
    expect(steps).toContain("confirms your payment");
  });
});
