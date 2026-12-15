import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

if (existsSync(".env")) process.loadEnvFile(".env");

const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;

// Browser tests against the built app (`npm run e2e` builds first).
// The app runs on its own port and talks to the test database, never the dev one.
export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  // One database and one app clock are shared, so the files run one at a time, in order.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  use: { baseURL: BASE_URL },
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `${BASE_URL}/admin/login`,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      APP_URL: BASE_URL, // links inside messages must point at this server
    },
  },
});
