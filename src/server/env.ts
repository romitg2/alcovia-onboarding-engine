// Loads .env for processes that Next.js does not start (worker, seed).
// Import this file first. On a host that sets real env vars there is no .env file.
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
