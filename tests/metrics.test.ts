import { beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { fastForward, jumpToNextDueJob } from "@/server/engine/fastForward";
import { tick } from "@/server/engine/tick";
import { adminCaller, enterStudent, HOUR, ist, publicCaller, resetDb, setNow, tokenFor } from "./helpers";

const start = ist("2026-12-15 10:00");

beforeEach(async () => {
  await resetDb();
  await setNow(start);
});

const metrics = () => adminCaller().admin.metrics();

async function finishOnboarding(studentId: string) {
  await publicCaller().parentForm.submit({ token: await tokenFor(studentId, "PARENT_FORM"), grade: "10", school: "DPS" });
  const token = await tokenFor(studentId, "STUDENT_APP");
  const app = publicCaller().studentApp;
  await app.login({ token });
  await app.answer({ token, questionId: "grade", value: "10" });
  await app.answer({ token, questionId: "exam_prep", value: "no" });
  await app.answer({ token, questionId: "business_interest", value: "no" });
}

test("an empty system reports zeros and no rates", async () => {
  const m = await metrics();
  expect(m.students).toBe(0);
  expect(m.zeroTouch).toEqual({ count: 0, share: null });
  expect(m.paymentToForm).toEqual({ count: 0, medianMinutes: null, p90Minutes: null });
  expect(m.duplicateSends).toBe(0);
});

test("metrics follow a mixed day: one zero-touch student, one who needed help, one still waiting", async () => {
  // A: onboarded 30 minutes after paying, nobody touched anything.
  const a = await enterStudent("pay_a", { studentName: "Zero Touch" });
  await tick();
  await setNow(new Date(start.getTime() + 30 * 60 * 1000));
  await finishOnboarding(a.id);

  // B: WhatsApp fails (SMS fallback), needs one reminder, and an admin paused then resumed.
  await setNow(start);
  const b = await enterStudent("pay_b", { studentName: "Needed Help", parentPhone: "+919811111111" });
  await tick();
  await adminCaller().admin.setPaused({ studentId: b.id, paused: true });
  await adminCaller().admin.setPaused({ studentId: b.id, paused: false });
  await fastForward(5 * HOUR); // the retries, the SMS fallback and one reminder all happen on the way
  await finishOnboarding(b.id);

  // C: never responds.
  await enterStudent("pay_c", { studentName: "Still Waiting" });
  await tick();

  const m = await metrics();
  expect([m.students, m.active]).toEqual([3, 2]);
  expect(m.zeroTouch).toEqual({ count: 1, share: 0.5 });

  expect(m.paymentToForm.count).toBe(2);
  expect(m.paymentToForm.medianMinutes).toBe(300); // upper median of [30, 300]
  expect(m.formToLogin).toEqual({ count: 2, medianMinutes: 0, p90Minutes: 0 });

  expect(m.formStage.entered).toBe(3);
  expect(m.formStage.reminders.oneToThree).toBeGreaterThanOrEqual(1); // B got a reminder
  expect(m.formStage.escalated).toBe(0);
  expect(m.appStage.entered).toBe(2);
  expect(m.appStage.reminders).toEqual({ none: 2, oneToThree: 0, fourOrMore: 0 });

  expect(m.channels.WHATSAPP.failed).toBeGreaterThanOrEqual(1);
  expect(m.fallbacks.count).toBeGreaterThanOrEqual(1);
  expect(m.channels.EMAIL.failureRate).toBe(0);
  expect(m.duplicateSends).toBe(0);
});

test("escalations and conversions after the CRO call are counted", async () => {
  const student = await enterStudent();
  await tick();
  for (let i = 0; i < 20 && (await jumpToNextDueJob()); i++);

  let m = await metrics();
  expect(m.formStage.reminders.fourOrMore).toBe(1);
  expect([m.formStage.escalated, m.formStage.escalationRate, m.formStage.convertedAfterEscalation]).toEqual([1, 1, 0]);

  // The CRO calls, the parent fills the form.
  await publicCaller().parentForm.submit({ token: await tokenFor(student.id, "PARENT_FORM"), grade: "9", school: "KV" });
  m = await metrics();
  expect(m.formStage.convertedAfterEscalation).toBe(1);
  expect(m.duplicateSends).toBe(0);
});

test("smart escalation: when no contact for the parent works, the CRO task is raised at the next reminder, not after two days", async () => {
  const student = await enterStudent("pay_1", { parentPhone: "+919800000000", parentEmail: "bounce@example.com" });
  await tick();
  // The first send found out both contacts are bad. No task yet: that happens when the next reminder is due.
  expect(await db.croTask.count()).toBe(0);

  await setNow(new Date(start.getTime() + 4 * HOUR + 60 * 1000));
  await tick();

  const task = await db.croTask.findFirstOrThrow();
  expect(task.kind).toBe("CALL_PARENT");
  expect(task.status).toBe("OPEN");
  expect(task.context).toContain("No working contact for the parent");
  expect((await adminCaller().admin.students({}))[0].escalated).toBe(true);
  // Nothing was sent to the dead contacts, the CRO still got this round's reminder, and the schedule carries on.
  expect(await db.message.count({ where: { recipient: "PARENT", templateKey: "PARENT_FORM_REMINDER" } })).toBe(0);
  expect(await db.message.count({ where: { templateKey: "CRO_REMINDER" } })).toBe(1);
  expect(await db.job.count({ where: { studentId: student.id, status: "PENDING", sequence: 2 } })).toBe(1);

  // Running more rounds never creates a second task.
  await setNow(new Date(start.getTime() + 9 * HOUR));
  await tick();
  expect(await db.croTask.count()).toBe(1);

  // Once an admin fixes the number, the very next reminder reaches the parent again.
  await adminCaller().admin.updateContact({
    studentId: student.id,
    parentPhone: "+919812345678",
    parentEmail: "bounce@example.com",
    studentPhone: "",
  });
  await setNow(ist("2026-12-16 08:01"));
  await tick();
  const reminders = await db.message.findMany({ where: { recipient: "PARENT", templateKey: "PARENT_FORM_REMINDER" } });
  expect(reminders.map((r) => [r.channel, r.status])).toEqual([["WHATSAPP", "SENT"]]);
});

test("one bad contact out of two is not an escalation", async () => {
  await enterStudent("pay_1", { parentPhone: "+919800000000" });
  await tick();
  await setNow(new Date(start.getTime() + 4 * HOUR + 60 * 1000));
  await tick();
  expect(await db.croTask.count()).toBe(0);
  expect(await db.message.count({ where: { templateKey: "PARENT_FORM_REMINDER", channel: "EMAIL", status: "SENT" } })).toBe(1);
});
