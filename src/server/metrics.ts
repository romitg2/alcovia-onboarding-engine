import type { Stage } from "@prisma/client";
import { getSettings } from "./clock";
import { db } from "./db";

// The numbers that say whether onboarding is working. Everything is computed
// from the same tables the engine runs on, so there is nothing to keep in sync.

type Timing = { count: number; medianMinutes: number | null; p90Minutes: number | null };

function timing(minutes: number[]): Timing {
  if (minutes.length === 0) return { count: 0, medianMinutes: null, p90Minutes: null };
  const sorted = [...minutes].sort((a, b) => a - b);
  const at = (share: number) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]);
  return { count: sorted.length, medianMinutes: at(0.5), p90Minutes: at(0.9) };
}

const share = (part: number, whole: number) => (whole === 0 ? null : part / whole);

export async function computeMetrics() {
  const settings = await getSettings();
  const students = await db.student.findMany({ include: { events: true } });
  const eventAt = (s: (typeof students)[number], type: string) =>
    s.events.find((e) => e.type === type)?.createdAt ?? null;
  const minutesBetween = (from: Date, to: Date) => (to.getTime() - from.getTime()) / 60000;

  // 1. Speed: how long each handover takes.
  const paymentToForm: number[] = [];
  const formToLogin: number[] = [];
  for (const s of students) {
    const form = eventAt(s, "FORM_SUBMITTED");
    const login = eventAt(s, "FIRST_LOGIN");
    if (form) paymentToForm.push(minutesBetween(s.createdAt, form));
    if (form && login) formToLogin.push(minutesBetween(form, login));
  }

  // 2. Zero-touch: reached ACTIVE without a single admin override.
  const active = students.filter((s) => s.stage === "ACTIVE");
  const zeroTouch = active.filter((s) => !s.events.some((e) => e.type.startsWith("ADMIN_")));

  // 3. Reminders needed and escalations, per stage. Shows whether "every 4 hours, 6 times" is right.
  const reminderJobs = await db.job.findMany({
    where: { kind: "REMINDER", status: "DONE", sequence: { gte: 1, lte: settings.maxReminders } },
    select: { studentId: true, stage: true },
  });
  const tasks = await db.croTask.findMany();
  const perStage = (stage: Stage, taskKind: string, nextEvent: string) => {
    // Everyone enters the form stage. Only those whose form arrived enter the app stage.
    const entered = students.filter((s) => stage === "AWAITING_PARENT_FORM" || eventAt(s, "FORM_SUBMITTED"));
    const buckets = { none: 0, oneToThree: 0, fourOrMore: 0 };
    for (const s of entered) {
      const reminders = reminderJobs.filter((j) => j.studentId === s.id && j.stage === stage).length;
      if (reminders === 0) buckets.none++;
      else if (reminders <= 3) buckets.oneToThree++;
      else buckets.fourOrMore++;
    }
    const escalated = tasks.filter((t) => t.kind === taskKind);
    // "Converted" = the family did the thing after the task was created, i.e. the call worked.
    const converted = escalated.filter((t) => {
      const student = students.find((s) => s.id === t.studentId);
      const done = student && eventAt(student, nextEvent);
      return done && done > t.createdAt;
    });
    return {
      entered: entered.length,
      reminders: buckets,
      escalated: escalated.length,
      escalationRate: share(escalated.length, entered.length),
      convertedAfterEscalation: converted.length,
    };
  };

  // 4. Delivery: failures and fallbacks per channel, and the number that must stay zero.
  const messages = await db.message.findMany({
    select: { studentId: true, stage: true, jobId: true, recipient: true, channel: true, status: true, fallbackOfId: true, manual: true },
  });
  const channel = (name: string) => {
    const finished = messages.filter((m) => m.channel === name && (m.status === "SENT" || m.status === "FAILED"));
    const failed = finished.filter((m) => m.status === "FAILED").length;
    return { finished: finished.length, failed, failureRate: share(failed, finished.length) };
  };
  const whatsapp = channel("WHATSAPP");
  const fallbacks = messages.filter((m) => m.fallbackOfId !== null).length;

  // A duplicate = two scheduled messages for the same student, stage, job, recipient and channel.
  const seen = new Set<string>();
  let duplicateSends = 0;
  for (const m of messages.filter((m) => !m.manual)) {
    const shape = `${m.studentId}|${m.stage}|${m.jobId}|${m.recipient}|${m.channel}`;
    if (seen.has(shape)) duplicateSends++;
    seen.add(shape);
  }

  return {
    students: students.length,
    active: active.length,
    paymentToForm: timing(paymentToForm),
    formToLogin: timing(formToLogin),
    zeroTouch: { count: zeroTouch.length, share: share(zeroTouch.length, active.length) },
    formStage: perStage("AWAITING_PARENT_FORM", "CALL_PARENT", "FORM_SUBMITTED"),
    appStage: perStage("AWAITING_FIRST_LOGIN", "CALL_ABOUT_APP", "FIRST_LOGIN"),
    channels: { WHATSAPP: whatsapp, SMS: channel("SMS"), EMAIL: channel("EMAIL") },
    fallbacks: { count: fallbacks, rate: share(fallbacks, whatsapp.finished) },
    duplicateSends,
  };
}
