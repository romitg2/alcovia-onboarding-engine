import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { now } from "../clock";
import { db } from "../db";
import { applyEvent } from "../engine/applyEvent";
import { tick } from "../engine/tick";
import { checkToken } from "../links";
import { publicProcedure, router } from "../trpc";

// Token protected. The student is always resolved from the token:
// these procedures never accept a student id from the client.
export const parentFormRouter = router({
  // What the form page needs, and nothing more: the status and the student's first name.
  get: publicProcedure.input(z.object({ token: z.string() })).query(async ({ input }) => {
    const check = await checkToken(db, input.token, "PARENT_FORM", await now());
    if (!check.ok) return { status: check.reason, studentFirstName: null };
    const student = await db.student.findUniqueOrThrow({ where: { id: check.link.studentId } });
    return { status: "OPEN" as const, studentFirstName: student.name.split(" ")[0] };
  }),

  submit: publicProcedure
    .input(
      z.object({
        token: z.string(),
        studentPhone: z.string().trim().max(20).optional(),
        grade: z.string().trim().min(1).max(20),
        school: z.string().trim().min(1).max(200),
      }),
    )
    .mutation(async ({ input }) => {
      const check = await checkToken(db, input.token, "PARENT_FORM", await now());
      if (!check.ok) {
        throw new TRPCError({ code: "FORBIDDEN", message: `Link is not usable: ${check.reason}` });
      }
      // A double submit is a duplicate event, so the stage moves once.
      await applyEvent({
        type: "FORM_SUBMITTED",
        studentId: check.link.studentId,
        payload: { studentPhone: input.studentPhone, grade: input.grade, school: input.school },
      });
      await tick();
      return { ok: true };
    }),
});
