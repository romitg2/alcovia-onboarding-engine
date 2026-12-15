import { Prisma, type Settings, type Stage } from "@prisma/client";
import { getSettings, nowFrom } from "../clock";
import { db, type Db } from "../db";
import { nextAllowedTime } from "./quietHours";

export type EntryPayload = {
  studentName: string;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
};

// A payment and a trial grant have the same shape and run the same code path.
export type EntryEvent = {
  type: "PAYMENT_SUCCEEDED" | "TRIAL_GRANTED";
  idempotencyKey: string; // "razorpay:{payment_id}" or "trial:{requestId}"
  payload: EntryPayload;
};

export type EngineEvent = EntryEvent;

export type ApplyResult =
  | { duplicate: true }
  | { duplicate: false; studentId: string; transitioned: boolean };

const DAY_MS = 24 * 60 * 60 * 1000;

// The only function allowed to write Student.stage.
// Everything happens in one transaction: a crash at any point rolls all of it back.
export async function applyEvent(event: EngineEvent): Promise<ApplyResult> {
  try {
    return await db.$transaction(async (tx) => {
      const settings = await getSettings(tx);
      const at = nowFrom(settings);

      // Step 1: the Event row is the duplicate guard. A repeat hits the unique
      // index, the insert throws, and the catch below reports a duplicate.
      const row = await tx.event.create({
        data: {
          type: event.type,
          idempotencyKey: event.idempotencyKey,
          payload: event.payload,
          createdAt: at,
        },
      });

      // Step 2: an entry event creates the student in the first stage.
      const student = await tx.student.create({
        data: {
          name: event.payload.studentName,
          parentName: event.payload.parentName,
          parentPhone: event.payload.parentPhone,
          parentEmail: event.payload.parentEmail,
          source: event.type === "PAYMENT_SUCCEEDED" ? "PAYMENT" : "TRIAL",
          croId: await pickCro(tx),
          stage: "AWAITING_PARENT_FORM",
          stageEnteredAt: at,
          createdAt: at,
        },
      });
      await tx.event.update({ where: { id: row.id }, data: { studentId: student.id } });

      // Step 5: set up the new stage.
      await tx.link.create({
        data: {
          studentId: student.id,
          purpose: "PARENT_FORM",
          expiresAt: new Date(at.getTime() + settings.linkExpiryDays * DAY_MS),
          createdAt: at,
        },
      });
      await scheduleFirstJob(tx, student.id, "AWAITING_PARENT_FORM", at, settings);

      return { duplicate: false, studentId: student.id, transitioned: true };
    });
  } catch (error) {
    if (isDuplicateEvent(error)) return { duplicate: true };
    throw error;
  }
}

// The CRO with the fewest students who are not yet active. Ties go to the lowest id.
async function pickCro(tx: Db): Promise<string> {
  const cros = await tx.cro.findMany({
    orderBy: { id: "asc" },
    include: { _count: { select: { students: { where: { stage: { not: "ACTIVE" } } } } } },
  });
  if (cros.length === 0) throw new Error("No CRO exists. Run the seed.");
  let best = cros[0];
  for (const cro of cros) {
    if (cro._count.students < best._count.students) best = cro;
  }
  return best.id;
}

// Sequence 0 is the stage's first message. It is due now, or at the next 8:00 AM.
async function scheduleFirstJob(tx: Db, studentId: string, stage: Stage, at: Date, settings: Settings) {
  await tx.job.create({
    data: {
      studentId,
      kind: "REMINDER",
      stage,
      sequence: 0,
      dueAt: nextAllowedTime(at, settings),
      dedupeKey: `${studentId}:${stage}:0`,
      createdAt: at,
    },
  });
}

function isDuplicateEvent(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002" &&
    String(error.meta?.target).includes("idempotencyKey")
  );
}
