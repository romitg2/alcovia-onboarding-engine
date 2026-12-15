import { runDueJobs } from "./runDueJobs";
import { sendQueuedMessages } from "./sendQueuedMessages";

// Schedule, then send, until there is nothing left to do right now.
// Safe to call at any time and from several places at once: all the claiming
// happens in Postgres with SKIP LOCKED and unique keys.
export async function tick(): Promise<{ jobs: number; sends: number }> {
  let jobs = 0;
  let sends = 0;
  for (;;) {
    const ranJobs = await runDueJobs();
    const attempted = await sendQueuedMessages();
    jobs += ranJobs;
    sends += attempted;
    if (ranJobs === 0 && attempted === 0) break;
  }
  return { jobs, sends };
}
