// Test setup and global configuration

import dotenv from "dotenv";
import { assertSafeTestDatabase, OPT_OUT_VARIABLE } from "./helpers/database-guard.js";

// Read BEFORE `.env` is loaded, so only the shell can opt out of the guard: a line left in `.env` does not count.
const hostAllowedByShell = process.env[OPT_OUT_VARIABLE];

// Load a developer's `.env` BEFORE the defaults below are assigned. Variables assigned explicitly in this file still
// win, because those assignments run after dotenv (which never overwrites a variable that already exists) — so unit
// tests keep their controlled, offline values.
// Called here, not `import "dotenv/config"`: Jest loads that CommonJS module ahead of this file's other statements,
// whatever the import order, which let `.env` set the opt-out.
dotenv.config({ path: process.env.DOTENV_CONFIG_PATH });

// Runs before every test file, so nothing can connect first. A remote database is refused (spec 051 §7.1).
assertSafeTestDatabase(process.env, hostAllowedByShell);

// Mock environment variables for testing
process.env.NODE_ENV = "test";
// No scheduled jobs in tests. Loading the app calls initializeJobs(), which would register the real crons
// (abandoned-cart email, payment sweeps) against whatever database is configured, and their timers stop Jest exiting.
process.env.JOBS_ENABLED = "false";
process.env.PORT = "5001";
process.env.JWT_SECRET = "test-jwt-secret-key-for-testing-only";
// Required at boot by src/config/jwt.ts — provide it so tests never depend on a
// developer's local .env (CI has none).
process.env.JWT_REFRESH_SECRET = "test-jwt-refresh-secret-for-testing-only";
// Placeholder ONLY when no database is configured at all (CI with no service
// container). DB-backed suites detect this exact value and skip rather than fail,
// so "no database" reads as skipped instead of broken — see
// tests/helpers/db-availability.ts.
if (!process.env.DATABASE_URL && !process.env.DIRECT_URL) {
  process.env.DATABASE_URL = "postgresql://placeholder:placeholder@localhost:5432/not-configured";
}

// Keep each Jest worker's connection pool small. Suites run in parallel and every worker
// is a separate process with its own pool, so the app default (20) means four DB-backed
// suites can open up to 80 connections at once — which exhausts a small Postgres and
// surfaces as "Connection terminated unexpectedly" in whichever suite loses the race, not
// as a clear configuration error.
//
// 5 was enough for three DB-touching suites; adding `xpay-intent-guards.db` made the
// four-way parallel combination fail intermittently (observed 2026-09-27: the whole
// `xpay-endpoints.http` suite failing on `prisma:error Connection terminated unexpectedly`
// while the same suite passed alone and inside the full 22-suite run). 2 is ample: a suite
// exercises its tests sequentially, so it needs one connection plus headroom for the
// fixture/assertion interleaving — and the cap is what matters when four workers overlap
// while one file ends and the next starts.
process.env.DATABASE_POOL_MAX = "2";

// Spec 041 §7.2 (H2): CSRF_SECRET is now REQUIRED and must be >= 32 chars — the
// public hard-coded fallback was removed, so src/middleware/csrf.middleware.ts
// throws on import if it is absent. Supplied here for the same reason as above.
process.env.CSRF_SECRET = "test-csrf-secret-key-for-testing-only-32chars-min";

// Spec 041 §11: src/config/xpay.ts refuses to boot when XPay is enabled without
// credentials. Tests must not depend on a developer's .env (CI has none), so the
// gateway is DISABLED here and the values below are obvious placeholders. Suites
// that exercise XPay logic pass explicit values (secrets, amounts) rather than
// reading the real environment.
process.env.XPAY_ENABLED = "false";
process.env.XPAY_MODE = "test";
process.env.XPAY_API_BASE_URL = "https://xstak-pay-stg.xstak.com";
process.env.XPAY_API_KEY = "xpay_sk_test_unit-tests-only";
process.env.XPAY_PUBLIC_KEY = "xpay_pk_test_unit-tests-only";
process.env.XPAY_ACCOUNT_ID = "test-account-id";
process.env.XPAY_API_SIGNATURE_SECRET = "unit-test-api-signature-secret";
process.env.XPAY_API_WEBHOOK_SECRET = "unit-test-webhook-hmac-secret";
process.env.XPAY_SDK_URL = "https://js.xstak.com/v5/xpay-stage.js";

// Spec 041 §10 (G-1/G-2): the XPay transitions now send customer + admin email, and
// the DB-backed suites drive those transitions for real. Loading `.env` above has
// already loaded a developer's `.env`, which on a working checkout carries live Brevo
// credentials — so without this guard a `npm test` emailed a real provider (and the
// admin alert address) from the test process. Verified: 21 provider sends in one run of
// the XPay suites, including "Payment could not be completed" and the amount-mismatch
// alert for throwaway fixtures.
//
// Forced to the local, credential-less path instead: `sendViaNodemailer` then only logs
// "would be sent" and writes an `EmailLog` row with status FAILED, so the notification
// code is still exercised end to end without a network call. Assigned explicitly rather
// than deleted because `email.service.ts` reads these at module load and would otherwise
// fall back to a real `smtp.gmail.com` transport built from the remaining values.
process.env.EMAIL_SERVICE = "nodemailer";
process.env.EMAIL_USER = "";
process.env.EMAIL_PASSWORD = "";

// Add any global test utilities or mocks here
// For example: jest.setTimeout(10000);
