import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./tests/unit/cerudewParserSetup.mjs"],
    include: ["tests/unit/**/*.{test,spec}.{ts,tsx,mjs}"],
    passWithNoTests: false,
  },
});
