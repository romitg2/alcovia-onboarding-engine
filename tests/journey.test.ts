import { afterEach, beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { applyEvent } from "@/server/engine/applyEvent";
import { fastForward, jumpToNextDueJob } from "@/server/engine/fastForward";
import { runDueJobs } from "@/server/engine/runDueJobs";
import { tick } from "@/server/engine/tick";
import { enterStudent, HOUR, ist, payment, publicCaller, resetDb, setNow, tokenFor } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await setNow(ist("2026-12-15 10:00"));
});

afterEach(async () => {
  await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS crash_on_next_job ON "Job"`);
  await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS simulated_crash`);
});

// Every message as "stage #sequence recipient channel template status", oldest first.
async function messageList() {
  const messages = await db.message.findMany({
    include: { job: true },
    orderBy: [{ createdAt: "asc" }, { dedupeKey: "asc" }],
  });
  return messages.map(
    (m) => `${m.stage} #${m.job?.sequence} ${m.recipient} ${m.channel} ${m.templateKey} ${m.status}`,
  );
}

// The "duplicate sends" metric from the spec: it must be zero.
// No two messages may share a student, stage, sequence, recipient and channel.
async function expectNoDuplicateSends() {
  // Study log nudges (stage ACTIVE) repeat daily and carry the date in their key instead.
  const messages = await db.message.findMany({
    where: { manual: false, stage: { not: "ACTIVE" } },
    include: { job: true },
  });
  const shapes = messages.map(
    (m) => `${m.studentId}:${m.stage}:${m.job?.sequence}:${m.recipient}:${m.channel}`,
  );
  expect(new Set(shapes).size).toBe(shapes.length);
  // And each key really is built from that shape.
  for (const [i, m] of messages.entries()) expect(m.dedupeKey).toBe(shapes[i]);
}

test("full journey: payment to ACTIVE using only events and the clock", async () => {
  // 10:00 AM: the payment webhook arrives (twice).
  const entry = await applyEvent(payment("pay_journey"));
  await applyEvent(payment("pay_journey"));
  await tick();
  if (entry.duplicate) throw new Error("unexpected duplicate");
  const studentId = entry.studentId;
  const stage = async () => (await db.student.findUniqueOrThrow({ where: { id: studentId } })).stage;

  // 2:00 PM: no form yet, so the first reminder goes out.
  expect(await jumpToNextDueJob()).not.toBeNull();
  expect(await stage()).toBe("AWAITING_PARENT_FORM");

  // The parent submits the form (double click), with the student's number.
  const form = {
    token: await tokenFor(studentId, "PARENT_FORM"),
    studentPhone: "+919900112233",
    grade: "10",
    school: "DPS RK Puram",
  };
  await Promise.allSettled([publicCaller().parentForm.submit(form), publicCaller().parentForm.submit(form)]);
  expect(await stage()).toBe("AWAITING_FIRST_LOGIN");

  // 4 hours later: no login yet, so one app reminder goes out.
  expect(await jumpToNextDueJob()).not.toBeNull();

  // The student logs in (twice) and answers the questions.
  const token = await tokenFor(studentId, "STUDENT_APP");
  const app = publicCaller().studentApp;
  await app.login({ token });
  await app.login({ token });
  expect(await stage()).toBe("ONBOARDING_QUESTIONS");
  await app.answer({ token, questionId: "grade", value: "10" });
  await app.answer({ token, questionId: "exam_prep", value: "yes" });
  await app.answer({ token, questionId: "which_exam", value: "JEE" });
  await app.answer({ token, questionId: "business_interest", value: "no" });
  expect(await stage()).toBe("ACTIVE");

  const expected = [
    "AWAITING_PARENT_FORM #0 CRO EMAIL CRO_NEW_STUDENT SENT",
    "AWAITING_PARENT_FORM #0 PARENT EMAIL PARENT_FORM_LINK SENT",
    "AWAITING_PARENT_FORM #0 PARENT WHATSAPP PARENT_FORM_LINK SENT",
    "AWAITING_PARENT_FORM #1 CRO EMAIL CRO_REMINDER SENT",
    "AWAITING_PARENT_FORM #1 PARENT EMAIL PARENT_FORM_REMINDER SENT",
    "AWAITING_PARENT_FORM #1 PARENT WHATSAPP PARENT_FORM_REMINDER SENT",
    "AWAITING_FIRST_LOGIN #0 PARENT EMAIL APP_LINK_PARENT SENT",
    "AWAITING_FIRST_LOGIN #0 PARENT WHATSAPP APP_LINK_PARENT SENT",
    "AWAITING_FIRST_LOGIN #0 STUDENT WHATSAPP APP_LINK_STUDENT SENT",
    "AWAITING_FIRST_LOGIN #1 CRO EMAIL CRO_REMINDER SENT",
    "AWAITING_FIRST_LOGIN #1 PARENT EMAIL APP_LINK_REMINDER_PARENT SENT",
    "AWAITING_FIRST_LOGIN #1 PARENT WHATSAPP APP_LINK_REMINDER_PARENT SENT",
    "AWAITING_FIRST_LOGIN #1 STUDENT WHATSAPP APP_LINK_REMINDER_STUDENT SENT",
  ];
  expect(await messageList()).toEqual(expected);

  // Onboarding reminders are over for good: two more days add nothing to this list.
  await fastForward(48 * HOUR);
  const onboarding = (await messageList()).filter((line) => !line.startsWith("ACTIVE"));
  expect(onboarding).toEqual(expected);
  expect(await db.job.count({ where: { kind: "REMINDER", status: "PENDING" } })).toBe(0);

  // The audit timeline has each event exactly once.
  const events = await db.event.findMany({ where: { studentId }, orderBy: { createdAt: "asc" } });
  expect(events.map((e) => e.type)).toEqual([
    "PAYMENT_SUCCEEDED",
    "FORM_SUBMITTED",
    "FIRST_LOGIN",
    "ONBOARDING_COMPLETED",
  ]);
  expect(await db.student.count()).toBe(1);
  await expectNoDuplicateSends();
});

