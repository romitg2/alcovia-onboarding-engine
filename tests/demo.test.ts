import { beforeEach, expect, test } from "vitest";
import { now } from "@/server/clock";
import { db } from "@/server/db";
import { fastForward, fastForwardToTime, jumpToNextDueJob } from "@/server/engine/fastForward";
import { runDueJobs } from "@/server/engine/runDueJobs";
import { tick } from "@/server/engine/tick";
import { adminCaller, enterStudent, HOUR, ist, resetDb, setNow } from "./helpers";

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

test("one +1 hour runs every send retry on the way: WhatsApp fails three times, then SMS is sent", async () => {
  await setNow(ist("2026-12-15 10:00"));
  await enterStudent("pay_1", { parentPhone: "+919811111111" });
  await tick();
  const whatsapp = () => db.message.findFirstOrThrow({ where: { channel: "WHATSAPP" } });
  expect((await whatsapp()).attempts).toBe(1);

  await fastForward(HOUR);

  const failed = await whatsapp();
  expect([failed.status, failed.attempts]).toEqual(["FAILED", 3]);
  const sms = await db.message.findFirstOrThrow({ where: { channel: "SMS" } });
  expect(sms.status).toBe("SENT");
  // The retries happened at their own times: the fallback went out about 6 minutes in, not at 11:00.
  near(sms.sentAt!, new Date(ist("2026-12-15 10:06").getTime()));
  near(await now(), ist("2026-12-15 11:00"));
});

test("a 3-day jump with a retry on the way still produces one reminder per student", async () => {
  await setNow(ist("2026-12-15 10:00"));
  const student = await enterStudent("pay_1", { parentPhone: "+919811111111" });
  await tick();

  await fastForward(72 * HOUR);

  expect(await db.job.count({ where: { studentId: student.id, sequence: 1, status: "DONE" } })).toBe(1);
  const pending = await db.job.findMany({ where: { studentId: student.id, status: "PENDING" } });
  expect(pending.map((j) => j.sequence)).toEqual([2]);
  expect(await db.message.count({ where: { templateKey: "PARENT_FORM_REMINDER", channel: "EMAIL" } })).toBe(1);
});

test("a message held by quiet hours inside the jump goes out at 8:00 AM, not at the end of the jump", async () => {
  await setNow(ist("2026-12-15 19:59"));
  await enterStudent();
  await runDueJobs(); // queued at 7:59 PM, not sent yet
  await setNow(ist("2026-12-15 20:01"));
  await tick(); // now held until 8:00 AM

  await fastForward(16 * HOUR); // to 12:01 PM the next day
  const messages = await db.message.findMany({ where: { templateKey: "PARENT_FORM_LINK" } });
  for (const m of messages) {
    expect(m.status).toBe("SENT");
    near(m.sentAt!, ist("2026-12-16 08:00"));
  }
});

test("the clock can be set to an exact time of day, to the second, and only moves forward", async () => {
  await setNow(ist("2026-12-15 10:00"));
  await fastForwardToTime(21, 59, 50); // 9:59:50 PM today
  near(await now(), new Date("2026-12-15T21:59:50+05:30"));

  // 9:30:15 AM has already passed today, so this means tomorrow.
  await fastForwardToTime(9, 30, 15);
  near(await now(), new Date("2026-12-16T09:30:15+05:30"));
});

test("setting the clock to 8:00:00 AM sends what quiet hours held, and one second earlier does not", async () => {
  await setNow(ist("2026-12-15 18:00"));
  await enterStudent();
  await tick();
  await fastForwardToTime(22, 0, 0);
  expect(await db.message.count()).toBe(3);

  await fastForwardToTime(7, 59, 59);
  expect(await db.message.count()).toBe(3);
  await fastForwardToTime(8, 0, 0);
  expect(await db.message.count({ where: { templateKey: "PARENT_FORM_REMINDER", status: "SENT" } })).toBe(2);
});

test("the admin setClock procedure understands 12 AM and 12 PM", async () => {
  await setNow(ist("2026-12-15 10:00"));
  await adminCaller().admin.setClock({ hour: 12, minute: 0, second: 5, period: "PM" });
  near(await now(), new Date("2026-12-15T12:00:05+05:30"));
  await adminCaller().admin.setClock({ hour: 12, minute: 0, second: 5, period: "AM" });
  near(await now(), new Date("2026-12-16T00:00:05+05:30"));
});
