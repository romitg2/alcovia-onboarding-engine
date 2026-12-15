import { db, type Db } from "./db";

// The only place that reads the real clock.
// App time = real time + Settings.clockOffsetMs, so the admin can fast-forward.
export async function now(client: Db = db): Promise<Date> {
  const settings = await client.settings.findUnique({ where: { id: 1 } });
  return new Date(Date.now() + Number(settings?.clockOffsetMs ?? 0));
}

// Move the clock forward. It never moves back.
export async function advanceClock(ms: number, client: Db = db): Promise<void> {
  if (ms <= 0) return;
  await client.settings.update({
    where: { id: 1 },
    data: { clockOffsetMs: { increment: BigInt(Math.ceil(ms)) } },
  });
}
