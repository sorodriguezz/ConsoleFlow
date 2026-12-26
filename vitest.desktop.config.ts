import { defineConfig } from "vitest/config";

/** The suites that need the real application: `pnpm test:desktop`. */
export default defineConfig({
  test: { environment: "node", include: ["tests/desktop/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000, maxWorkers: 2 },
});
