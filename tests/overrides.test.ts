import { beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { runDueJobs } from "@/server/engine/runDueJobs";
import { tick } from "@/server/engine/tick";
import { SEED_TREE } from "@/server/seed";
import {
  adminCaller,
  enterStudent,
  HOUR,
  ist,
  publicCaller,
  resetDb,
  setNow,
  studentInOnboarding,
  tokenFor,
} from "./helpers";

const start = ist("2026-12-15 10:00");

beforeEach(async () => {
  await resetDb();
  await setNow(start);
});

const admin = () => adminCaller().admin;

// The seeded settings, as the config form would send them.
const DEFAULTS = {
  reminderIntervalMinutes: 240,
  maxReminders: 6,
  windowStart: "08:00",
  windowEnd: "20:00",
  sendMaxAttempts: 3,
  stuckAfterHours: 24,
  linkExpiryDays: 7,
  studyLogCheckTime: "17:00",
  parentNudgeDelayMinutes: 120,
};

test("pause stops sends, resume sends the due message once", async () => {
  const student = await enterStudent();
  await tick();
  expect(await db.message.count()).toBe(3);

  await admin().setPaused({ studentId: student.id, paused: true });
  // The reminder comes due while paused: nothing is scheduled or sent.
  await setNow(new Date(start.getTime() + 5 * HOUR));
  await tick();
  await tick();
  expect(await db.message.count()).toBe(3);
  expect(await db.job.count({ where: { status: "PENDING", sequence: 1 } })).toBe(1);

  // Resume: the waiting reminder goes out, exactly once.
  await admin().setPaused({ studentId: student.id, paused: false });
  await tick();
  const reminders = await db.message.findMany({ where: { templateKey: "PARENT_FORM_REMINDER" } });
  expect(reminders).toHaveLength(2); // WhatsApp + email
  expect(reminders.every((m) => m.status === "SENT")).toBe(true);
  expect(await db.message.count()).toBe(6);

  const events = await db.event.findMany({ where: { type: { startsWith: "ADMIN_" } }, orderBy: { createdAt: "asc" } });
  expect(events.map((e) => e.type)).toEqual(["ADMIN_PAUSED", "ADMIN_RESUMED"]);
});

test("a message already queued when the student is paused waits too", async () => {
  const student = await enterStudent();
  await runDueJobs(); // queued, not sent
  await db.student.update({ where: { id: student.id }, data: { paused: true } });
  await tick();
  expect(await db.message.count({ where: { status: "QUEUED" } })).toBe(3);
  await admin().setPaused({ studentId: student.id, paused: false });
  expect(await db.message.count({ where: { status: "SENT" } })).toBe(3);
});

test("resend with the same requestId twice queues one set and leaves the job schedule unchanged", async () => {
  const student = await enterStudent();
  await tick();
  const jobsBefore = await db.job.findMany({ orderBy: { sequence: "asc" } });

  const input = { studentId: student.id, requestId: "req_resend_1" };
  const [first, second] = await Promise.all([admin().resend(input), admin().resend(input)]);
  expect([first.duplicate, second.duplicate].sort()).toEqual([false, true]);

  const manual = await db.message.findMany({ where: { manual: true }, orderBy: { channel: "asc" } });
  expect(manual.map((m) => [m.recipient, m.channel, m.templateKey, m.status])).toEqual([
    ["PARENT", "WHATSAPP", "PARENT_FORM_LINK", "SENT"],
    ["PARENT", "EMAIL", "PARENT_FORM_LINK", "SENT"],
  ]);
  const event = await db.event.findFirstOrThrow({ where: { type: "ADMIN_RESEND" } });
  expect(manual.map((m) => m.dedupeKey).sort()).toEqual([
    `manual:${event.id}:PARENT:EMAIL`,
    `manual:${event.id}:PARENT:WHATSAPP`,
  ]);
  expect(await db.job.findMany({ orderBy: { sequence: "asc" } })).toEqual(jobsBefore);

  // A new requestId is a new resend.
  await admin().resend({ studentId: student.id, requestId: "req_resend_2" });
  expect(await db.message.count({ where: { manual: true } })).toBe(4);
});

test("a resend goes out even when the student is paused, and extends an expired link", async () => {
  const student = await enterStudent();
  await tick();
  const token = await tokenFor(student.id, "PARENT_FORM");
  await admin().setPaused({ studentId: student.id, paused: true });
  await setNow(new Date(start.getTime() + 8 * 24 * HOUR));
  expect((await publicCaller().parentForm.get({ token })).status).toBe("EXPIRED");

  await admin().resend({ studentId: student.id, requestId: "req_1" });
  expect(await db.message.count({ where: { manual: true, status: "SENT" } })).toBe(2);
  // Same URL as before, valid again.
  expect((await publicCaller().parentForm.get({ token })).status).toBe("OPEN");
});

test("a changed interval applies to the next job scheduled", async () => {
  await admin().updateSettings({ ...DEFAULTS, reminderIntervalMinutes: 120 });
  await enterStudent();
  await tick();
  const [first, next] = await db.job.findMany({ orderBy: { sequence: "asc" } });
  expect(next.dueAt.getTime() - first.ranAt!.getTime()).toBe(2 * HOUR);

  await expect(
    admin().updateSettings({ ...DEFAULTS, windowStart: "20:00", windowEnd: "08:00" }),
  ).rejects.toThrow();
});

test("an edited template is used by the next message", async () => {
  await admin().updateTemplate({ key: "PARENT_FORM_LINK", subject: null, body: "Namaste {{parentName}}: {{link}}" });
  await enterStudent();
  await tick();
  const message = await db.message.findFirstOrThrow({ where: { templateKey: "PARENT_FORM_LINK", channel: "EMAIL" } });
  expect(message.body).toMatch(/^Namaste Anita Shah: http/);
});

test("an invalid tree cannot be published", async () => {
  const bad = {
    questions: [
      { id: "a", text: "A?", options: ["yes"], showIf: { all: [{ q: "b", op: "eq", value: "yes" }] } },
      { id: "b", text: "B?", options: ["yes"] },
    ],
    content: [],
  };
  expect((await admin().validateTree({ definition: bad })).errors).toHaveLength(1);
  await expect(admin().publishTree({ definition: bad })).rejects.toThrow("Cannot publish");
  expect(await db.questionTree.count()).toBe(1);
  expect((await db.questionTree.findFirstOrThrow()).status).toBe("PUBLISHED");
});

test("a student mid-onboarding keeps the old tree after a publish, a new student gets the new one", async () => {
  const { student, token } = await studentInOnboarding("pay_1");
  await publicCaller().studentApp.answer({ token, questionId: "grade", value: "10" });

  // Publish a tree with a different first question.
  const edited = {
    questions: [{ id: "city", text: "Which city do you live in?", options: ["Delhi", "Mumbai"] }, ...SEED_TREE.questions],
    content: SEED_TREE.content,
  };
  expect(await admin().publishTree({ definition: edited })).toEqual({ version: 2 });
  const trees = await db.questionTree.findMany({ orderBy: { version: "asc" } });
  expect(trees.map((t) => t.status)).toEqual(["ARCHIVED", "PUBLISHED"]);

  // The first student carries on with the old tree.
  expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).treeId).toBe(trees[0].id);
  expect((await publicCaller().studentApp.get({ token })).question?.id).toBe("exam_prep");

  // A new student sees the new tree, with no deploy.
  const later = await studentInOnboarding("pay_2", { studentName: "Kabir Rao" });
  expect((await publicCaller().studentApp.get({ token: later.token })).question?.id).toBe("city");
});

