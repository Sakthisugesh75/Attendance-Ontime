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
  },
});
