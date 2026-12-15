import type { Prisma } from "@prisma/client";
import { now } from "./clock";
import type { Db } from "./db";

export const CROS = [
  { id: "cro_asha", name: "Asha Verma", email: "asha@alcovia.test", phone: "+919800000001" },
  { id: "cro_rahul", name: "Rahul Nair", email: "rahul@alcovia.test", phone: "+919800000002" },
];

// Variables: {{parentName}} {{studentName}} {{croName}} {{link}} {{reminderNumber}} {{stage}} {{context}}
export const TEMPLATES = [
  {
    key: "PARENT_FORM_LINK",
    subject: "Welcome to Alcovia: one short form to start",
    body: "Hi {{parentName}}, welcome to Alcovia! Please fill this short form so {{studentName}} can get started: {{link}}",
  },
  {
    key: "PARENT_FORM_REMINDER",
    subject: "Reminder: {{studentName}}'s Alcovia form is waiting",
    body: "Hi {{parentName}}, a reminder to fill the Alcovia form for {{studentName}}: {{link}}",
  },
  {
    key: "CRO_NEW_STUDENT",
    subject: "New student assigned: {{studentName}}",
    body: "Hi {{croName}}, {{studentName}} (parent: {{parentName}}) has joined and is assigned to you. The parent form link has been sent.",
  },
  {
    key: "CRO_REMINDER",
    subject: "Still waiting: {{studentName}}",
    body: "Hi {{croName}}, {{studentName}} is still in {{stage}}. Reminder {{reminderNumber}} has been sent to the family.",
  },
  {
    key: "APP_LINK_PARENT",
    subject: "{{studentName}}'s Alcovia app is ready",
    body: "Hi {{parentName}}, thank you! {{studentName}} can now open the Alcovia app and log in here: {{link}}",
  },
  {
    key: "APP_LINK_STUDENT",
    subject: null,
    body: "Hi {{studentName}}, your Alcovia app is ready. Log in here: {{link}}",
  },
  {
    key: "APP_LINK_REMINDER_PARENT",
    subject: "Reminder: {{studentName}} has not logged in yet",
    body: "Hi {{parentName}}, {{studentName}} has not logged in to the Alcovia app yet. Here is the link: {{link}}",
  },
  {
    key: "APP_LINK_REMINDER_STUDENT",
    subject: null,
    body: "Hi {{studentName}}, your Alcovia app is waiting. Log in here: {{link}}",
  },
  {
    key: "CRO_ESCALATION",
    subject: "Please call: {{studentName}}'s family is not responding",
    body: "Hi {{croName}}, messages are not working for {{studentName}}. Please call {{parentName}}. {{context}}",
  },
  {
    key: "STUDY_LOG_NUDGE_STUDENT",
    subject: null,
    body: "Hi {{studentName}}, you have not filled today's study log yet. It takes a minute: {{link}}",
  },
  {
    key: "STUDY_LOG_NUDGE_PARENT",
    subject: "{{studentName}} has not filled today's study log",
    body: "Hi {{parentName}}, {{studentName}} has not filled today's study log on Alcovia. A gentle reminder from you would help.",
  },
];

export const SEED_TREE = {
  questions: [
    { id: "grade", text: "Which class are you in?", options: ["8", "9", "10", "11", "12"] },
    { id: "exam_prep", text: "Are you preparing for a competitive exam?", options: ["yes", "no"] },
    {
      id: "which_exam",
      text: "Which exam?",
      options: ["JEE", "NEET", "CLAT", "Other"],
      showIf: { all: [{ q: "exam_prep", op: "eq", value: "yes" }] },
    },
    {
      id: "business_interest",
      text: "Do you want to start a business?",
      options: ["yes", "no", "not sure"],
    },
  ],
  content: [
    {
      id: "exam_planner",
      title: "Your exam study planner",
      showIf: { all: [{ q: "exam_prep", op: "eq", value: "yes" }] },
    },
  ],
};

// Safe to run any number of times: it never overwrites rows an admin has edited.
export async function seed(db: Db): Promise<void> {
  await db.settings.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });
  for (const cro of CROS) {
    await db.cro.upsert({ where: { id: cro.id }, update: {}, create: cro });
  }
  for (const template of TEMPLATES) {
    await db.template.upsert({ where: { key: template.key }, update: {}, create: template });
  }
  if ((await db.questionTree.count()) === 0) {
    await db.questionTree.create({
      data: {
        version: 1,
        status: "PUBLISHED",
        definition: SEED_TREE as Prisma.InputJsonValue,
        publishedAt: await now(db),
      },
    });
  }
}
