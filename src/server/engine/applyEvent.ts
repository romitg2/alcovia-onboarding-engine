import { Prisma, type Settings, type Stage } from "@prisma/client";
import { getSettings, nowFrom } from "../clock";
import { db, type Db } from "../db";
import { nextAllowedTime } from "./quietHours";
import { scheduleStudyLogCheck } from "./studyLog";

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

export type FormPayload = { studentPhone?: string; grade: string; school: string };

// Stage events. Their idempotency key is always "{studentId}:{type}".
export type StageEvent =
  | { type: "FORM_SUBMITTED"; studentId: string; payload: FormPayload }
  | { type: "FIRST_LOGIN"; studentId: string; payload: Record<string, never> }
  | { type: "ONBOARDING_COMPLETED"; studentId: string; payload: Record<string, never> };

export type EngineEvent = EntryEvent | StageEvent;

export type ApplyResult =
  | { duplicate: true }
  | { duplicate: false; studentId: string; transitioned: boolean };

// Each stage event is valid from exactly one stage and leads to exactly one stage.
const TRANSITIONS: Record<StageEvent["type"], { from: Stage; to: Stage }> = {
  FORM_SUBMITTED: { from: "AWAITING_PARENT_FORM", to: "AWAITING_FIRST_LOGIN" },
  FIRST_LOGIN: { from: "AWAITING_FIRST_LOGIN", to: "ONBOARDING_QUESTIONS" },
  ONBOARDING_COMPLETED: { from: "ONBOARDING_QUESTIONS", to: "ACTIVE" },
};

const DAY_MS = 24 * 60 * 60 * 1000;
const APP_LINK_DAYS = 30;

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
          studentId: isEntry(event) ? null : event.studentId,
          type: event.type,
          idempotencyKey: isEntry(event) ? event.idempotencyKey : `${event.studentId}:${event.type}`,
          payload: event.payload,
          createdAt: at,
        },
      });

      if (isEntry(event)) return enter(tx, event, row.id, at, settings);
      return transition(tx, event, at, settings);
    });
  } catch (error) {
    if (isDuplicateEvent(error)) return { duplicate: true };
    throw error;
  }
}

function isEntry(event: EngineEvent): event is EntryEvent {
  return event.type === "PAYMENT_SUCCEEDED" || event.type === "TRIAL_GRANTED";
}

// Step 2: an entry event creates the student in the first stage.
async function enter(tx: Db, event: EntryEvent, eventId: string, at: Date, settings: Settings): Promise<ApplyResult> {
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
  await tx.event.update({ where: { id: eventId }, data: { studentId: student.id } });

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
}

async function transition(tx: Db, event: StageEvent, at: Date, settings: Settings): Promise<ApplyResult> {
  const { from, to } = TRANSITIONS[event.type];
  const studentId = event.studentId;

  // Step 3: lock the student row so two events for one student run one after the other.
  await tx.$queryRaw`SELECT id FROM "Student" WHERE id = ${studentId} FOR UPDATE`;
  const student = await tx.student.findUniqueOrThrow({ where: { id: studentId } });
  // Wrong stage for this event: the Event row stays for the audit trail, nothing else happens.
  if (student.stage !== from) return { duplicate: false, studentId, transitioned: false };

  // Step 4: move the stage and stop everything that belonged to the old one.
  await tx.student.update({ where: { id: studentId }, data: { stage: to, stageEnteredAt: at } });
  await tx.job.updateMany({ where: { studentId, status: "PENDING" }, data: { status: "CANCELLED" } });
  await tx.message.updateMany({
    where: { studentId, stage: from, status: "QUEUED" },
    data: { status: "CANCELLED" },
  });
  // The goal was met, so any escalation task closes itself.
  await tx.croTask.updateMany({
    where: { studentId, status: "OPEN" },
    data: { status: "DONE", closedAt: at },
  });

  // Step 5: set up the new stage.
  if (event.type === "FORM_SUBMITTED") {
    const { studentPhone, ...formData } = event.payload;
    await tx.student.update({
      where: { id: studentId },
      data: { studentPhone: studentPhone || null, formData },
    });
    // The parent link is single-use: it is spent in the same transaction as the event.
    await tx.link.update({
      where: { studentId_purpose: { studentId, purpose: "PARENT_FORM" } },
      data: { usedAt: at },
    });
    await tx.link.create({
      data: {
        studentId,
        purpose: "STUDENT_APP",
        expiresAt: new Date(at.getTime() + APP_LINK_DAYS * DAY_MS),
        createdAt: at,
      },
    });
    await scheduleFirstJob(tx, studentId, to, at, settings);
  }
  if (event.type === "FIRST_LOGIN") {
    // Pin the question tree that is published right now. A later publish
    // cannot contradict answers this student has already given.
    const tree = await tx.questionTree.findFirstOrThrow({
      where: { status: "PUBLISHED" },
      orderBy: { version: "desc" },
    });
    await tx.student.update({ where: { id: studentId }, data: { treeId: tree.id } });
  }
  if (event.type === "ONBOARDING_COMPLETED") {
    await scheduleStudyLogCheck(tx, studentId, at, settings);
  }
  return { duplicate: false, studentId, transitioned: true };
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
