import { db } from "@/server/db";
import { seed } from "@/server/seed";

// Empty every table, then put back the seed rows (settings, CROs, templates, tree).
export async function resetDb() {
  await db.$executeRawUnsafe(
    `TRUNCATE "Answer", "StudyLog", "CroTask", "Link", "Message", "Job", "Event", "Student", "QuestionTree", "Template", "Settings", "Cro" CASCADE`,
  );
  await seed(db);
}

// Set the app clock to an exact moment by writing the offset.
export async function setNow(date: Date) {
  await db.settings.update({
    where: { id: 1 },
    data: { clockOffsetMs: BigInt(date.getTime() - Date.now()) },
  });
}

// An IST wall-clock time as a Date, e.g. ist("2026-12-15 18:00").
export function ist(text: string): Date {
  return new Date(text.replace(" ", "T") + ":00+05:30");
}
