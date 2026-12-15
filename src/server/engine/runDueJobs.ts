import type { Cro, Job, Settings, Student } from "@prisma/client";
import { DateTime } from "luxon";
import { getSettings, nowFrom } from "../clock";
import { db, type Db } from "../db";
import { buildMessages, planMessages } from "./messages";
import { isInsideWindow, nextAllowedTime } from "./quietHours";
import { runStudyLogCheck } from "./studyLog";

// Decides what to send. It only writes to Postgres, never calls a channel.
// Returns how many jobs were handled.
export async function runDueJobs(): Promise<number> {
  let handled = 0;
  while (await runOneJob()) handled++;
  return handled;
}

// One job, one transaction. A crash rolls the whole job back and it runs again later.
async function runOneJob(): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const settings = await getSettings(tx);
    const at = nowFrom(settings);

    // Step 1: claim one due job. SKIP LOCKED lets several workers run side by side
    // without ever taking the same job. Paused students are skipped, so their jobs wait.
    const claimed = await tx.$queryRaw<{ id: string }[]>`
      SELECT j.id FROM "Job" j
      JOIN "Student" s ON s.id = j."studentId"
      WHERE j.status = 'PENDING'
        AND j."dueAt" <= ${at.toISOString()}::timestamp
        AND s.paused = false
      ORDER BY j."dueAt"
      LIMIT 1
      FOR UPDATE OF j SKIP LOCKED`;
    if (claimed.length === 0) return false;

    const job = await tx.job.findUniqueOrThrow({ where: { id: claimed[0].id } });
    const student = await tx.student.findUniqueOrThrow({
      where: { id: job.studentId },
      include: { cro: true },
    });

    // Step 2: the student has moved on, so this job is stale.
    if (student.stage !== job.stage) {
      await tx.job.update({ where: { id: job.id }, data: { status: "CANCELLED", ranAt: at } });
      return true;
    }

    // Step 3: quiet hours, checked again with fresh settings. Move the job, send nothing.
    if (!isInsideWindow(at, settings)) {
      await tx.job.update({ where: { id: job.id }, data: { dueAt: nextAllowedTime(at, settings) } });
      return true;
    }

    // Stage 6: the daily study log check has its own steps.
    if (job.kind === "STUDY_LOG_CHECK") {
      await runStudyLogCheck(tx, job, student, at, settings);
      await tx.job.update({ where: { id: job.id }, data: { status: "DONE", ranAt: at } });
      return true;
    }

    // Step 4: every reminder was ignored. Stop texting and hand over to a human.
    if (job.sequence > settings.maxReminders) {
      await escalate(tx, job, student, at, settings, "IGNORED");
      await tx.job.update({ where: { id: job.id }, data: { status: "DONE", ranAt: at } });
      return true;
    }

    // Step 5: queue this round's messages and schedule the next reminder.
    const keyPrefix = `${student.id}:${job.stage}:${job.sequence}`;
    const plan = planMessages(student, job.stage, job.sequence);

    // Smart escalation: if no contact for the parent works (number invalid AND email bounced),
    // more reminders cannot help. Raise the CRO task now instead of after two silent days.
    // The schedule carries on, so reminders flow again as soon as an admin fixes a contact.
    if (!plan.some((p) => p.recipient === "PARENT")) {
      await escalate(tx, job, student, at, settings, "UNREACHABLE");
    }
    const messages = await buildMessages(tx, {
      student,
      stage: job.stage,
      sequence: job.sequence,
      jobId: job.id,
      at,
      plan,
      keyPrefix,
    });
    await tx.message.createMany({ data: messages, skipDuplicates: true });

    const nextDue = new Date(at.getTime() + settings.reminderIntervalMinutes * 60 * 1000);
    await tx.job.createMany({
      data: [
        {
          studentId: student.id,
          kind: "REMINDER",
          stage: job.stage,
          sequence: job.sequence + 1,
          dueAt: nextAllowedTime(nextDue, settings),
          dedupeKey: `${student.id}:${job.stage}:${job.sequence + 1}`,
          createdAt: at,
        },
      ],
      skipDuplicates: true,
    });
    await tx.job.update({ where: { id: job.id }, data: { status: "DONE", ranAt: at } });
    return true;
  });
}

// Create a task for the CRO, with enough context to act on it.
//   IGNORED: every reminder went unanswered. Also emails the CRO.
//   UNREACHABLE: no working contact for the parent. The task alone is enough: the CRO
//   already gets this round's reminder email, and the task shows in Needs attention.
async function escalate(
  tx: Db,
  job: Job,
  student: Student & { cro: Cro },
  at: Date,
  settings: Settings,
  reason: "IGNORED" | "UNREACHABLE",
) {
  const kind = job.stage === "AWAITING_PARENT_FORM" ? "CALL_PARENT" : "CALL_ABOUT_APP";
  const sent = await tx.message.findMany({
    where: { studentId: student.id, stage: job.stage, recipient: { not: "CRO" } },
  });
  const channels = [...new Set(sent.map((m) => m.channel))].join(", ") || "no channel";
  const failed = sent.filter((m) => m.status === "FAILED").length;
  const since = DateTime.fromJSDate(student.stageEnteredAt, { zone: settings.timezone }).toFormat(
    "d LLL, h:mm a",
  );
  const parent = `Parent: ${student.parentName}, ${student.parentPhone}, ${student.parentEmail}.`;
  const context =
    reason === "UNREACHABLE"
      ? `No working contact for the parent: the phone number is invalid and the email bounced, so reminders ` +
        `cannot reach them. Find the right details and update them on the student page. ${parent}`
      : `${sent.length} messages (1 first message + ${settings.maxReminders} reminders) went out on ${channels} ` +
        `since ${since} with no response. ${failed} failed to send. ${parent}`;

  await tx.croTask.createMany({
    data: [
      {
        studentId: student.id,
        croId: student.croId,
        kind,
        context,
        dedupeKey: `${student.id}:${job.stage}:${kind}`,
        createdAt: at,
      },
    ],
    skipDuplicates: true,
  });
  if (reason === "UNREACHABLE") return;

  const messages = await buildMessages(tx, {
    student,
    stage: job.stage,
    sequence: job.sequence,
    jobId: job.id,
    at,
    plan: [{ recipient: "CRO", channel: "EMAIL", toAddress: student.cro.email, templateKey: "CRO_ESCALATION" }],
    keyPrefix: `${student.id}:${job.stage}:${job.sequence}`,
    extraVars: { context },
  });
  await tx.message.createMany({ data: messages, skipDuplicates: true });
}
