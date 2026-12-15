import { expect, test } from "vitest";
import { isInsideWindow, nextAllowedTime } from "@/server/engine/quietHours";
import { ist } from "./helpers";

// These tests never touch the database. CI runs them with TZ=America/New_York.
const settings = { windowStart: "08:00", windowEnd: "20:00", timezone: "Asia/Kolkata" };

test("10:00 PM returns 8:00 AM the next day", () => {
  expect(nextAllowedTime(ist("2026-12-15 22:00"), settings)).toEqual(ist("2026-12-16 08:00"));
});

test("7:59 AM returns 8:00 AM the same day", () => {
  expect(nextAllowedTime(ist("2026-12-15 07:59"), settings)).toEqual(ist("2026-12-15 08:00"));
});

test("7:59 PM is unchanged", () => {
  expect(nextAllowedTime(ist("2026-12-15 19:59"), settings)).toEqual(ist("2026-12-15 19:59"));
});

test("8:00 PM returns 8:00 AM the next day", () => {
  expect(nextAllowedTime(ist("2026-12-15 20:00"), settings)).toEqual(ist("2026-12-16 08:00"));
});

test("8:00 AM exactly is inside the window", () => {
  expect(nextAllowedTime(ist("2026-12-15 08:00"), settings)).toEqual(ist("2026-12-15 08:00"));
  expect(isInsideWindow(ist("2026-12-15 08:00"), settings)).toBe(true);
  expect(isInsideWindow(ist("2026-12-15 20:00"), settings)).toBe(false);
});

test("just after midnight returns 8:00 AM the same day", () => {
  expect(nextAllowedTime(ist("2026-12-16 00:30"), settings)).toEqual(ist("2026-12-16 08:00"));
});

test("a custom window (9:00 to 18:00) is respected", () => {
  const custom = { windowStart: "09:00", windowEnd: "18:00", timezone: "Asia/Kolkata" };
  expect(nextAllowedTime(ist("2026-12-15 08:30"), custom)).toEqual(ist("2026-12-15 09:00"));
  expect(nextAllowedTime(ist("2026-12-15 17:59"), custom)).toEqual(ist("2026-12-15 17:59"));
  expect(nextAllowedTime(ist("2026-12-15 18:00"), custom)).toEqual(ist("2026-12-16 09:00"));
});

test("the answer does not depend on the process timezone", () => {
  // 10:00 PM IST is 4:30 PM UTC: still "daytime" for a UTC or New York server.
  const result = nextAllowedTime(new Date("2026-12-15T16:30:00Z"), settings);
  expect(result.toISOString()).toBe("2026-12-16T02:30:00.000Z");
});
