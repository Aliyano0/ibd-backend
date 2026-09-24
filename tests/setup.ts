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

// Add any global test utilities or mocks here
// For example: jest.setTimeout(10000);
