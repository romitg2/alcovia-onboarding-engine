import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    // Every test file shares one Postgres database, so files run one at a time.
    fileParallelism: false,
    globalSetup: "./tests/global-setup.ts",
    // Tests always talk to the test database, never the dev one.
    env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "" },
  },
});
