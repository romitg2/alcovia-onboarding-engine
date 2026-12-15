import { getSettings } from "./clock";
import { db } from "./db";
import { planMessages } from "./engine/messages";

// The outbox: every message written so far, plus the messages the pending jobs WILL write.
//
// A reminder only becomes a Message row when its job comes due (that is what lets a late
// template edit or a corrected phone number still apply). So the scheduled rows here are
// a preview built from the same planMessages() the scheduler uses, with status SCHEDULED.
export async function loadOutbox() {
  const settings = await getSettings();
  const messages = await db.message.findMany({
    orderBy: { createdAt: "desc" },
    take: 300,
    include: { student: { select: { id: true, name: true } } },
  });
  const jobs = await db.job.findMany({
    where: { status: "PENDING" },
    orderBy: { dueAt: "asc" },
    take: 100,
    include: { student: { include: { cro: true } } },
  });

  const scheduled = jobs.flatMap((job) => {
    const student = job.student;
    const parent = (templateKey: string) => [
      { recipient: "PARENT" as const, channel: "WHATSAPP" as const, toAddress: student.parentPhone, templateKey },
      { recipient: "PARENT" as const, channel: "EMAIL" as const, toAddress: student.parentEmail, templateKey },
    ];
    let plan;
    let note;
    if (job.kind === "STUDY_LOG_CHECK") {
      note = "Scheduled. Only sent if that day's study log is still missing when this comes due.";
      const toStudent = student.studentPhone
        ? [{ recipient: "STUDENT" as const, channel: "WHATSAPP" as const, toAddress: student.studentPhone, templateKey: "STUDY_LOG_NUDGE_STUDENT" }]
        : [];
      plan = job.sequence === 0 ? toStudent : parent("STUDY_LOG_NUDGE_PARENT");
    } else if (job.sequence > settings.maxReminders) {
      note = "Scheduled. If the family has still not responded, reminders stop here and the CRO gets a call task.";
      plan = [{ recipient: "CRO" as const, channel: "EMAIL" as const, toAddress: student.cro.email, templateKey: "CRO_ESCALATION" }];
    } else {
      note = "Scheduled. Only sent if the student is still in this stage when this comes due.";
      plan = planMessages(student, job.stage, job.sequence);
    }
    if (student.paused) note += " The student is paused, so it will wait until resumed.";

    return plan.map((p) => ({
      id: `scheduled:${job.id}:${p.recipient}:${p.channel}`,
      studentId: student.id,
      jobId: job.id,
      stage: job.stage,
      recipient: p.recipient,
      channel: p.channel,
      toAddress: p.toAddress,
      templateKey: p.templateKey,
      body: `${note} The text is written from the template at that moment.`,
      dedupeKey: `${job.dedupeKey}:${p.recipient}:${p.channel}`,
      status: "SCHEDULED",
      attempts: 0,
      nextAttemptAt: job.dueAt,
      lastError: null,
      providerId: null,
      fallbackOfId: null,
      manual: false,
      createdAt: job.dueAt,
      sentAt: null,
      student: { id: student.id, name: student.name },
    }));
  });

  // Upcoming first (soonest on top), then history, newest first.
  return [...scheduled, ...messages.map((m) => ({ ...m, status: m.status as string }))];
}
