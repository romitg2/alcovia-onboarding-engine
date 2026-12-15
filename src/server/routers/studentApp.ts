import { Prisma, type Student } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getSettings, now, nowFrom } from "../clock";
import { db } from "../db";
import { applyEvent } from "../engine/applyEvent";
import { nextQuestion, visibleContent, type Answers, type TreeDefinition } from "../engine/questions";
import { localDate, submitStudyLog } from "../engine/studyLog";
import { tick } from "../engine/tick";
import { checkToken } from "../links";
import { publicProcedure, router } from "../trpc";

const tokenInput = z.object({ token: z.string() });

// Resolve the student from the token. Never from an id sent by the client.
async function studentFromToken(token: string) {
  const check = await checkToken(db, token, "STUDENT_APP", await now());
  if (!check.ok) throw new TRPCError({ code: "FORBIDDEN", message: `Link is not usable: ${check.reason}` });
  return db.student.findUniqueOrThrow({ where: { id: check.link.studentId } });
}

// The student's pinned tree and the answers given so far.
async function loadProgress(student: Student) {
  if (!student.treeId) return null;
  const tree = await db.questionTree.findUniqueOrThrow({ where: { id: student.treeId } });
  const rows = await db.answer.findMany({ where: { studentId: student.id } });
  const answers: Answers = Object.fromEntries(rows.map((row) => [row.questionId, row.value]));
  return { treeId: tree.id, definition: tree.definition as TreeDefinition, answers };
}

// The mock student app. Token protected, like the parent form.
export const studentAppRouter = router({
  // Everything the app screen needs for this one student.
  get: publicProcedure.input(tokenInput).query(async ({ input }) => {
    const check = await checkToken(db, input.token, "STUDENT_APP", await now());
    if (!check.ok) return {
        status: check.reason,
        loggedToday: false,
        firstName: null,
        stage: null,
        question: null,
        content: [],
      };
    const student = await db.student.findUniqueOrThrow({ where: { id: check.link.studentId } });
    const progress = await loadProgress(student);

    // The current question while onboarding, and the matching content once it is done.
    const question =
      progress && student.stage === "ONBOARDING_QUESTIONS"
        ? nextQuestion(progress.definition, progress.answers)
        : null;
    const content =
      progress && student.stage === "ACTIVE"
        ? visibleContent(progress.definition, progress.answers).map((item) => item.title)
        : [];
    const settings = await getSettings();
    const loggedToday =
      (await db.studyLog.count({
        where: { studentId: student.id, logDate: localDate(nowFrom(settings), settings) },
      })) > 0;
    return {
      status: "OPEN" as const,
      loggedToday,
      firstName: student.name.split(" ")[0],
      stage: student.stage,
      question: question && { id: question.id, text: question.text, options: question.options },
      content,
    };
  }),

  // The first successful login is the proof of install. In production this would be
  // phone OTP, with the server recording the first success. A repeat login is a duplicate event.
  login: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const student = await studentFromToken(input.token);
    await applyEvent({ type: "FIRST_LOGIN", studentId: student.id, payload: {} });
    await tick();
    return { ok: true };
  }),

  // The server decides which question is current. The client cannot skip ahead,
  // answer a hidden question, or send a value that is not one of the options.
  answer: publicProcedure
    .input(z.object({ token: z.string(), questionId: z.string(), value: z.string() }))
    .mutation(async ({ input }) => {
      const student = await studentFromToken(input.token);
      const progress = await loadProgress(student);
      if (student.stage !== "ONBOARDING_QUESTIONS" || !progress) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "There is no question to answer right now." });
      }
      const current = nextQuestion(progress.definition, progress.answers);
      if (!current || current.id !== input.questionId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That is not the current question." });
      }
      if (!current.options.includes(input.value)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That is not one of the options." });
      }

      // Answers are final. The unique index on (student, question) stops a double submit.
      try {
        await db.answer.create({
          data: {
            studentId: student.id,
            treeId: progress.treeId,
            questionId: current.id,
            value: input.value,
            answeredAt: await now(),
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new TRPCError({ code: "CONFLICT", message: "That question is already answered." });
        }
        throw error;
      }

      // No question left: onboarding is complete.
      const answers = { ...progress.answers, [current.id]: input.value };
      if (nextQuestion(progress.definition, answers) === null) {
        await applyEvent({ type: "ONBOARDING_COMPLETED", studentId: student.id, payload: {} });
        await tick();
      }
      return { ok: true };
    }),

  // Stage 6: today's study log. A second press on the same day changes nothing.
  submitStudyLog: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const student = await studentFromToken(input.token);
    if (student.stage !== "ACTIVE") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Finish onboarding first." });
    }
    return submitStudyLog(student.id);
  }),
});
