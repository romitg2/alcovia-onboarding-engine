import { Stage } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { ADMIN_COOKIE, safeEqual, sessionValue } from "../auth";
import { getSettings, nowFrom } from "../clock";
import { db } from "../db";
import { applyEvent } from "../engine/applyEvent";
import { fastForward, jumpToNextDueJob } from "../engine/fastForward";
import { tick } from "../engine/tick";
import { signWebhook } from "../webhook";
import { adminProcedure, publicProcedure, router } from "../trpc";

export const entryInput = z.object({
  studentName: z.string().trim().min(1),
  parentName: z.string().trim().min(1),
  parentPhone: z.string().trim().min(8),
  parentEmail: z.email(),
});

export const adminRouter = router({
  // The only admin procedure that works without the cookie.
  login: publicProcedure.input(z.object({ password: z.string() })).mutation(({ input, ctx }) => {
    if (!safeEqual(input.password, process.env.ADMIN_PASSWORD ?? "")) {
      throw new TRPCError({ code: "UNAUTHORIZED", message: "Wrong password" });
    }
    ctx.resHeaders.append(
      "Set-Cookie",
      `${ADMIN_COOKIE}=${sessionValue()}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800`,
    );
    return { ok: true };
  }),

  logout: publicProcedure.mutation(({ ctx }) => {
    ctx.resHeaders.append("Set-Cookie", `${ADMIN_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  }),

  me: publicProcedure.query(({ ctx }) => ({ isAdmin: ctx.isAdmin })),

  // Same event shape and code path as a payment. The form creates requestId once
  // when it opens, so a double click sends the same key twice and enters one student.
  grantTrial: adminProcedure
    .input(entryInput.extend({ requestId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const { requestId, ...payload } = input;
      const result = await applyEvent({
        type: "TRIAL_GRANTED",
        idempotencyKey: `trial:${requestId}`,
        payload,
      });
      await tick();
      return result;
    }),

  // ---- Clock bar ----

  clock: adminProcedure.query(async () => {
    const settings = await getSettings();
    const at = nowFrom(settings);
    const next = await db.job.findFirst({
      where: { status: "PENDING", dueAt: { gt: at }, student: { paused: false } },
      orderBy: { dueAt: "asc" },
    });
    return { now: at, timezone: settings.timezone, nextDueAt: next?.dueAt ?? null };
  }),

  fastForward: adminProcedure
    .input(z.object({ hours: z.number().positive().max(24 * 30) }))
    .mutation(({ input }) => fastForward(input.hours * 60 * 60 * 1000)),

  jumpToNextDueJob: adminProcedure.mutation(async () => ({ jumpedTo: await jumpToNextDueJob() })),

  // ---- Read views ----

  // Pipeline: one row per student. Badges are computed from the data, never stored.
  students: adminProcedure
    .input(z.object({ stage: z.enum(Stage).optional() }))
    .query(async ({ input }) => {
      const students = await db.student.findMany({
        where: input.stage ? { stage: input.stage } : {},
        orderBy: { createdAt: "desc" },
        include: {
          cro: true,
          jobs: { where: { status: "PENDING" }, orderBy: { dueAt: "asc" }, take: 1 },
          tasks: { where: { status: "OPEN" } },
          _count: { select: { messages: { where: { status: "FAILED" } } } },
        },
      });
      return students.map((s) => ({
        id: s.id,
        name: s.name,
        parentName: s.parentName,
        source: s.source,
        stage: s.stage,
        stageEnteredAt: s.stageEnteredAt,
        croName: s.cro.name,
        nextDueAt: s.jobs[0]?.dueAt ?? null,
        paused: s.paused,
        escalated: s.tasks.length > 0,
        failedSends: s._count.messages,
      }));
    }),

  student: adminProcedure.input(z.object({ id: z.string() })).query(async ({ input }) => {
    const student = await db.student.findUnique({
      where: { id: input.id },
      include: {
        cro: true,
        events: { orderBy: { createdAt: "desc" } },
        messages: { orderBy: { createdAt: "desc" } },
        jobs: { where: { status: "PENDING" }, orderBy: { dueAt: "asc" } },
        tasks: { orderBy: { createdAt: "desc" } },
        answers: { orderBy: { answeredAt: "asc" } },
      },
    });
    if (!student) throw new TRPCError({ code: "NOT_FOUND", message: "Student not found" });
    return { student, cros: await db.cro.findMany({ orderBy: { name: "asc" } }) };
  }),

  // Every message across all students, newest first: "what would have been sent".
  outbox: adminProcedure.query(() =>
    db.message.findMany({
      orderBy: { createdAt: "desc" },
      take: 300,
      include: { student: { select: { name: true } } },
    }),
  ),

  // ---- Simulate ----

  // Builds and signs a mock Razorpay webhook. The browser then POSTs it to the real
  // webhook route, so the demo goes through the same signature check as production.
  signMockWebhook: adminProcedure
    .input(entryInput.extend({ paymentId: z.string().min(1) }))
    .mutation(({ input }) => {
      const body = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: input.paymentId,
              notes: {
                student_name: input.studentName,
                parent_name: input.parentName,
                parent_phone: input.parentPhone,
                parent_email: input.parentEmail,
              },
            },
          },
        },
      });
      return { body, signature: signWebhook(body) };
    }),
});
