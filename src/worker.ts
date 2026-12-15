import "./server/env";
import { tick } from "./server/engine/tick";

const EVERY_MS = 5000;

// A separate long-lived process: `npm run worker`.
// All pending work lives in Postgres, so killing and restarting this loses nothing.
async function main() {
  console.log(`Worker started. Ticking every ${EVERY_MS / 1000}s.`);
  for (;;) {
    try {
      const result = await tick();
      if (result.jobs > 0 || result.sends > 0) {
        console.log(`tick: ${result.jobs} jobs, ${result.sends} sends`);
      }
    } catch (error) {
      console.error("tick failed, will retry:", error);
    }
    await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
  }
}

main();
