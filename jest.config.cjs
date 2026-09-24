/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  // The package is ESM ("type": "module"), so Jest must treat .ts files as ESM
  // and ts-jest must emit ESM. Run with: node --experimental-vm-modules node_modules/jest/bin/jest.js
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/__tests__/**/*.ts', '**/?(*.)+(spec|test).ts'],
  extensionsToTreatAsEsm: ['.ts'],
  transform: {
    '^.+\\.ts$': ['ts-jest', { useESM: true }],
  },
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/**/*.interface.ts',
    '!src/**/*.types.ts',
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text', 'lcov', 'html'],
  moduleNameMapper: {
    // Source imports use ".js" suffixes which resolve to .ts files at build time
    '^(\\.{1,2}/.*)\\.js$': '$1',
    '^@config/(.*)\\.js$': '<rootDir>/src/config/$1',
    '^@config/(.*)$': '<rootDir>/src/config/$1',
    '^@controllers/(.*)\\.js$': '<rootDir>/src/controllers/$1',
    '^@controllers/(.*)$': '<rootDir>/src/controllers/$1',
    '^@services/(.*)\\.js$': '<rootDir>/src/services/$1',
    '^@services/(.*)$': '<rootDir>/src/services/$1',
    '^@middleware/(.*)\\.js$': '<rootDir>/src/middleware/$1',
    '^@middleware/(.*)$': '<rootDir>/src/middleware/$1',
    '^@routes/(.*)\\.js$': '<rootDir>/src/routes/$1',
    '^@routes/(.*)$': '<rootDir>/src/routes/$1',
    '^@utils/(.*)\\.js$': '<rootDir>/src/utils/$1',
    '^@utils/(.*)$': '<rootDir>/src/utils/$1',
    '^@types/(.*)\\.js$': '<rootDir>/src/types/$1',
    '^@types/(.*)$': '<rootDir>/src/types/$1',
    '^@validators/(.*)\\.js$': '<rootDir>/src/validators/$1',
    '^@validators/(.*)$': '<rootDir>/src/validators/$1',
    // `@jobs` is declared in tsconfig.json (`@jobs/*` → `./src/jobs/*`) and used by
    // src/app.ts, but was missing here — so every suite that imported the app
    // failed with "Cannot find module '@jobs/index.js' from 'src/app.ts'".
    '^@jobs/(.*)\\.js$': '<rootDir>/src/jobs/$1',
    '^@jobs/(.*)$': '<rootDir>/src/jobs/$1',
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
  verbose: true,
};
