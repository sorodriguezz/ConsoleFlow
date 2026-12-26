/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  // Fixed: `src-tauri/tauri.conf.json` names it. Its own port, so the sibling apps can run beside it.
  server: { port: 1440, strictPort: true, host: "127.0.0.1", watch: { ignored: ["**/src-tauri/**"] } },
  envPrefix: ["VITE_"],
  build: {
    target: ["safari16.4", "chrome111"],
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
  },
  test: { environment: "node", include: ["src/**/*.test.ts", "tests/*.test.ts"], restoreMocks: true },
});
