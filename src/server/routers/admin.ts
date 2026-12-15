import { Stage, type Prisma } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { unresolvedFailedSends } from "../attention";
import { ADMIN_COOKIE, safeEqual, sessionValue } from "../auth";
import { getSettings, now, nowFrom } from "../clock";
import { db } from "../db";
import { applyEvent } from "../engine/applyEvent";
import { fastForward, fastForwardToTime, jumpToNextDueJob } from "../engine/fastForward";
import { closeTask, reassignCro, resendCurrentStep, setPaused, updateContact } from "../engine/overrides";
import { validateTree } from "../engine/questions";
import { isInsideWindow } from "../engine/quietHours";
import { unknownVariables } from "../engine/templateInfo";
import { tick } from "../engine/tick";
import { computeMetrics } from "../metrics";
import { signWebhook } from "../webhook";
import { adminProcedure, publicProcedure, router } from "../trpc";

export const entryInput = z.object({
  studentName: z.string().trim().min(1),
  parentName: z.string().trim().min(1),
  parentPhone: z.string().trim().min(8),
  parentEmail: z.email(),
});

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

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
    return {
      now: at,
      timezone: settings.timezone,
      nextDueAt: next?.dueAt ?? null,
      // Lets the clock bar say whether messages would go out right now.
      insideWindow: isInsideWindow(at, settings),
      windowStart: settings.windowStart,
      windowEnd: settings.windowEnd,
    };
  }),

  fastForward: adminProcedure
    .input(z.object({ hours: z.number().positive().max(24 * 30) }))
    .mutation(({ input }) => fastForward(input.hours * 60 * 60 * 1000)),

  // Set the simulated clock to an exact time, e.g. 9:59:50 PM. Moves forward to the next such moment.
  setClock: adminProcedure
    .input(
      z.object({
        hour: z.number().int().min(1).max(12),
        minute: z.number().int().min(0).max(59),
        second: z.number().int().min(0).max(59),
        period: z.enum(["AM", "PM"]),
      }),
    )
    .mutation(({ input }) => {
      // 12 AM is hour 0 and 12 PM is hour 12.
      const hour24 = (input.hour % 12) + (input.period === "PM" ? 12 : 0);
      return fastForwardToTime(hour24, input.minute, input.second);
    }),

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
        },
      });
      const failed = await unresolvedFailedSends();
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
        failedSends: failed.filter((m) => m.studentId === s.id).length,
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
      include: { student: { select: { id: true, name: true } } },
    }),
  ),

  // What is scheduled but not created yet: reminders and checks that are not due.
  // A message only exists (and shows in the outbox) once its job has run.
  upcoming: adminProcedure.query(() =>
    db.job.findMany({
      where: { status: "PENDING" },
      orderBy: { dueAt: "asc" },
      take: 100,
      include: { student: { select: { id: true, name: true, paused: true } } },
    }),
  ),

  // One block per CRO: their load, their open tasks, their students.
  cros: adminProcedure.query(() =>
    db.cro.findMany({
      orderBy: { name: "asc" },
      include: {
        tasks: {
          where: { status: "OPEN" },
          orderBy: { createdAt: "asc" },
          include: { student: { select: { id: true, name: true } } },
        },
        students: {
          orderBy: { stageEnteredAt: "asc" },
          select: { id: true, name: true, parentName: true, parentPhone: true, stage: true, stageEnteredAt: true, paused: true },
        },
      },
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

  // ---- Overrides ----

  setPaused: adminProcedure
    .input(z.object({ studentId: z.string(), paused: z.boolean() }))
    .mutation(async ({ input }) => {
      await setPaused(input.studentId, input.paused);
      // On resume, whatever was waiting goes out now (if inside the send window).
      await tick();
      return { ok: true };
    }),

  resend: adminProcedure
    .input(z.object({ studentId: z.string(), requestId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const result = await resendCurrentStep(input.studentId, input.requestId);
      await tick();
      return result;
    }),

  reassign: adminProcedure
    .input(z.object({ studentId: z.string(), croId: z.string() }))
    .mutation(async ({ input }) => {
      await reassignCro(input.studentId, input.croId);
      return { ok: true };
    }),

  // Nothing is sent here. The admin presses "Resend current step" if they want it out now.
  updateContact: adminProcedure
    .input(
      z.object({
        studentId: z.string(),
        parentPhone: entryInput.shape.parentPhone,
        parentEmail: entryInput.shape.parentEmail,
        studentPhone: z.string().trim().max(20),
      }),
    )
    .mutation(async ({ input }) => {
      const { studentId, studentPhone, ...parent } = input;
      await updateContact(studentId, { ...parent, studentPhone: studentPhone || null });
      return { ok: true };
    }),

  closeTask: adminProcedure.input(z.object({ taskId: z.string() })).mutation(async ({ input }) => {
    await closeTask(input.taskId);
    return { ok: true };
  }),

  // ---- Needs attention ----

  // Computed by queries over Message, CroTask and Student. Nothing here is a stored flag.
  attention: adminProcedure.query(async () => {
    const settings = await getSettings();
    const stuckBefore = new Date(nowFrom(settings).getTime() - settings.stuckAfterHours * 60 * 60 * 1000);
    const student = { select: { id: true, name: true } };
    return {
      failedSends: (await unresolvedFailedSends()).slice(0, 100),
      invalidContacts: await db.student.findMany({
        where: { OR: [{ phoneInvalid: true }, { emailInvalid: true }] },
        orderBy: { createdAt: "desc" },
      }),
      openTasks: await db.croTask.findMany({
        where: { status: "OPEN" },
        orderBy: { createdAt: "desc" },
        include: { student, cro: true },
      }),
      stuck: await db.student.findMany({
        where: { stage: { not: "ACTIVE" }, stageEnteredAt: { lt: stuckBefore } },
        orderBy: { stageEnteredAt: "asc" },
        include: { cro: true },
      }),
      stuckAfterHours: settings.stuckAfterHours,
    };
  }),

  // ---- Metrics ----

  metrics: adminProcedure.query(() => computeMetrics()),

  // ---- Config ----

  settings: adminProcedure.query(async () => {
    // clockOffsetMs is left out: it is a BigInt and belongs to the clock bar, not this form.
    const s = await getSettings();
    return {
      reminderIntervalMinutes: s.reminderIntervalMinutes,
      maxReminders: s.maxReminders,
      windowStart: s.windowStart,
      windowEnd: s.windowEnd,
      sendMaxAttempts: s.sendMaxAttempts,
      stuckAfterHours: s.stuckAfterHours,
      linkExpiryDays: s.linkExpiryDays,
      studyLogCheckTime: s.studyLogCheckTime,
      parentNudgeDelayMinutes: s.parentNudgeDelayMinutes,
    };
  }),

  // Settings are read fresh by every job and send, so a change applies with no restart.
  updateSettings: adminProcedure
    .input(
      z
        .object({
          reminderIntervalMinutes: z.number().int().min(1).max(7 * 24 * 60),
          maxReminders: z.number().int().min(0).max(50),
          windowStart: z.string().regex(HHMM),
          windowEnd: z.string().regex(HHMM),
          sendMaxAttempts: z.number().int().min(1).max(10),
          stuckAfterHours: z.number().int().min(1).max(24 * 30),
          linkExpiryDays: z.number().int().min(1).max(90),
          studyLogCheckTime: z.string().regex(HHMM),
          parentNudgeDelayMinutes: z.number().int().min(1).max(24 * 60),
        })
        .refine((s) => s.windowStart < s.windowEnd, { message: "Quiet hours: start must be before end" }),
    )
    .mutation(async ({ input }) => {
      await db.settings.update({ where: { id: 1 }, data: input });
      return { ok: true };
    }),

  templates: adminProcedure.query(() => db.template.findMany({ orderBy: { key: "asc" } })),

  updateTemplate: adminProcedure
    .input(z.object({ key: z.string(), subject: z.string().nullable(), body: z.string().min(1) }))
    .mutation(async ({ input }) => {
      // A misspelt variable would silently render as nothing, so refuse it here.
      const unknown = unknownVariables(input.key, `${input.subject ?? ""} ${input.body}`);
      if (unknown.length > 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Unknown variable: ${unknown.map((name) => `{{${name}}}`).join(", ")}`,
        });
      }
      await db.template.update({
        where: { key: input.key },
        data: { subject: input.subject || null, body: input.body },
      });
      return { ok: true };
    }),

  tree: adminProcedure.query(() =>
    db.questionTree.findFirst({ where: { status: "PUBLISHED" }, orderBy: { version: "desc" } }),
  ),

  validateTree: adminProcedure
    .input(z.object({ definition: z.unknown() }))
    .mutation(({ input }) => ({ errors: validateTree(input.definition) })),

  // Publishing creates a new version and archives the old one. Students already
  // onboarding keep the version pinned at their first login.
  publishTree: adminProcedure.input(z.object({ definition: z.unknown() })).mutation(async ({ input }) => {
    const errors = validateTree(input.definition);
    if (errors.length > 0) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `Cannot publish: ${errors.join(" ")}` });
    }
    return db.$transaction(async (tx) => {
      const latest = await tx.questionTree.findFirst({ orderBy: { version: "desc" } });
      await tx.questionTree.updateMany({ where: { status: "PUBLISHED" }, data: { status: "ARCHIVED" } });
      const tree = await tx.questionTree.create({
        data: {
          version: (latest?.version ?? 0) + 1,
          status: "PUBLISHED",
          definition: input.definition as Prisma.InputJsonValue,
          publishedAt: await now(tx),
        },
      });
      return { version: tree.version };
    });
  }),
});
