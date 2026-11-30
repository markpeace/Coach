import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": "next/dist/compiled/server-only/empty.js",
    },
  },
  test: { environment: "node", include: ["tests/**/*.test.ts"], sequence: { concurrent: false } },
});
