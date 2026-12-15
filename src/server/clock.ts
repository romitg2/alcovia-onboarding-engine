import type { Settings } from "@prisma/client";
import { db, type Db } from "./db";

// Settings are read fresh every time, so a config change needs no restart.
export function getSettings(client: Db = db): Promise<Settings> {
  return client.settings.findUniqueOrThrow({ where: { id: 1 } });
}

// The only place that reads the real clock.
// App time = real time + Settings.clockOffsetMs, so the admin can fast-forward.
export function nowFrom(settings: Settings): Date {
  return new Date(Date.now() + Number(settings.clockOffsetMs));
}

export async function now(client: Db = db): Promise<Date> {
  return nowFrom(await getSettings(client));
}

// Move the clock forward. It never moves back.
export async function advanceClock(ms: number, client: Db = db): Promise<void> {
  if (ms <= 0) return;
  await client.settings.update({
    where: { id: 1 },
    data: { clockOffsetMs: { increment: BigInt(Math.ceil(ms)) } },
  });
}
