import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname) },
    // Lets `import "server-only"` resolve to its no-op build inside tests.
    conditions: ["react-server"],
  },
  // tsconfig keeps JSX as-is for Next's compiler; tests need it turned into React calls.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    experimental: {
      // Vitest 5 caches transformed files in node_modules/.vitest-cache between runs. A stale entry
      // there made every file fail at describe() with "Cannot read properties of undefined (reading
      // 'config')" (vitest loaded twice) until the cache was cleared. Off: a few seconds slower, reliable.
      fsModuleCache: false,
    },
  },
});
