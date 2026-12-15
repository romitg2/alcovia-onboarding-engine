// What each message template is for, and which {{variables}} it may use.
// Pure data: the config page shows it, and the server uses it to reject a typo like {{parentNmae}}.

export const VARIABLE_HELP: Record<string, string> = {
  parentName: "The parent's name",
  studentName: "The student's name",
  croName: "The assigned CRO's name",
  link: "The secure link for this step (parent form or student app)",
  reminderNumber: "Which reminder this is: 1, 2, 3...",
  stage: 'Where the student is stuck, in words, e.g. "waiting for the parent form"',
  context: "What was sent, on which channels, since when, and what failed",
};

type TemplateInfo = { title: string; sentTo: string; when: string; variables: string[] };

const PEOPLE = ["parentName", "studentName", "croName"];

export const TEMPLATE_INFO: Record<string, TemplateInfo> = {
  PARENT_FORM_LINK: {
    title: "Welcome: onboarding form link",
    sentTo: "Parent, by WhatsApp and email",
    when: "Right after payment or a trial grant (first message of the form stage).",
    variables: [...PEOPLE, "link"],
  },
  PARENT_FORM_REMINDER: {
    title: "Reminder: form not filled yet",
    sentTo: "Parent, by WhatsApp and email",
    when: "Every reminder interval while the parent has not submitted the form.",
    variables: [...PEOPLE, "link", "reminderNumber"],
  },
  CRO_NEW_STUDENT: {
    title: "CRO: new student assigned",
    sentTo: "CRO, by email",
    when: "When a student enters onboarding.",
    variables: PEOPLE,
  },
  CRO_REMINDER: {
    title: "CRO: family still has not responded",
    sentTo: "CRO, by email",
    when: "Alongside every reminder sent to the family, in both the form stage and the app stage.",
    variables: [...PEOPLE, "stage", "reminderNumber"],
  },
  APP_LINK_PARENT: {
    title: "App link for the parent",
    sentTo: "Parent, by WhatsApp and email",
    when: "As soon as the parent submits the form.",
    variables: [...PEOPLE, "link"],
  },
  APP_LINK_STUDENT: {
    title: "App link for the student",
    sentTo: "Student, by WhatsApp (only if the parent gave the student's number)",
    when: "As soon as the parent submits the form.",
    variables: [...PEOPLE, "link"],
  },
  APP_LINK_REMINDER_PARENT: {
    title: "Reminder to the parent: student has not logged in",
    sentTo: "Parent, by WhatsApp and email",
    when: "Every reminder interval until the student logs in to the app for the first time.",
    variables: [...PEOPLE, "link", "reminderNumber"],
  },
  APP_LINK_REMINDER_STUDENT: {
    title: "Reminder to the student: log in to the app",
    sentTo: "Student, by WhatsApp (only if we have the student's number)",
    when: "Every reminder interval until the student logs in to the app for the first time.",
    variables: [...PEOPLE, "link", "reminderNumber"],
  },
  CRO_ESCALATION: {
    title: "CRO: please call the family",
    sentTo: "CRO, by email",
    when: "Once, after the maximum number of reminders went unanswered. A call task is created with it.",
    variables: [...PEOPLE, "stage", "context"],
  },
  STUDY_LOG_NUDGE_STUDENT: {
    title: "Study log nudge for the student",
    sentTo: "Student, by WhatsApp",
    when: "At the daily check time, if an active student has not submitted today's study log.",
    variables: [...PEOPLE, "link"],
  },
  STUDY_LOG_NUDGE_PARENT: {
    title: "Study log nudge for the parent",
    sentTo: "Parent, by WhatsApp and email",
    when: "Some time after the student's nudge, if there is still no study log for the day.",
    variables: [...PEOPLE, "link"],
  },
};

// The {{names}} used in a text that this template does not support.
export function unknownVariables(templateKey: string, text: string): string[] {
  const allowed = TEMPLATE_INFO[templateKey]?.variables ?? Object.keys(VARIABLE_HELP);
  const used = [...text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((match) => match[1]);
  return [...new Set(used.filter((name) => !allowed.includes(name)))];
}
