import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import prettier from "eslint-config-prettier/flat";
import globals from "globals";
import tseslint from "typescript-eslint";

/**
 * Lint policy (spec 051 foundation). Replaces the legacy .eslintrc.json, which ESLint 9+ no longer reads, so the
 * backend had no working lint at all before this.
 *
 * - `src/` is linted with type information (the same tsconfig the build uses), so promise and type-safety rules
 *   catch real bugs: a forgotten `await`, a floating promise, an `any` leaking out of JSON.
 * - `tests/`, `scripts/`, `prisma/` and the root helper scripts are outside the build's tsconfig, so they get the
 *   syntax-level rules only.
 * - Rules the legacy code breaks widely are held at "warn" (LEGACY_WARN) so CI can gate on them today. CI runs
 *   `eslint . --max-warnings <baseline>` (package.json `lint:ci`): the count can only go down. Lower the baseline
 *   whenever a cleanup lands. Anything not listed stays an error.
 */
const LEGACY_WARN = {
  // Untyped request bodies and third-party payloads. Narrow them as the modules are touched.
  "@typescript-eslint/no-explicit-any": "warn",
  "@typescript-eslint/no-unsafe-assignment": "warn",
  "@typescript-eslint/no-unsafe-member-access": "warn",
  "@typescript-eslint/no-unsafe-argument": "warn",
  "@typescript-eslint/no-unsafe-call": "warn",
  "@typescript-eslint/no-unsafe-return": "warn",
  // Express handlers are passed to router.get(...) as async functions; Express 5 awaits them.
  "@typescript-eslint/no-misused-promises": "warn",
  // Handlers declared `async` for a uniform signature even when nothing is awaited (they return a value).
  "@typescript-eslint/require-await": "warn",
  // Logger and error-mapping code that stringifies values of unknown shape on purpose.
  "@typescript-eslint/no-base-to-string": "warn",
  "@typescript-eslint/restrict-template-expressions": "warn",
  // Global Express type augmentation lives in a namespace (src/types, logging middleware).
  "@typescript-eslint/no-namespace": "warn",
};

export default defineConfig([
  globalIgnores([
    "dist/",
    "coverage/",
    "logs/",
    "public/",
    "monitoring/",
    // Specs hold archived example bundles (copies of source files from a past spec), not live code.
    "specs/",
    "spec/",
    "docs/",
    "node_modules/",
    "prisma/migrations/",
    "jest.config.cjs",
    "test-*.js",
  ]),
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      ...LEGACY_WARN,
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      // Use the logger (src/utils/logger.ts); console.warn and console.error stay available for boot failures.
      "no-console": ["warn", { allow: ["warn", "error"] }],
      "no-var": "error",
      "prefer-const": "error",
    },
  },
  {
    // Outside the build's tsconfig: syntax-level rules only, and the test globals.
    files: ["tests/**/*.ts", "scripts/**/*.{ts,js,mjs,cjs}", "prisma/**/*.ts", "*.{ts,js,mjs,cjs}"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { ...globals.node, ...globals.jest } },
    rules: { "no-console": "off", "@typescript-eslint/no-require-imports": "off" },
  },
  prettier,
]);
