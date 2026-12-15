import { beforeEach, expect, test } from "vitest";
import { now } from "@/server/clock";
import { db } from "@/server/db";
import { fastForward, jumpToNextDueJob } from "@/server/engine/fastForward";
import { tick } from "@/server/engine/tick";
import { enterStudent, HOUR, ist, resetDb, setNow } from "./helpers";

beforeEach(resetDb);

const near = (actual: Date, expected: Date) =>
  expect(Math.abs(actual.getTime() - expected.getTime())).toBeLessThan(2000);

test("demo: entry at 6:00 PM sends at 6:00 PM, the reminder waits for 8:00 AM, the next is due at 12:00 PM", async () => {
  await setNow(ist("2026-12-15 18:00"));
  const student = await enterStudent();
  await tick();

  // First message: sent at 6:00 PM.
  const first = await db.message.findMany({ where: { studentId: student.id } });
  expect(first).toHaveLength(3);
  for (const m of first) {
    expect(m.status).toBe("SENT");
    near(m.sentAt!, ist("2026-12-15 18:00"));
  }

  // The 10:00 PM reminder is held: its job is due at 8:00 AM.
  const reminder = await db.job.findFirstOrThrow({ where: { sequence: 1 } });
  expect(reminder.dueAt).toEqual(ist("2026-12-16 08:00"));

  // Nothing goes out at 10:00 PM.
  await fastForward(4 * HOUR);
  expect(await db.message.count()).toBe(3);

  // "Jump to next due job" lands exactly on 8:00 AM and the reminder goes out.
  const jumpedTo = await jumpToNextDueJob();
  expect(jumpedTo).toEqual(ist("2026-12-16 08:00"));
  near(await now(), ist("2026-12-16 08:00"));
  const sent = await db.message.findMany({ where: { jobId: reminder.id } });
  expect(sent).toHaveLength(3);
  for (const m of sent) {
    expect(m.status).toBe("SENT");
    near(m.sentAt!, ist("2026-12-16 08:00"));
  }

  // The one after is due at 12:00 PM.
  const following = await db.job.findFirstOrThrow({ where: { sequence: 2 } });
  near(following.dueAt, ist("2026-12-16 12:00"));
  expect(following.status).toBe("PENDING");
});

test("jump to next due job lands exactly on the earliest dueAt", async () => {
  await setNow(ist("2026-12-15 10:00"));
  await enterStudent("pay_1");
  await tick();
  await setNow(ist("2026-12-15 11:00"));
  await enterStudent("pay_2");
  await tick();

  const earliest = await db.job.findFirstOrThrow({ where: { status: "PENDING" }, orderBy: { dueAt: "asc" } });
  near(earliest.dueAt, ist("2026-12-15 14:00"));

  const jumpedTo = await jumpToNextDueJob();
  expect(jumpedTo).toEqual(earliest.dueAt);
  const after = await now();
  expect(after.getTime()).toBeGreaterThanOrEqual(earliest.dueAt.getTime());
  expect(after.getTime() - earliest.dueAt.getTime()).toBeLessThan(2000);

  // Only the first student's reminder ran. The second is still an hour away.
  expect(await db.job.count({ where: { sequence: 1, status: "DONE" } })).toBe(1);
  expect(await db.job.count({ where: { sequence: 1, status: "PENDING" } })).toBe(1);
});

test("jump with nothing scheduled does nothing", async () => {
  expect(await jumpToNextDueJob()).toBeNull();
});

test("a jump of 3 days produces one reminder per student, not a backlog", async () => {
  await setNow(ist("2026-12-15 10:00"));
  const a = await enterStudent("pay_1");
  const b = await enterStudent("pay_2");
  await tick();

  await fastForward(72 * HOUR);

  for (const student of [a, b]) {
    const reminders = await db.message.findMany({
      where: { studentId: student.id, templateKey: "PARENT_FORM_REMINDER", channel: "WHATSAPP" },
    });
    expect(reminders).toHaveLength(1);
    const pending = await db.job.findMany({ where: { studentId: student.id, status: "PENDING" } });
    expect(pending).toHaveLength(1);
    expect(pending[0].sequence).toBe(2);
    near(pending[0].dueAt, ist("2026-12-18 14:00"));
  }
});
