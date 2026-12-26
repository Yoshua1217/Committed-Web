import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated test exports, PDF.js distribution files and Capacitor
    // copies of the same web build. Lint the source and tests once.
    ".next-ink-test/**",
    "public/pdf.worker*.mjs",
    "public/pdf-wasm/**",
    "android/app/src/main/assets/public/**",
    "android/app/build/**",
    "android/build/**",
  ]),
]);

export default eslintConfig;
