import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["./tests/unit/cerudewParserSetup.mjs"],
    include: ["tests/perf/**/*.perf.node.test.ts"],
    testTimeout: 60_000,
    reporters: ["default", "./tests/perf/support/perfReporter.mjs"],
  },
});