test("reassign moves the student and the open task to the other CRO", async () => {
  const student = await enterStudent();
  await db.job.updateMany({ data: { sequence: 7 } });
  await tick();
  await admin().reassign({ studentId: student.id, croId: "cro_rahul" });
  expect((await db.student.findFirstOrThrow()).croId).toBe("cro_rahul");
  expect((await db.croTask.findFirstOrThrow()).croId).toBe("cro_rahul");
});

test("needs attention returns failed sends, invalid contacts, open tasks and stuck students", async () => {
  const invalid = await enterStudent("pay_1", { studentName: "Invalid Phone", parentPhone: "+919800000000" });
  const bounced = await enterStudent("pay_2", { studentName: "Bounced Mail", parentEmail: "bounce@example.com" });
  const escalated = await enterStudent("pay_3", { studentName: "Needs Call" });
  await db.job.updateMany({ where: { studentId: escalated.id }, data: { sequence: 7 } });
  await tick();

  let attention = await admin().attention();
  expect(attention.failedSends.map((m) => [m.student.name, m.channel, m.lastError]).sort()).toEqual([
    ["Bounced Mail", "EMAIL", "bounced"],
    ["Invalid Phone", "WHATSAPP", "invalid number"],
  ]);
  expect(attention.invalidContacts.map((s) => s.id).sort()).toEqual([invalid.id, bounced.id].sort());
  expect(attention.openTasks.map((t) => [t.student.name, t.kind])).toEqual([["Needs Call", "CALL_PARENT"]]);
  expect(attention.stuck).toEqual([]);

  // A day later, everyone still waiting counts as stuck.
  await setNow(new Date(start.getTime() + 25 * HOUR));
  attention = await admin().attention();
  expect(attention.stuck).toHaveLength(3);

  // The pipeline shows the same facts as badges.
  const rows = await admin().students({});
  const row = (id: string) => rows.find((r) => r.id === id)!;
  expect(row(escalated.id).escalated).toBe(true);
  expect(row(invalid.id).failedSends).toBe(1);
  expect(row(invalid.id).escalated).toBe(false);
});

