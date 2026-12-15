import { advanceClock, now } from "../clock";
import { db } from "../db";
import { sendQueuedMessages } from "./sendQueuedMessages";
import { tick } from "./tick";

// Move the app clock forward, then let the engine catch up.
//
// Send retries that fall inside the jump (1, 5, 15 minutes after a failure) happen at
// their own times on the way, so one "+1 hour" shows the whole retry-then-fallback story.
// Only the sender runs on the way. Jobs run once, at the end, which is why a large
// jump still produces one reminder per student and not a backlog.
export async function fastForward(ms: number) {
  const target = new Date((await now()).getTime() + ms);
  let sends = 0;
  for (;;) {
    const at = await now();
    const retry = await db.message.findFirst({
      where: { status: "QUEUED", nextAttemptAt: { gt: at, lte: target } },
      orderBy: { nextAttemptAt: "asc" },
    });
    if (!retry) break;
    await advanceClock(retry.nextAttemptAt.getTime() - at.getTime());
    sends += await sendQueuedMessages();
  }
  await advanceClock(target.getTime() - (await now()).getTime());
  const result = await tick();
  return { jobs: result.jobs, sends: sends + result.sends };
}

// Move the clock to the earliest pending job, so the demo never has to wait.
// Returns the time it jumped to, or null when nothing is scheduled.
export async function jumpToNextDueJob(): Promise<Date | null> {
  const at = await now();
  const next = await db.job.findFirst({
    where: { status: "PENDING", dueAt: { gt: at }, student: { paused: false } },
    orderBy: { dueAt: "asc" },
  });
  if (!next) return null;
  await advanceClock(next.dueAt.getTime() - at.getTime());
  await tick();
  return next.dueAt;
}
