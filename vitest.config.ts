import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": rootDir,
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    exclude: [
      "node_modules",
      "dist",
      ".next",
      ".vinext",
      ".wrangler",
      ".sites-runtime",
      "outputs",
      "work",
      "tests/e2e/**",
    ],
  },
});
