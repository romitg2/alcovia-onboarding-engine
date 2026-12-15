import type { LinkPurpose } from "@prisma/client";
import { db } from "@/server/db";
import { applyEvent, type EntryEvent, type EntryPayload } from "@/server/engine/applyEvent";
import { tick } from "@/server/engine/tick";
import { signToken } from "@/server/links";
import { appRouter } from "@/server/routers";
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

export const HOUR = 60 * 60 * 1000;

// A payment event with sensible defaults. Override any field per test.
export function payment(id: string, overrides: Partial<EntryPayload> = {}): EntryEvent {
  return {
    type: "PAYMENT_SUCCEEDED",
    idempotencyKey: `razorpay:${id}`,
    payload: {
      studentName: "Meera Shah",
      parentName: "Anita Shah",
      parentPhone: "+919812345678",
      parentEmail: "anita@example.com",
      ...overrides,
    },
  };
}

// Enter one student through the real entry path and return the row.
export async function enterStudent(id = "pay_1", overrides: Partial<EntryPayload> = {}) {
  const result = await applyEvent(payment(id, overrides));
  if (result.duplicate) throw new Error("duplicate entry in test setup");
  return db.student.findUniqueOrThrow({ where: { id: result.studentId } });
}

// tRPC callers for tests: with and without the admin cookie.
export const adminCaller = () => appRouter.createCaller({ isAdmin: true, resHeaders: new Headers() });
export const publicCaller = () => appRouter.createCaller({ isAdmin: false, resHeaders: new Headers() });

// The signed token for a student's link, as it would appear in a message URL.
export async function tokenFor(studentId: string, purpose: LinkPurpose) {
  const link = await db.link.findUniqueOrThrow({ where: { studentId_purpose: { studentId, purpose } } });
  return signToken(link.id);
}

// A student who has logged in and is answering questions. Returns the app token.
export async function studentInOnboarding(id = "pay_1", overrides: Partial<EntryPayload> = {}) {
  const student = await enterStudent(id, overrides);
  await tick();
  await publicCaller().parentForm.submit({
    token: await tokenFor(student.id, "PARENT_FORM"),
    grade: "10",
    school: "DPS",
  });
  const token = await tokenFor(student.id, "STUDENT_APP");
  await publicCaller().studentApp.login({ token });
  return { student, token };
}
