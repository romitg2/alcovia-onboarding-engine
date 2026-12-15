import type { Channel, Cro, Prisma, Recipient, Stage, Student } from "@prisma/client";
import type { Db } from "../db";
import { linkUrl } from "../links";

type Planned = { recipient: Recipient; channel: Channel; toAddress: string; templateKey: string };

export const STAGE_LABEL: Record<Stage, string> = {
  AWAITING_PARENT_FORM: "waiting for the parent form",
  AWAITING_FIRST_LOGIN: "waiting for the first app login",
  ONBOARDING_QUESTIONS: "answering onboarding questions",
  ACTIVE: "active",
};

// Who gets what for a stage and sequence. Sequence 0 is the first message, 1+ are reminders.
// A contact already known to be invalid is skipped: sending again would only fail again.
export function planMessages(student: Student & { cro: Cro }, stage: Stage, sequence: number): Planned[] {
  const first = sequence === 0;
  const plan: Planned[] = [];
  const parent = (templateKey: string) => {
    if (!student.phoneInvalid) {
      plan.push({ recipient: "PARENT", channel: "WHATSAPP", toAddress: student.parentPhone, templateKey });
    }
    if (!student.emailInvalid) {
      plan.push({ recipient: "PARENT", channel: "EMAIL", toAddress: student.parentEmail, templateKey });
    }
  };
  const cro = (templateKey: string) => {
    plan.push({ recipient: "CRO", channel: "EMAIL", toAddress: student.cro.email, templateKey });
  };

  if (stage === "AWAITING_PARENT_FORM") {
    parent(first ? "PARENT_FORM_LINK" : "PARENT_FORM_REMINDER");
    cro(first ? "CRO_NEW_STUDENT" : "CRO_REMINDER");
  }
  if (stage === "AWAITING_FIRST_LOGIN") {
    parent(first ? "APP_LINK_PARENT" : "APP_LINK_REMINDER_PARENT");
    if (student.studentPhone) {
      plan.push({
        recipient: "STUDENT",
        channel: "WHATSAPP",
        toAddress: student.studentPhone,
        templateKey: first ? "APP_LINK_STUDENT" : "APP_LINK_REMINDER_STUDENT",
      });
    }
    if (!first) cro("CRO_REMINDER");
  }
  return plan;
}

// Replace every {{name}} with its value. An unknown name becomes an empty string.
export function render(text: string, vars: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => vars[name] ?? "");
}

// Turn a plan into Message rows, ready to insert. The body is rendered now,
// so the outbox shows exactly what was (or would have been) sent.
export async function buildMessages(
  tx: Db,
  input: {
    student: Student & { cro: Cro };
    stage: Stage;
    sequence: number;
    jobId: string | null;
    at: Date;
    plan: Planned[];
    keyPrefix: string; // "{studentId}:{stage}:{sequence}" or "manual:{eventId}"
    manual?: boolean;
    extraVars?: Record<string, string>;
  },
): Promise<Prisma.MessageCreateManyInput[]> {
  const { student, stage, plan, at } = input;
  const purpose = stage === "AWAITING_PARENT_FORM" ? "PARENT_FORM" : "STUDENT_APP";
  const link = await tx.link.findUnique({
    where: { studentId_purpose: { studentId: student.id, purpose } },
  });
  const templates = await tx.template.findMany({
    where: { key: { in: plan.map((p) => p.templateKey) } },
  });
  const vars = {
    parentName: student.parentName,
    studentName: student.name,
    croName: student.cro.name,
    link: link ? linkUrl(link) : "",
    reminderNumber: String(input.sequence),
    stage: STAGE_LABEL[stage],
    ...input.extraVars,
  };

  return plan.map((p) => {
    const template = templates.find((t) => t.key === p.templateKey);
    if (!template) throw new Error(`Template ${p.templateKey} is missing`);
    const body = render(template.body, vars);
    const subject = template.subject ? render(template.subject, vars) : null;
    return {
      studentId: student.id,
      jobId: input.jobId,
      stage,
      recipient: p.recipient,
      channel: p.channel,
      toAddress: p.toAddress,
      templateKey: p.templateKey,
      // An email carries its subject as the first line of the stored body.
      body: p.channel === "EMAIL" && subject ? `${subject}\n\n${body}` : body,
      dedupeKey: `${input.keyPrefix}:${p.recipient}:${p.channel}`,
      nextAttemptAt: at,
      manual: input.manual ?? false,
      createdAt: at,
    };
  });
}
