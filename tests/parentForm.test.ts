import { beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { runDueJobs } from "@/server/engine/runDueJobs";
import { tick } from "@/server/engine/tick";
import { enterStudent, HOUR, ist, publicCaller, resetDb, setNow, tokenFor } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await setNow(ist("2026-12-15 10:00"));
});

const api = () => publicCaller().parentForm;
const answers = { grade: "10", school: "DPS RK Puram" };

test("a valid token opens the form and returns only the first name", async () => {
  const student = await enterStudent();
  const result = await api().get({ token: await tokenFor(student.id, "PARENT_FORM") });
  expect(result).toEqual({ status: "OPEN", studentFirstName: "Meera" });
});

test("a tampered token is rejected", async () => {
  const student = await enterStudent();
  const other = await enterStudent("pay_2", { studentName: "Kabir Rao" });
  const token = await tokenFor(student.id, "PARENT_FORM");
  const otherToken = await tokenFor(other.id, "PARENT_FORM");
  const [, signature] = token.split(".");
  const [otherId] = otherToken.split(".");

  // Another student's link id with this student's signature.
  const forged = `${otherId}.${signature}`;
  for (const bad of [forged, token.slice(0, -2) + "xx", "garbage", "", `${otherId}.`]) {
    expect((await api().get({ token: bad })).status).toBe("INVALID");
    await expect(api().submit({ token: bad, ...answers })).rejects.toThrow("INVALID");
  }
  expect(await db.event.count({ where: { type: "FORM_SUBMITTED" } })).toBe(0);
});

test("a student app token does not open the parent form", async () => {
  const student = await enterStudent();
  await api().submit({ token: await tokenFor(student.id, "PARENT_FORM"), ...answers });
  const appToken = await tokenFor(student.id, "STUDENT_APP");
  expect((await api().get({ token: appToken })).status).toBe("INVALID");
});

test("an expired token is rejected", async () => {
  const student = await enterStudent();
  const token = await tokenFor(student.id, "PARENT_FORM");
  await setNow(new Date(ist("2026-12-15 10:00").getTime() + 7 * 24 * HOUR + 60 * 1000));
  expect((await api().get({ token })).status).toBe("EXPIRED");
  await expect(api().submit({ token, ...answers })).rejects.toThrow("EXPIRED");
  expect((await db.student.findFirstOrThrow()).stage).toBe("AWAITING_PARENT_FORM");
});

test('a used link shows "already submitted"', async () => {
  const student = await enterStudent();
  const token = await tokenFor(student.id, "PARENT_FORM");
  await api().submit({ token, ...answers });
  expect(await api().get({ token })).toEqual({ status: "USED", studentFirstName: null });
  await expect(api().submit({ token, ...answers })).rejects.toThrow("USED");
});

test("the procedure returns only the token's own student", async () => {
  const meera = await enterStudent("pay_1", { studentName: "Meera Shah" });
  const kabir = await enterStudent("pay_2", { studentName: "Kabir Rao" });
  expect((await api().get({ token: await tokenFor(meera.id, "PARENT_FORM") })).studentFirstName).toBe("Meera");
  expect((await api().get({ token: await tokenFor(kabir.id, "PARENT_FORM") })).studentFirstName).toBe("Kabir");

  // Submitting with Meera's token changes Meera and nobody else.
  await api().submit({ token: await tokenFor(meera.id, "PARENT_FORM"), ...answers });
  expect((await db.student.findUniqueOrThrow({ where: { id: meera.id } })).stage).toBe("AWAITING_FIRST_LOGIN");
  expect((await db.student.findUniqueOrThrow({ where: { id: kabir.id } })).stage).toBe("AWAITING_PARENT_FORM");
});

test("submitting twice at once gives one transition", async () => {
  const student = await enterStudent();
  const token = await tokenFor(student.id, "PARENT_FORM");
  const results = await Promise.allSettled([
    api().submit({ token, ...answers }),
    api().submit({ token, ...answers }),
  ]);
  expect(results.some((r) => r.status === "fulfilled")).toBe(true);

  expect(await db.event.count({ where: { type: "FORM_SUBMITTED" } })).toBe(1);
  expect(await db.link.count({ where: { purpose: "STUDENT_APP" } })).toBe(1);
  expect(await db.job.count({ where: { stage: "AWAITING_FIRST_LOGIN", sequence: 0 } })).toBe(1);
  expect(await db.message.count({ where: { templateKey: "APP_LINK_PARENT", channel: "WHATSAPP" } })).toBe(1);
});

test("submitting cancels the pending form reminder and queues the app link, including the student's number", async () => {
  const student = await enterStudent();
  await tick();
  const reminder = await db.job.findFirstOrThrow({ where: { stage: "AWAITING_PARENT_FORM", status: "PENDING" } });

  await api().submit({
    token: await tokenFor(student.id, "PARENT_FORM"),
    studentPhone: "+919900112233",
    ...answers,
  });

  expect((await db.job.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("CANCELLED");

  const saved = await db.student.findUniqueOrThrow({ where: { id: student.id } });
  expect(saved.stage).toBe("AWAITING_FIRST_LOGIN");
  expect(saved.studentPhone).toBe("+919900112233");
  expect(saved.formData).toEqual(answers);
  expect((await db.link.findFirstOrThrow({ where: { purpose: "PARENT_FORM" } })).usedAt).not.toBeNull();

  const appMessages = await db.message.findMany({
    where: { stage: "AWAITING_FIRST_LOGIN" },
    orderBy: { dedupeKey: "asc" },
  });
  expect(appMessages.map((m) => [m.recipient, m.channel, m.toAddress, m.templateKey, m.status])).toEqual([
    ["PARENT", "EMAIL", "anita@example.com", "APP_LINK_PARENT", "SENT"],
    ["PARENT", "WHATSAPP", "+919812345678", "APP_LINK_PARENT", "SENT"],
    ["STUDENT", "WHATSAPP", "+919900112233", "APP_LINK_STUDENT", "SENT"],
  ]);
  expect(appMessages[0].body).toMatch(/http:\/\/localhost:3000\/app\/[\w-]+\.[\w-]+/);

  // No more form reminders, ever.
  await setNow(ist("2026-12-16 10:00"));
  await tick();
  expect(await db.message.count({ where: { templateKey: "PARENT_FORM_REMINDER" } })).toBe(0);
});

test("without a student number, only the parent gets the app link", async () => {
  const student = await enterStudent();
  await api().submit({ token: await tokenFor(student.id, "PARENT_FORM"), ...answers });
  expect(await db.message.count({ where: { recipient: "STUDENT" } })).toBe(0);
  expect(await db.message.count({ where: { templateKey: "APP_LINK_PARENT" } })).toBe(2);
});

test("a form reminder still queued when the form arrives is cancelled, not sent", async () => {
  const student = await enterStudent();
  // Queue the first messages but do not send them yet.
  await runDueJobs();
  await api().submit({ token: await tokenFor(student.id, "PARENT_FORM"), ...answers });
  const formMessages = await db.message.findMany({ where: { stage: "AWAITING_PARENT_FORM" } });
  expect(formMessages.every((m) => m.status === "CANCELLED")).toBe(true);
});