test("fixing an invalid number clears the flag, and the resend and next reminder use the new number", async () => {
  const student = await enterStudent("pay_1", { parentPhone: "+919800000000", parentEmail: "bounce@example.com" });
  await tick();
  expect((await admin().attention()).invalidContacts).toHaveLength(1);

  // Only the phone is corrected: the email flag stays.
  await admin().updateContact({
    studentId: student.id,
    parentPhone: "+919812345678",
    parentEmail: "bounce@example.com",
    studentPhone: "",
  });
  let saved = await db.student.findUniqueOrThrow({ where: { id: student.id } });
  expect([saved.parentPhone, saved.phoneInvalid, saved.emailInvalid]).toEqual(["+919812345678", false, true]);

  await admin().updateContact({
    studentId: student.id,
    parentPhone: "+919812345678",
    parentEmail: "anita@example.com",
    studentPhone: "",
  });
  saved = await db.student.findUniqueOrThrow({ where: { id: student.id } });
  expect(saved.emailInvalid).toBe(false);
  expect((await admin().attention()).invalidContacts).toHaveLength(0);
  expect(await db.event.count({ where: { type: "ADMIN_CONTACT_UPDATED" } })).toBe(2);

  // A resend reaches the corrected contacts.
  await admin().resend({ studentId: student.id, requestId: "req_fixed" });
  const manual = await db.message.findMany({ where: { manual: true }, orderBy: { channel: "asc" } });
  expect(manual.map((m) => [m.channel, m.toAddress, m.status])).toEqual([
    ["WHATSAPP", "+919812345678", "SENT"],
    ["EMAIL", "anita@example.com", "SENT"],
  ]);

  // So does the next scheduled reminder.
  await setNow(new Date(start.getTime() + 4 * HOUR + 60 * 1000));
  await tick();
  const reminders = await db.message.findMany({ where: { templateKey: "PARENT_FORM_REMINDER" } });
  expect(reminders.map((m) => [m.channel, m.toAddress, m.status]).sort()).toEqual([
    ["EMAIL", "anita@example.com", "SENT"],
    ["WHATSAPP", "+919812345678", "SENT"],
  ]);
});

test("a contact update rejects a bad email and changes nothing", async () => {
  const student = await enterStudent();
  await expect(
    admin().updateContact({ studentId: student.id, parentPhone: "+919812345678", parentEmail: "nope", studentPhone: "" }),
  ).rejects.toThrow();
  expect(await db.event.count({ where: { type: "ADMIN_CONTACT_UPDATED" } })).toBe(0);
});

