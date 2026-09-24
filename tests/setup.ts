// Test setup and global configuration

// Mock environment variables for testing
process.env.NODE_ENV = 'test';
process.env.PORT = '5001';
process.env.JWT_SECRET = 'test-jwt-secret-key-for-testing-only';
// Required at boot by src/config/jwt.ts — provide it so tests never depend on a
// developer's local .env (CI has none).
process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-for-testing-only';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test_db';

// Spec 041 §7.2 (H2): CSRF_SECRET is now REQUIRED and must be >= 32 chars — the
// public hard-coded fallback was removed, so src/middleware/csrf.middleware.ts
// throws on import if it is absent. Supplied here for the same reason as above.
process.env.CSRF_SECRET = 'test-csrf-secret-key-for-testing-only-32chars-min';

// Spec 041 §11: src/config/xpay.ts refuses to boot when XPay is enabled without
// credentials. Tests must not depend on a developer's .env (CI has none), so the
// gateway is DISABLED here and the values below are obvious placeholders. Suites
// that exercise XPay logic pass explicit values (secrets, amounts) rather than
// reading the real environment.
process.env.XPAY_ENABLED = 'false';
process.env.XPAY_MODE = 'test';
process.env.XPAY_STAGE_API_BASE_URL = 'https://xstak-pay-stg.xstak.com';
process.env.XPAY_STAGE_API_KEY = 'xpay_sk_test_unit-tests-only';
process.env.XPAY_STAGE_PUBLIC_KEY = 'xpay_pk_test_unit-tests-only';
process.env.XPAY_ACCOUNT_ID = 'test-account-id';
process.env.XPAY_API_SIGNATURE_SECRET = 'unit-test-api-signature-secret';
process.env.XPAY_API_WEBHOOK_SECRET = 'unit-test-webhook-hmac-secret';
process.env.XPAY_SDK_URL = 'https://js.xstak.com/v5/xpay-stage.js';

// Add any global test utilities or mocks here
// For example: jest.setTimeout(10000);
