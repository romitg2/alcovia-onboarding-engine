import { beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { runDueJobs } from "@/server/engine/runDueJobs";
import { enterStudent, HOUR, ist, resetDb, setNow } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await setNow(ist("2026-12-15 10:00"));
});

const messageKeys = async () =>
  (await db.message.findMany({ orderBy: { dedupeKey: "asc" } })).map((m) => m.dedupeKey);

test("a due job creates the expected messages and one next job at +4 hours", async () => {
  const student = await enterStudent();
  expect(await runDueJobs()).toBe(1);

  const prefix = `${student.id}:AWAITING_PARENT_FORM:0`;
  expect(await messageKeys()).toEqual([`${prefix}:CRO:EMAIL`, `${prefix}:PARENT:EMAIL`, `${prefix}:PARENT:WHATSAPP`]);

  const whatsapp = await db.message.findUniqueOrThrow({ where: { dedupeKey: `${prefix}:PARENT:WHATSAPP` } });
  expect(whatsapp.status).toBe("QUEUED");
  expect(whatsapp.toAddress).toBe("+919812345678");
  expect(whatsapp.templateKey).toBe("PARENT_FORM_LINK");
  expect(whatsapp.body).toContain("Hi Anita Shah");
  expect(whatsapp.body).toMatch(/http:\/\/localhost:3000\/f\/[\w-]+\.[\w-]+/);

  const cro = await db.message.findUniqueOrThrow({ where: { dedupeKey: `${prefix}:CRO:EMAIL` } });
  expect(cro.toAddress).toBe("asha@alcovia.test");
  expect(cro.templateKey).toBe("CRO_NEW_STUDENT");

  const jobs = await db.job.findMany({ orderBy: { sequence: "asc" } });
  expect(jobs.map((j) => [j.sequence, j.status])).toEqual([
    [0, "DONE"],
    [1, "PENDING"],
  ]);
  expect(jobs[1].dedupeKey).toBe(`${student.id}:AWAITING_PARENT_FORM:1`);
  expect(jobs[1].dueAt.getTime()).toBe(jobs[0].ranAt!.getTime() + 4 * HOUR);
});

test("a reminder job uses the reminder templates and tells the CRO", async () => {
  const student = await enterStudent();
  await runDueJobs();
  await setNow(ist("2026-12-15 14:01"));
  expect(await runDueJobs()).toBe(1);

  const reminders = await db.message.findMany({
    where: { dedupeKey: { startsWith: `${student.id}:AWAITING_PARENT_FORM:1:` } },
    orderBy: { dedupeKey: "asc" },
  });
  expect(reminders.map((m) => [m.recipient, m.channel, m.templateKey])).toEqual([
    ["CRO", "EMAIL", "CRO_REMINDER"],
    ["PARENT", "EMAIL", "PARENT_FORM_REMINDER"],
    ["PARENT", "WHATSAPP", "PARENT_FORM_REMINDER"],
  ]);
});

test("running it twice adds nothing", async () => {
  await enterStudent();
  await runDueJobs();
  expect(await runDueJobs()).toBe(0);
  expect(await db.message.count()).toBe(3);
  expect(await db.job.count()).toBe(2);
});

test("two concurrent runs create one set of messages", async () => {
  await enterStudent("pay_1");
  await enterStudent("pay_2");
  const handled = await Promise.all([runDueJobs(), runDueJobs(), runDueJobs()]);
  expect(handled.reduce((a, b) => a + b, 0)).toBe(2);
  expect(await db.message.count()).toBe(6);
  expect(await db.job.count({ where: { status: "PENDING" } })).toBe(2);
  expect(await db.job.count({ where: { status: "DONE" } })).toBe(2);
});

test("a job run outside the window is moved, with no messages", async () => {
  await enterStudent();
  await setNow(ist("2026-12-15 22:00"));
  await runDueJobs();
  expect(await db.message.count()).toBe(0);
  const job = await db.job.findFirstOrThrow();
  expect(job.status).toBe("PENDING");
  expect(job.dueAt).toEqual(ist("2026-12-16 08:00"));
});

test("sequence 7 creates one CroTask, one CRO message and no next job", async () => {
  const student = await enterStudent();
  // Skip ahead: pretend the first message and all 6 reminders already ran.
  await db.job.updateMany({ data: { sequence: 7 } });
  await runDueJobs();
  await runDueJobs();

  const tasks = await db.croTask.findMany();
  expect(tasks).toHaveLength(1);
  expect(tasks[0].kind).toBe("CALL_PARENT");
  expect(tasks[0].status).toBe("OPEN");
  expect(tasks[0].croId).toBe(student.croId);
  expect(tasks[0].dedupeKey).toBe(`${student.id}:AWAITING_PARENT_FORM:CALL_PARENT`);
  expect(tasks[0].context).toContain("Anita Shah");

  const messages = await db.message.findMany();
  expect(messages.map((m) => [m.recipient, m.channel, m.templateKey])).toEqual([["CRO", "EMAIL", "CRO_ESCALATION"]]);

  expect(await db.job.count()).toBe(1);
  expect((await db.job.findFirstOrThrow()).status).toBe("DONE");
  // The stage does not change on escalation.
  expect((await db.student.findFirstOrThrow()).stage).toBe("AWAITING_PARENT_FORM");
});

test("a paused student's job is left pending", async () => {
  const student = await enterStudent();
  await db.student.update({ where: { id: student.id }, data: { paused: true } });
  expect(await runDueJobs()).toBe(0);
  expect((await db.job.findFirstOrThrow()).status).toBe("PENDING");
  expect(await db.message.count()).toBe(0);
});

test("a job for an old stage is cancelled", async () => {
  const student = await enterStudent();
  // Test setup only: move the stage by hand to make the job stale.
  await db.student.update({ where: { id: student.id }, data: { stage: "AWAITING_FIRST_LOGIN" } });
  await runDueJobs();
  expect((await db.job.findFirstOrThrow()).status).toBe("CANCELLED");
  expect(await db.message.count()).toBe(0);
  expect(await db.job.count()).toBe(1);
});