test("a failed send leaves Needs attention once the fallback got through", async () => {
  const student = await enterStudent("pay_1", { parentPhone: "+919811111111" });
  await tick();
  await setNow(new Date(start.getTime() + 2 * 60 * 1000));
  await tick();
  // Two attempts failed, one retry still to come: not FAILED yet, nothing to show.
  expect((await admin().attention()).failedSends).toHaveLength(0);

  await setNow(new Date(start.getTime() + 8 * 60 * 1000));
  await tick();
  // WhatsApp is FAILED, but the SMS fallback was sent.
  expect(await db.message.count({ where: { status: "FAILED" } })).toBe(1);
  expect(await db.message.count({ where: { channel: "SMS", status: "SENT" } })).toBe(1);
  expect((await admin().attention()).failedSends).toHaveLength(0);
  expect((await admin().students({})).find((r) => r.id === student.id)!.failedSends).toBe(0);
});

test("a failed send leaves Needs attention after a fix and resend, or when the stage moves on", async () => {
  const fixed = await enterStudent("pay_1", { studentName: "Fixed Later", parentPhone: "+919800000000" });
  const moved = await enterStudent("pay_2", { studentName: "Moved On", parentEmail: "bounce@example.com" });
  await tick();
  expect((await admin().attention()).failedSends.map((m) => m.student.name).sort()).toEqual(["Fixed Later", "Moved On"]);

  // The admin corrects the number and resends: a later WhatsApp reached the parent.
  await admin().updateContact({
    studentId: fixed.id,
    parentPhone: "+919812345678",
    parentEmail: "anita@example.com",
    studentPhone: "",
  });
  await admin().resend({ studentId: fixed.id, requestId: "req_1" });
  expect((await admin().attention()).failedSends.map((m) => m.student.name)).toEqual(["Moved On"]);

  // The other parent fills the form anyway: the old stage's failure no longer matters.
  await publicCaller().parentForm.submit({
    token: await tokenFor(moved.id, "PARENT_FORM"),
    grade: "9",
    school: "KV",
  });
  expect((await admin().attention()).failedSends).toHaveLength(0);
});

test("closing a task by hand clears it from Needs attention and the escalated badge", async () => {
  const student = await enterStudent();
  await db.job.updateMany({ data: { sequence: 7 } });
  await tick();
  const [task] = (await admin().attention()).openTasks;
  expect((await admin().students({}))[0].escalated).toBe(true);

  await admin().closeTask({ taskId: task.id });
  await admin().closeTask({ taskId: task.id }); // a second click changes nothing

  expect((await admin().attention()).openTasks).toHaveLength(0);
  expect((await admin().students({}))[0].escalated).toBe(false);
  const closed = await db.croTask.findUniqueOrThrow({ where: { id: task.id } });
  expect(closed.status).toBe("DONE");
  expect(closed.closedAt).not.toBeNull();
  expect(await db.event.count({ where: { type: "ADMIN_TASK_CLOSED" } })).toBe(1);
  // The stage is untouched: closing a task is not a transition.
  expect((await db.student.findUniqueOrThrow({ where: { id: student.id } })).stage).toBe("AWAITING_PARENT_FORM");
});

test("link expiry, study log check time and parent delay are configurable with no restart", async () => {
  expect(await admin().settings()).toEqual(DEFAULTS);
  await admin().updateSettings({
    ...DEFAULTS,
    linkExpiryDays: 2,
    studyLogCheckTime: "16:00",
    parentNudgeDelayMinutes: 30,
  });

  // The next link created expires in 2 days.
  const student = await enterStudent();
  const link = await db.link.findFirstOrThrow({ where: { studentId: student.id } });
  expect(link.expiresAt.getTime() - link.createdAt.getTime()).toBe(2 * 24 * HOUR);

  // The next study log check is at 4:00 PM, and the parent is told 30 minutes later.
  const { token } = await studentInOnboarding("pay_2", { studentName: "Kabir Rao" });
  const app = publicCaller().studentApp;
  await app.answer({ token, questionId: "grade", value: "10" });
  await app.answer({ token, questionId: "exam_prep", value: "no" });
  await app.answer({ token, questionId: "business_interest", value: "no" });
  const check = await db.job.findFirstOrThrow({ where: { kind: "STUDY_LOG_CHECK" } });
  expect(check.dueAt).toEqual(ist("2026-12-15 16:00"));

  await setNow(ist("2026-12-15 16:00"));
  await tick();
  const parentStep = await db.job.findFirstOrThrow({ where: { kind: "STUDY_LOG_CHECK", sequence: 1 } });
  expect(parentStep.dueAt.getTime() - ist("2026-12-15 16:00").getTime()).toBeLessThan(31 * 60 * 1000);
  expect(parentStep.dueAt.getTime() - ist("2026-12-15 16:00").getTime()).toBeGreaterThanOrEqual(30 * 60 * 1000);

  await expect(admin().updateSettings({ ...DEFAULTS, studyLogCheckTime: "5pm" })).rejects.toThrow();
});

