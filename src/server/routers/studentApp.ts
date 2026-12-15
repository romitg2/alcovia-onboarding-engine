import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { now } from "../clock";
import { db } from "../db";
import { applyEvent } from "../engine/applyEvent";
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

// The mock student app. Token protected, like the parent form.
export const studentAppRouter = router({
  // Everything the app screen needs for this one student.
  get: publicProcedure.input(tokenInput).query(async ({ input }) => {
    const check = await checkToken(db, input.token, "STUDENT_APP", await now());
    if (!check.ok) return { status: check.reason, firstName: null, stage: null };
    const student = await db.student.findUniqueOrThrow({ where: { id: check.link.studentId } });
    return { status: "OPEN" as const, firstName: student.name.split(" ")[0], stage: student.stage };
  }),

  // The first successful login is the proof of install. In production this would be
  // phone OTP, with the server recording the first success. A repeat login is a duplicate event.
  login: publicProcedure.input(tokenInput).mutation(async ({ input }) => {
    const student = await studentFromToken(input.token);
    await applyEvent({ type: "FIRST_LOGIN", studentId: student.id, payload: {} });
    await tick();
    return { ok: true };
  }),
});
