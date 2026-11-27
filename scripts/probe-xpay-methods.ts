/**
 * Method-vocabulary probe (spec 041 §2.7 / Q8): which `payment_method_types` values does the
 * XPay **Payments API** actually accept for our account?
 *
 * Why this exists: a live JazzCash attempt failed with the provider's own message,
 *
 *   "payment_method_types" must be one of [card, bank, token]
 *
 * …while our registry sent `jazzcash-wallet`, a value taken from the *hosted-checkout*
 * vocabulary (`payment_methods`) and therefore not necessarily valid on the PaymentIntent
 * endpoint. Guessing the replacement would be worse than not shipping the method, so this
 * probe asks the provider directly and prints the answer for each candidate. **Run it again**
 * before adding a new method to the registry or when the provider widens the enum — it is the
 * only source of truth for that value, and the answer is per account.
 *
 *   cd ibd-backend
 *   XPAY_BREAKER_FAILURE_THRESHOLD=99 npx tsx scripts/probe-xpay-methods.ts
 *
 * It creates unpaid test PaymentIntents in the sandbox (never confirms or captures one), so
 * no money moves. The raised breaker threshold keeps a run of 400s from opening the local
 * circuit mid-probe — the breaker is per process, so the running API is unaffected either way.
 * Expected output (sandbox, 2026-09-29): `ACCEPTED` for `card` / `bank` / `token` only, and
 * `REJECTED … http=400` for every wallet spelling — which is what §2.7's table records.
 */

import "dotenv/config";
import { XPAY_CONFIG } from "../src/config/xpay.js";
import { XPAY_API_PATHS, XPAY_CURRENCY } from "../src/services/xpay.constants.js";
import { postSigned } from "../src/services/xpay.client.js";

const CANDIDATES = [
  "card", // known-good control
  "bank",
  "token",
  "wallet",
  "jazzcash",
  "jazzcash-wallet",
  "easypaisa",
  "easypaisa-wallet",
];

interface CreateIntentResponse {
  _id?: string;
  pi_status?: string;
  pi_client_secret?: string;
  encryptionKey?: string;
}

interface ProviderDetails {
  status?: number;
  xpayMessage?: string;
  message?: string;
}

console.log(`[probe] base=${XPAY_CONFIG.apiBaseUrl} mode=${XPAY_CONFIG.mode}\n`);

for (const value of CANDIDATES) {
  const body = {
    amount: 100,
    currency: XPAY_CURRENCY,
    payment_method_types: value,
    customer: {
      name: "Probe Customer",
      email: "probe@example.com",
      phone: "+923001234567",
    },
    metadata: { probe: value },
  };

  try {
    const response = await postSigned<CreateIntentResponse>(XPAY_API_PATHS.CREATE_INTENT, body, {});
    console.log(
      `ACCEPTED  ${value.padEnd(17)} pi_status=${response.pi_status ?? "?"} id=${response._id ?? "?"}`,
    );
  } catch (error) {
    const err = error as { code?: string; message?: string; details?: ProviderDetails };
    const details = err.details ?? {};
    console.log(
      `REJECTED  ${value.padEnd(17)} code=${err.code ?? "?"} http=${details.status ?? "?"} ` +
        `provider="${(details.xpayMessage ?? err.message ?? "").replace(/\s+/g, " ").slice(0, 160)}"`,
    );
  }
}

process.exit(0);