test("a template with a misspelt or unsupported variable cannot be saved", async () => {
  await expect(
    admin().updateTemplate({ key: "PARENT_FORM_LINK", subject: null, body: "Hi {{parentNmae}}: {{link}}" }),
  ).rejects.toThrow("Unknown variable: {{parentNmae}}");
  // {{context}} only exists for the escalation email.
  await expect(
    admin().updateTemplate({ key: "PARENT_FORM_LINK", subject: "{{context}}", body: "Hi" }),
  ).rejects.toThrow("Unknown variable: {{context}}");
  expect((await db.template.findUniqueOrThrow({ where: { key: "PARENT_FORM_LINK" } })).body).toContain("welcome to Alcovia");
});

test("every seeded template is described and uses only its own variables", async () => {
  const { TEMPLATE_INFO, unknownVariables } = await import("@/server/engine/templateInfo");
  for (const template of await db.template.findMany()) {
    expect(TEMPLATE_INFO[template.key], template.key).toBeDefined();
    expect(unknownVariables(template.key, `${template.subject ?? ""} ${template.body}`), template.key).toEqual([]);
  }
});

test("the outbox shows the next reminder as SCHEDULED rows, built from the same plan the scheduler uses", async () => {
  const student = await enterStudent();
  await tick();
  const outbox = await admin().outbox();

  const scheduled = outbox.filter((m) => m.status === "SCHEDULED");
  expect(scheduled.map((m) => [m.recipient, m.channel, m.templateKey]).sort()).toEqual([
    ["CRO", "EMAIL", "CRO_REMINDER"],
    ["PARENT", "EMAIL", "PARENT_FORM_REMINDER"],
    ["PARENT", "WHATSAPP", "PARENT_FORM_REMINDER"],
  ]);
  const job = await db.job.findFirstOrThrow({ where: { status: "PENDING" } });
  expect(scheduled.every((m) => m.nextAttemptAt.getTime() === job.dueAt.getTime())).toBe(true);
  // The preview carries the exact key the real message will get, and writes nothing.
  expect(scheduled.map((m) => m.dedupeKey)).toContain(`${student.id}:AWAITING_PARENT_FORM:1:PARENT:WHATSAPP`);
  expect(outbox.filter((m) => m.status === "SENT")).toHaveLength(3);
  expect(await db.message.count()).toBe(3);

  // When the reminder comes due, the scheduled rows become real ones and the next round is previewed.
  await setNow(new Date(start.getTime() + 4 * HOUR + 60 * 1000));
  await tick();
  const later = await admin().outbox();
  expect(later.filter((m) => m.status === "SENT")).toHaveLength(6);
  expect(later.filter((m) => m.status === "SCHEDULED").map((m) => m.dedupeKey)).toContain(
    `${student.id}:AWAITING_PARENT_FORM:2:PARENT:WHATSAPP`,
  );

  // The last scheduled thing in a stage is the escalation email to the CRO.
  await db.job.updateMany({ where: { status: "PENDING" }, data: { sequence: 7 } });
  const last = (await admin().outbox()).filter((m) => m.status === "SCHEDULED");
  expect(last.map((m) => [m.recipient, m.templateKey])).toEqual([["CRO", "CRO_ESCALATION"]]);
});
