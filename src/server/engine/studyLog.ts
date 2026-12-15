import type { Cro, Job, Settings, Student } from "@prisma/client";
import { DateTime } from "luxon";
import { getSettings, nowFrom } from "../clock";
import { db, type Db } from "../db";
import { buildMessages } from "./messages";
import { nextAllowedTime } from "./quietHours";

// Stage 6, one example: the daily study log nudge. Student first, then the parent.

// The IST calendar date of a moment, e.g. "2026-12-15".
export function localDate(at: Date, settings: Settings): string {
  return DateTime.fromJSDate(at, { zone: settings.timezone }).toISODate()!;
}

// Schedule the next daily check: today at studyLogCheckTime if that is still ahead, else tomorrow.
// It is counted from now, so a big clock jump produces one check, not a backlog.
export async function scheduleStudyLogCheck(tx: Db, studentId: string, at: Date, settings: Settings) {
  const [hour, minute] = settings.studyLogCheckTime.split(":").map(Number);
  const local = DateTime.fromJSDate(at, { zone: settings.timezone });
  let due = local.set({ hour, minute, second: 0, millisecond: 0 });
  if (due <= local) due = due.plus({ days: 1 });

  await tx.job.createMany({
    data: [
      {
        studentId,
        kind: "STUDY_LOG_CHECK",
        stage: "ACTIVE",
        sequence: 0,
        dueAt: due.toJSDate(),
        dedupeKey: `${studentId}:studylog:${due.toISODate()}:0`,
        createdAt: at,
      },
    ],
    skipDuplicates: true,
  });
}

// Called by runDueJobs for a STUDY_LOG_CHECK job, inside the job's transaction.
// Step 0 nudges the student and schedules step 1. Step 1 nudges the parent.
export async function runStudyLogCheck(tx: Db, job: Job, student: Student & { cro: Cro }, at: Date, settings: Settings) {
  // The day this check is for is part of the key: "{studentId}:studylog:{date}:{step}".
  const date = job.dedupeKey.split(":")[2];
  const logged = await tx.studyLog.findUnique({
    where: { studentId_logDate: { studentId: student.id, logDate: date } },
  });

  // Every step 0 also schedules the next day's check, whether or not there was a log.
  if (job.sequence === 0) await scheduleStudyLogCheck(tx, student.id, at, settings);
  if (logged) return;

  const plan =
    job.sequence === 0
      ? student.studentPhone
        ? [
            {
              recipient: "STUDENT" as const,
              channel: "WHATSAPP" as const,
              toAddress: student.studentPhone,
              templateKey: "STUDY_LOG_NUDGE_STUDENT",
            },
          ]
        : []
      : [
          {
            recipient: "PARENT" as const,
            channel: "WHATSAPP" as const,
            toAddress: student.parentPhone,
            templateKey: "STUDY_LOG_NUDGE_PARENT",
          },
          {
            recipient: "PARENT" as const,
            channel: "EMAIL" as const,
            toAddress: student.parentEmail,
            templateKey: "STUDY_LOG_NUDGE_PARENT",
          },
        ];
  const messages = await buildMessages(tx, {
    student,
    stage: "ACTIVE",
    sequence: job.sequence,
    jobId: job.id,
    at,
    plan,
    keyPrefix: job.dedupeKey,
  });
  await tx.message.createMany({ data: messages, skipDuplicates: true });

  // Give the student some time, then check again and tell the parent.
  if (job.sequence === 0) {
    const due = new Date(at.getTime() + settings.parentNudgeDelayMinutes * 60 * 1000);
    await tx.job.createMany({
      data: [
        {
          studentId: student.id,
          kind: "STUDY_LOG_CHECK",
          stage: "ACTIVE",
          sequence: 1,
          dueAt: nextAllowedTime(due, settings),
          dedupeKey: `${student.id}:studylog:${date}:1`,
          createdAt: at,
        },
      ],
      skipDuplicates: true,
    });
  }
}

// The mock app's "submit today's study log" button. One log per student per day.
export async function submitStudyLog(studentId: string): Promise<{ logDate: string }> {
  return db.$transaction(async (tx) => {
    const settings = await getSettings(tx);
    const at = nowFrom(settings);
    const logDate = localDate(at, settings);
    await tx.studyLog.createMany({ data: [{ studentId, logDate, createdAt: at }], skipDuplicates: true });
    await tx.event.createMany({
      data: [
        {
          studentId,
          type: "STUDY_LOG_SUBMITTED",
          idempotencyKey: `${studentId}:STUDY_LOG_SUBMITTED:${logDate}`,
          payload: { logDate },
          createdAt: at,
        },
      ],
      skipDuplicates: true,
    });
    return { logDate };
  });
}
