import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getSettings, nowFrom } from "../clock";
import { db } from "../db";
import { buildMessages, planMessages } from "./messages";

const DAY_MS = 24 * 60 * 60 * 1000;

// Pause or resume one student. Nothing is cancelled: jobs and messages simply wait,
// because the scheduler and the sender both skip paused students.
export async function setPaused(studentId: string, paused: boolean) {
  await db.$transaction(async (tx) => {
    const at = nowFrom(await getSettings(tx));
    await tx.student.update({ where: { id: studentId }, data: { paused } });
    const type = paused ? "ADMIN_PAUSED" : "ADMIN_RESUMED";
    await tx.event.create({
      data: { studentId, type, idempotencyKey: `admin:${type}:${randomUUID()}`, payload: {}, createdAt: at },
    });
  });
}

// Move a student, and any open task, to another CRO.
export async function reassignCro(studentId: string, croId: string) {
  await db.$transaction(async (tx) => {
    const at = nowFrom(await getSettings(tx));
    await tx.student.update({ where: { id: studentId }, data: { croId } });
    await tx.croTask.updateMany({ where: { studentId, status: "OPEN" }, data: { croId } });
    await tx.event.create({
      data: {
        studentId,
        type: "ADMIN_REASSIGNED",
        idempotencyKey: `admin:ADMIN_REASSIGNED:${randomUUID()}`,
        payload: { croId },
        createdAt: at,
      },
    });
  });
}

// Send the current stage's first message to the family again.
// The page creates requestId once per click target, so a double click queues one set.
// The reminder schedule is not touched: no job is created, changed or cancelled.
export async function resendCurrentStep(studentId: string, requestId: string) {
  try {
    return await db.$transaction(async (tx) => {
      const settings = await getSettings(tx);
      const at = nowFrom(settings);
      const event = await tx.event.create({
        data: {
          studentId,
          type: "ADMIN_RESEND",
          idempotencyKey: `resend:${requestId}`,
          payload: {},
          createdAt: at,
        },
      });

      const student = await tx.student.findUniqueOrThrow({ where: { id: studentId }, include: { cro: true } });
      // The CRO does not need the "new student" email again: a resend is for the family.
      const plan = planMessages(student, student.stage, 0).filter((p) => p.recipient !== "CRO");
      if (plan.length === 0) throw new Error("This stage has no message to resend.");

      // An expired link would make the resend useless, so give it a fresh expiry.
      const purpose = student.stage === "AWAITING_PARENT_FORM" ? "PARENT_FORM" : "STUDENT_APP";
      await tx.link.updateMany({
        where: { studentId, purpose, expiresAt: { lte: at } },
        data: { expiresAt: new Date(at.getTime() + settings.linkExpiryDays * DAY_MS) },
      });

      const messages = await buildMessages(tx, {
        student,
        stage: student.stage,
        sequence: 0,
        jobId: null,
        at,
        plan,
        keyPrefix: `manual:${event.id}`,
        manual: true,
      });
      await tx.message.createMany({ data: messages, skipDuplicates: true });
      return { duplicate: false, queued: messages.length };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return { duplicate: true, queued: 0 };
    }
    throw error;
  }
}

// Fix a wrong phone number or email. Changing a contact clears its "invalid" flag,
// which brings that channel back for the next reminder (and for a manual resend).
export async function updateContact(
  studentId: string,
  contact: { parentPhone: string; parentEmail: string; studentPhone: string | null },
) {
  await db.$transaction(async (tx) => {
    const at = nowFrom(await getSettings(tx));
    const before = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
    await tx.student.update({
      where: { id: studentId },
      data: {
        ...contact,
        phoneInvalid: contact.parentPhone === before.parentPhone ? before.phoneInvalid : false,
        emailInvalid: contact.parentEmail === before.parentEmail ? before.emailInvalid : false,
      },
    });
    await tx.event.create({
      data: {
        studentId,
        type: "ADMIN_CONTACT_UPDATED",
        idempotencyKey: `admin:ADMIN_CONTACT_UPDATED:${randomUUID()}`,
        payload: contact,
        createdAt: at,
      },
    });
  });
}

// The CRO made the call (or the task no longer applies): close it by hand.
// Tasks also close themselves when the family acts, inside applyEvent.
export async function closeTask(taskId: string) {
  await db.$transaction(async (tx) => {
    const at = nowFrom(await getSettings(tx));
    const task = await tx.croTask.findUniqueOrThrow({ where: { id: taskId } });
    if (task.status !== "OPEN") return;
    await tx.croTask.update({ where: { id: taskId }, data: { status: "DONE", closedAt: at } });
    await tx.event.create({
      data: {
        studentId: task.studentId,
        type: "ADMIN_TASK_CLOSED",
        idempotencyKey: `admin:ADMIN_TASK_CLOSED:${task.id}`,
        payload: { taskId, kind: task.kind },
        createdAt: at,
      },
    });
  });
}
