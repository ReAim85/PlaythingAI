import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    testTimeout: 15000,
    hookTimeout: 60000,
    globalSetup: ["./test/global-setup.js"],
    setupFiles: ["./test/setup-env.js"],
    // One shared throwaway database: run test files one after another (also keeps memory low).
    fileParallelism: false,
  },
});
