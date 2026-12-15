import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { seed } from "../src/server/seed";

// Runs once before the browser tests: a clean, seeded test database with the
// app clock at 10:00 AM IST, so quiet hours never depend on when the tests run.
export default async function globalSetup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is not set");
  execSync("npx prisma migrate deploy", { env: { ...process.env, DATABASE_URL: url }, stdio: "inherit" });

  const db = new PrismaClient({ datasourceUrl: url });
  await db.$executeRawUnsafe(
    `TRUNCATE "Answer", "StudyLog", "CroTask", "Link", "Message", "Job", "Event", "Student", "QuestionTree", "Template", "Settings", "Cro" CASCADE`,
  );
  await seed(db);
  const tenAm = new Date("2026-12-15T10:00:00+05:30");
  await db.settings.update({
    where: { id: 1 },
    data: { clockOffsetMs: BigInt(tenAm.getTime() - Date.now()) },
  });
  await db.$disconnect();
}
