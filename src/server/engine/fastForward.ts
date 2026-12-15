import { DateTime } from "luxon";
import { advanceClock, getSettings, now, nowFrom } from "../clock";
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

// Set the clock to an exact time of day (in the settings timezone), to the second.
// The clock only moves forward, so this means the NEXT time it is hh:mm:ss:
// later today if that is still ahead, otherwise tomorrow.
export async function fastForwardToTime(hour: number, minute: number, second: number) {
  const settings = await getSettings();
  const local = DateTime.fromJSDate(nowFrom(settings), { zone: settings.timezone });
  let target = local.set({ hour, minute, second, millisecond: 0 });
  if (target <= local) target = target.plus({ days: 1 });
  return fastForward(target.toMillis() - local.toMillis());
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
