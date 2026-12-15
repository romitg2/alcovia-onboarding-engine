import { beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { fastForward } from "@/server/engine/fastForward";
import { tick } from "@/server/engine/tick";
import { enterStudent, HOUR, ist, publicCaller, resetDb, setNow, tokenFor } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await setNow(ist("2026-12-15 10:00"));
});

const app = () => publicCaller().studentApp;

// Drive one student to ACTIVE at 10:00 AM on 15 Dec. Returns the app token.
async function activeStudent(studentPhone: string | null = "+919900112233") {
  const student = await enterStudent();
  await tick();
  await publicCaller().parentForm.submit({
    token: await tokenFor(student.id, "PARENT_FORM"),
    studentPhone: studentPhone ?? undefined,
    grade: "10",
    school: "DPS",
  });
  const token = await tokenFor(student.id, "STUDENT_APP");
  await app().login({ token });
  await app().answer({ token, questionId: "grade", value: "10" });
  await app().answer({ token, questionId: "exam_prep", value: "no" });
  await app().answer({ token, questionId: "business_interest", value: "no" });
  return { student, token };
}

const nudges = () =>
  db.message.findMany({ where: { templateKey: { startsWith: "STUDY_LOG_NUDGE" } }, orderBy: { createdAt: "asc" } });
const checks = () => db.job.findMany({ where: { kind: "STUDY_LOG_CHECK" }, orderBy: { dueAt: "asc" } });

test("becoming ACTIVE schedules the first check at 5:00 PM IST", async () => {
  const { student } = await activeStudent();
  const jobs = await checks();
  expect(jobs).toHaveLength(1);
  expect(jobs[0].dueAt).toEqual(ist("2026-12-15 17:00"));
  expect(jobs[0].dedupeKey).toBe(`${student.id}:studylog:2026-12-15:0`);
  expect(jobs[0].stage).toBe("ACTIVE");
});

test("no log: the student is nudged, then the parent after the delay", async () => {
  const { student } = await activeStudent();

  await setNow(ist("2026-12-15 17:00"));
  await tick();
  let sent = await nudges();
  expect(sent.map((m) => [m.recipient, m.channel, m.templateKey, m.status])).toEqual([
    ["STUDENT", "WHATSAPP", "STUDY_LOG_NUDGE_STUDENT", "SENT"],
  ]);
  expect(sent[0].dedupeKey).toBe(`${student.id}:studylog:2026-12-15:0:STUDENT:WHATSAPP`);

  // Not yet: the parent is told only after parentNudgeDelayMinutes (120).
  await setNow(ist("2026-12-15 18:30"));
  await tick();
  expect(await nudges()).toHaveLength(1);

  await setNow(ist("2026-12-15 19:01"));
  await tick();
  sent = await nudges();
  expect(sent.slice(1).map((m) => [m.recipient, m.channel, m.templateKey, m.status]).sort()).toEqual([
    ["PARENT", "EMAIL", "STUDY_LOG_NUDGE_PARENT", "SENT"],
    ["PARENT", "WHATSAPP", "STUDY_LOG_NUDGE_PARENT", "SENT"],
  ]);

  // Running again changes nothing.
  await tick();
  expect(await nudges()).toHaveLength(3);
});

test("a log submitted in between means no parent nudge", async () => {
  const { student, token } = await activeStudent();
  await setNow(ist("2026-12-15 17:00"));
  await tick();
  expect(await nudges()).toHaveLength(1);

  // The student logs at 6:00 PM (and presses the button twice).
  await setNow(ist("2026-12-15 18:00"));
  expect((await app().get({ token })).loggedToday).toBe(false);
  expect(await app().submitStudyLog({ token })).toEqual({ logDate: "2026-12-15" });
  await app().submitStudyLog({ token });
  expect((await app().get({ token })).loggedToday).toBe(true);
  expect(await db.studyLog.count({ where: { studentId: student.id } })).toBe(1);
  expect(await db.event.count({ where: { type: "STUDY_LOG_SUBMITTED" } })).toBe(1);

  await setNow(ist("2026-12-15 19:01"));
  await tick();
  expect(await nudges()).toHaveLength(1);
  expect(await db.message.count({ where: { templateKey: "STUDY_LOG_NUDGE_PARENT" } })).toBe(0);
});

test("a log before the check means no nudge at all", async () => {
  const { token } = await activeStudent();
  await setNow(ist("2026-12-15 15:00"));
  await app().submitStudyLog({ token });
  await setNow(ist("2026-12-15 19:30"));
  await tick();
  expect(await nudges()).toHaveLength(0);
  // No parent step was scheduled, but tomorrow's check was.
  expect((await checks()).map((j) => [j.sequence, j.status])).toEqual([
    [0, "DONE"],
    [0, "PENDING"],
  ]);
});

test("tomorrow's check is scheduled exactly once", async () => {
  const { student } = await activeStudent();
  await setNow(ist("2026-12-15 17:00"));
  await Promise.all([tick(), tick()]);
  await setNow(ist("2026-12-15 19:01"));
  await Promise.all([tick(), tick()]);

  const tomorrow = await db.job.findMany({
    where: { kind: "STUDY_LOG_CHECK", sequence: 0, status: "PENDING" },
  });
  expect(tomorrow).toHaveLength(1);
  expect(tomorrow[0].dueAt).toEqual(ist("2026-12-16 17:00"));
  expect(tomorrow[0].dedupeKey).toBe(`${student.id}:studylog:2026-12-16:0`);
  expect(await db.job.count({ where: { kind: "STUDY_LOG_CHECK" } })).toBe(3); // today 0, today 1, tomorrow 0
});

test("a jump of 3 days produces one student nudge, not a backlog", async () => {
  await activeStudent();
  await fastForward(72 * HOUR);
  expect(await db.message.count({ where: { templateKey: "STUDY_LOG_NUDGE_STUDENT" } })).toBe(1);
  const pendingChecks = await db.job.findMany({
    where: { kind: "STUDY_LOG_CHECK", sequence: 0, status: "PENDING" },
  });
  expect(pendingChecks).toHaveLength(1);
  expect(pendingChecks[0].dueAt).toEqual(ist("2026-12-18 17:00"));
});

test("without a student number, the parent is still told after the delay", async () => {
  await activeStudent(null);
  await setNow(ist("2026-12-15 17:00"));
  await tick();
  expect(await nudges()).toHaveLength(0);
  await setNow(ist("2026-12-15 19:01"));
  await tick();
  expect(await db.message.count({ where: { templateKey: "STUDY_LOG_NUDGE_PARENT" } })).toBe(2);
});

test("the study log is only for active students", async () => {
  const student = await enterStudent("pay_2");
  await publicCaller().parentForm.submit({
    token: await tokenFor(student.id, "PARENT_FORM"),
    grade: "9",
    school: "KV",
  });
  const token = await tokenFor(student.id, "STUDENT_APP");
  await expect(app().submitStudyLog({ token })).rejects.toThrow("Finish onboarding first");
});
