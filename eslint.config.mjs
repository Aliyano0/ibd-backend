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
 * - Rules are errors. The legacy warnings were cleared in spec 058; CI runs `eslint . --max-warnings 0`
 *   (package.json `lint:ci`), so a warning fails too.
 */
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