test("crash recovery: a failure inside the runDueJobs transaction rolls back, and the rerun sends one set", async () => {
  const student = await enterStudent();

  // Make Postgres itself fail when the scheduler inserts the next job. By then the
  // messages are already inserted in the same transaction, so this is a crash mid-job.
  await db.$executeRawUnsafe(`
    CREATE FUNCTION simulated_crash() RETURNS trigger AS $$
    BEGIN RAISE EXCEPTION 'simulated crash'; END $$ LANGUAGE plpgsql`);
  await db.$executeRawUnsafe(`
    CREATE TRIGGER crash_on_next_job BEFORE INSERT ON "Job"
    FOR EACH ROW EXECUTE FUNCTION simulated_crash()`);

  await expect(runDueJobs()).rejects.toThrow("simulated crash");

  // Everything rolled back: no half-written messages, and the job is still waiting.
  expect(await db.message.count()).toBe(0);
  const job = await db.job.findFirstOrThrow();
  expect(job.status).toBe("PENDING");
  expect(await db.job.count()).toBe(1);
  expect(await db.student.count()).toBe(1);

  // "Restart the worker": the crash is gone, and the same job runs again.
  await db.$executeRawUnsafe(`DROP TRIGGER crash_on_next_job ON "Job"`);
  await tick();
  await tick();

  expect(await messageList()).toEqual([
    "AWAITING_PARENT_FORM #0 CRO EMAIL CRO_NEW_STUDENT SENT",
    "AWAITING_PARENT_FORM #0 PARENT EMAIL PARENT_FORM_LINK SENT",
    "AWAITING_PARENT_FORM #0 PARENT WHATSAPP PARENT_FORM_LINK SENT",
  ]);
  expect(await db.job.count({ where: { studentId: student.id } })).toBe(2);
  await expectNoDuplicateSends();
});

test("crash recovery: a worker killed mid-send loses nothing and sends once", async () => {
  await enterStudent("pay_1");
  await enterStudent("pay_2");
  await runDueJobs();
  // The worker claimed three messages and died before recording any result.
  const claimed = await db.message.findMany({ take: 3 });
  await db.message.updateMany({
    where: { id: { in: claimed.map((m) => m.id) } },
    data: { status: "SENDING", lockedAt: ist("2026-12-15 10:00"), attempts: 1 },
  });

  // A new worker starts 3 minutes later.
  await setNow(ist("2026-12-15 10:03"));
  await tick();

  const messages = await db.message.findMany();
  expect(messages).toHaveLength(6);
  expect(messages.every((m) => m.status === "SENT")).toBe(true);
  expect(await db.student.count()).toBe(2);
  await expectNoDuplicateSends();
});

test("six ignored reminders: the parent gets no more messages and the CRO gets a call task", async () => {
  const student = await enterStudent();
  await tick();
  // Run every scheduled job until nothing is left.
  for (let i = 0; i < 20 && (await jumpToNextDueJob()); i++);

  const toParent = await db.message.findMany({ where: { recipient: "PARENT", channel: "WHATSAPP" } });
  expect(toParent).toHaveLength(7); // the first message + 6 reminders
  expect(toParent.every((m) => m.status === "SENT")).toBe(true);

  const task = await db.croTask.findFirstOrThrow();
  expect(task.kind).toBe("CALL_PARENT");
  expect(task.status).toBe("OPEN");
  expect(await db.croTask.count()).toBe(1);

  // Still the same stage, shown as escalated, and no more messages however long we wait.
  const before = await db.message.count();
  await fastForward(72 * HOUR);
  expect(await db.message.count()).toBe(before);
  const row = await db.student.findUniqueOrThrow({ where: { id: student.id } });
  expect(row.stage).toBe("AWAITING_PARENT_FORM");

  // The parent finally fills the form: the flow continues and the task closes itself.
  await publicCaller().parentForm.submit({
    token: await tokenFor(student.id, "PARENT_FORM"),
    grade: "9",
    school: "KV",
  });
  expect((await db.croTask.findFirstOrThrow()).status).toBe("DONE");
  expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).stage).toBe("AWAITING_FIRST_LOGIN");
  await expectNoDuplicateSends();
});
