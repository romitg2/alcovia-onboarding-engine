import { DateTime } from "luxon";

export type SendWindow = { windowStart: string; windowEnd: string; timezone: string };

// The earliest moment at or after `t` when a message may go out.
// Inside the window: `t` itself. Before it: today at windowStart.
// At or after windowEnd: tomorrow at windowStart.
// All math is done in settings.timezone, so the server's own timezone does not matter.
export function nextAllowedTime(t: Date, settings: SendWindow): Date {
  const local = DateTime.fromJSDate(t, { zone: settings.timezone });
  const [startHour, startMinute] = settings.windowStart.split(":").map(Number);
  const [endHour, endMinute] = settings.windowEnd.split(":").map(Number);
  const start = local.set({ hour: startHour, minute: startMinute, second: 0, millisecond: 0 });
  const end = local.set({ hour: endHour, minute: endMinute, second: 0, millisecond: 0 });

  if (local < start) return start.toJSDate();
  if (local >= end) return start.plus({ days: 1 }).toJSDate();
  return t;
}

export function isInsideWindow(t: Date, settings: SendWindow): boolean {
  return nextAllowedTime(t, settings).getTime() === t.getTime();
}
