import { defineConfig } from "vitest/config";

/** The suites that need the real application: `pnpm test:desktop`. Most of them type zsh; Windows has one of its own. */
const windows = process.platform === "win32";
const include = windows ? ["tests/desktop/{windows,editor,updates,ssh-access}.test.ts"] : ["tests/desktop/**/*.test.ts"];
const exclude = windows ? [] : ["tests/desktop/windows.test.ts"];
export default defineConfig({
  test: { environment: "node", include, exclude, testTimeout: process.env.CI ? 120_000 : 60_000, hookTimeout: 60_000, maxWorkers: process.env.CI ? 1 : 2 },
});
