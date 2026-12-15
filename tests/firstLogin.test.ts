import { beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { jumpToNextDueJob } from "@/server/engine/fastForward";
import { tick } from "@/server/engine/tick";
import { enterStudent, ist, publicCaller, resetDb, setNow, tokenFor } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await setNow(ist("2026-12-15 10:00"));
});

// A student whose parent has submitted the form. Returns the app token.
async function studentAwaitingLogin() {
  const student = await enterStudent();
  await tick();
  await publicCaller().parentForm.submit({
    token: await tokenFor(student.id, "PARENT_FORM"),
    studentPhone: "+919900112233",
    grade: "10",
    school: "DPS",
  });
  return { student, token: await tokenFor(student.id, "STUDENT_APP") };
}

const stageOf = async (id: string) => (await db.student.findUniqueOrThrow({ where: { id } })).stage;

test("the app link opens the mock app with only the first name", async () => {
  const { token } = await studentAwaitingLogin();
  expect(await publicCaller().studentApp.get({ token })).toMatchObject({
    status: "OPEN",
    firstName: "Meera",
    stage: "AWAITING_FIRST_LOGIN",
  });
  expect((await publicCaller().studentApp.get({ token: "forged.token" })).status).toBe("INVALID");
  await expect(publicCaller().studentApp.login({ token: "forged.token" })).rejects.toThrow("INVALID");
});

test("the first login moves the stage once and pins the published tree", async () => {
  const { student, token } = await studentAwaitingLogin();
  await publicCaller().studentApp.login({ token });

  const saved = await db.student.findUniqueOrThrow({ where: { id: student.id } });
  expect(saved.stage).toBe("ONBOARDING_QUESTIONS");
  const tree = await db.questionTree.findFirstOrThrow({ where: { status: "PUBLISHED" } });
  expect(saved.treeId).toBe(tree.id);
  expect((await db.event.findFirstOrThrow({ where: { type: "FIRST_LOGIN" } })).idempotencyKey).toBe(
    `${student.id}:FIRST_LOGIN`,
  );
});

test("a second login changes nothing", async () => {
  const { student, token } = await studentAwaitingLogin();
  await publicCaller().studentApp.login({ token });
  const before = await db.student.findUniqueOrThrow({ where: { id: student.id } });

  await Promise.all([publicCaller().studentApp.login({ token }), publicCaller().studentApp.login({ token })]);

  expect(await db.student.findUniqueOrThrow({ where: { id: student.id } })).toEqual(before);
  expect(await db.event.count({ where: { type: "FIRST_LOGIN" } })).toBe(1);
});

test("no reminders after login", async () => {
  const { student, token } = await studentAwaitingLogin();
  await publicCaller().studentApp.login({ token });

  expect(await db.job.count({ where: { studentId: student.id, status: "PENDING" } })).toBe(0);
  await setNow(ist("2026-12-17 10:00"));
  await tick();
  expect(await db.message.count({ where: { templateKey: { startsWith: "APP_LINK_REMINDER" } } })).toBe(0);
});

test("reaching the maximum without a login creates one CALL_ABOUT_APP task", async () => {
  const { student, token } = await studentAwaitingLogin();
  // Run every scheduled job until nothing is left.
  for (let i = 0; i < 20 && (await jumpToNextDueJob()); i++);

  // 1 first message + 6 reminders, each to the parent (WhatsApp + email) and the student.
  const parentWhatsapp = await db.message.findMany({
    where: { stage: "AWAITING_FIRST_LOGIN", recipient: "PARENT", channel: "WHATSAPP" },
  });
  expect(parentWhatsapp).toHaveLength(7);
  expect(await db.message.count({ where: { templateKey: "APP_LINK_REMINDER_STUDENT" } })).toBe(6);
  expect(await db.message.count({ where: { stage: "AWAITING_FIRST_LOGIN", templateKey: "CRO_REMINDER" } })).toBe(6);

  const tasks = await db.croTask.findMany();
  expect(tasks).toHaveLength(1);
  expect(tasks[0].kind).toBe("CALL_ABOUT_APP");
  expect(tasks[0].status).toBe("OPEN");
  expect(await db.message.count({ where: { templateKey: "CRO_ESCALATION" } })).toBe(1);

  // Escalated, but the stage still matches reality, and nothing else is scheduled.
  expect(await stageOf(student.id)).toBe("AWAITING_FIRST_LOGIN");
  expect(await db.job.count({ where: { status: "PENDING" } })).toBe(0);

  // If the student logs in later, the flow continues and the task closes itself.
  await publicCaller().studentApp.login({ token });
  expect(await stageOf(student.id)).toBe("ONBOARDING_QUESTIONS");
  const closed = await db.croTask.findFirstOrThrow();
  expect(closed.status).toBe("DONE");
  expect(closed.closedAt).not.toBeNull();
});
