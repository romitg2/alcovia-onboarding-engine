import { beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { enterStudent, ist, publicCaller, resetDb, setNow, studentInOnboarding, tokenFor } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await setNow(ist("2026-12-15 10:00"));
});

const app = () => publicCaller().studentApp;
const stageOf = async (id: string) => (await db.student.findUniqueOrThrow({ where: { id } })).stage;

test("the app shows one question at a time, in order", async () => {
  const { token } = await studentInOnboarding();
  expect((await app().get({ token })).question).toEqual({
    id: "grade",
    text: "Which class are you in?",
    options: ["8", "9", "10", "11", "12"],
  });
  await app().answer({ token, questionId: "grade", value: "10" });
  expect((await app().get({ token })).question?.id).toBe("exam_prep");
});

test("the server rejects an answer to any question other than the current one", async () => {
  const { student, token } = await studentInOnboarding();

  // Skipping ahead.
  await expect(app().answer({ token, questionId: "exam_prep", value: "yes" })).rejects.toThrow("not the current question");
  // A question that does not exist.
  await expect(app().answer({ token, questionId: "nope", value: "yes" })).rejects.toThrow("not the current question");
  // A value that is not an option.
  await expect(app().answer({ token, questionId: "grade", value: "13" })).rejects.toThrow("not one of the options");
  expect(await db.answer.count()).toBe(0);

  await app().answer({ token, questionId: "grade", value: "10" });
  // Answering the same question again: answers are final.
  await expect(app().answer({ token, questionId: "grade", value: "11" })).rejects.toThrow("not the current question");

  await app().answer({ token, questionId: "exam_prep", value: "no" });
  // "Which exam?" is hidden after "no", so the server will not accept an answer to it.
  await expect(app().answer({ token, questionId: "which_exam", value: "JEE" })).rejects.toThrow("not the current question");

  const answers = await db.answer.findMany({ where: { studentId: student.id }, orderBy: { answeredAt: "asc" } });
  expect(answers.map((a) => [a.questionId, a.value])).toEqual([
    ["grade", "10"],
    ["exam_prep", "no"],
  ]);
});

test("two answers to the same question at once: one wins", async () => {
  const { token } = await studentInOnboarding();
  const results = await Promise.allSettled([
    app().answer({ token, questionId: "grade", value: "9" }),
    app().answer({ token, questionId: "grade", value: "10" }),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(await db.answer.count()).toBe(1);
});

test('"no" to exam prep: the last answer moves the stage to ACTIVE and no exam content shows', async () => {
  const { student, token } = await studentInOnboarding();
  await app().answer({ token, questionId: "grade", value: "10" });
  await app().answer({ token, questionId: "exam_prep", value: "no" });
  expect(await stageOf(student.id)).toBe("ONBOARDING_QUESTIONS");
  await app().answer({ token, questionId: "business_interest", value: "yes" });

  expect(await stageOf(student.id)).toBe("ACTIVE");
  expect((await db.event.findFirstOrThrow({ where: { type: "ONBOARDING_COMPLETED" } })).idempotencyKey).toBe(
    `${student.id}:ONBOARDING_COMPLETED`,
  );
  const screen = await app().get({ token });
  expect(screen.question).toBeNull();
  expect(screen.content).toEqual([]);

  // Nothing more to answer once active.
  await expect(app().answer({ token, questionId: "grade", value: "10" })).rejects.toThrow("no question to answer");
});

test('"yes" to exam prep asks "Which exam?" and shows the exam planner', async () => {
  const { student, token } = await studentInOnboarding();
  await app().answer({ token, questionId: "grade", value: "11" });
  await app().answer({ token, questionId: "exam_prep", value: "yes" });
  expect((await app().get({ token })).question?.id).toBe("which_exam");
  await app().answer({ token, questionId: "which_exam", value: "JEE" });
  await app().answer({ token, questionId: "business_interest", value: "not sure" });

  expect(await stageOf(student.id)).toBe("ACTIVE");
  expect((await app().get({ token })).content).toEqual(["Your exam study planner"]);
});

test("a student cannot answer before logging in", async () => {
  const student = await enterStudent("pay_2");
  await publicCaller().parentForm.submit({
    token: await tokenFor(student.id, "PARENT_FORM"),
    grade: "9",
    school: "KV",
  });
  const token = await tokenFor(student.id, "STUDENT_APP");
  await expect(app().answer({ token, questionId: "grade", value: "9" })).rejects.toThrow("no question to answer");
});
