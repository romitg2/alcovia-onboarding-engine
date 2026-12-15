import { advanceClock, now } from "../clock";
import { db } from "../db";
import { tick } from "./tick";

// Move the app clock forward, then let the engine catch up.
export async function fastForward(ms: number) {
  await advanceClock(ms);
  return tick();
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
