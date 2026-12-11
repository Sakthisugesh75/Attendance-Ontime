import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// eslint-config-next 16 ships flat configs, so no compatibility layer is needed.
export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // New React Compiler rules (react-hooks 7, arrived with Next 16). They flag patterns that work
    // today (latest-value refs, syncing state in effects), so they warn until each spot is reviewed.
    rules: {
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/refs": "warn",
    },
  },
  globalIgnores([
    "node_modules/**",
    ".next/**",
    ".next-*/**",
    "test-results/**",
    "playwright-report/**",
    "storage/**",
    "mobile/**",
    "native-app/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);
