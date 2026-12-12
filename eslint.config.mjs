import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // CommonJS entry points (Node launchers, PM2/systemd helpers, Prisma seed) legitimately use require().
    files: ["**/*.cjs", "scripts/**/*.js", "prisma/**/*.js"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    // Test and benchmark code may use `any` for deliberately malformed inputs and fixtures.
    files: ["tests/**/*.ts", "e2e/**/*.ts", "scripts/benchmark-*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated test output.
    "playwright-report/**",
    "test-results/**",
    "unwanted_items/**",
  ]),
]);

export default eslintConfig;
