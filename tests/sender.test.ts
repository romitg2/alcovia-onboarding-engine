import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { adapters } from "@/server/channels";
import { db } from "@/server/db";
import { runDueJobs } from "@/server/engine/runDueJobs";
import { sendQueuedMessages } from "@/server/engine/sendQueuedMessages";
import { tick } from "@/server/engine/tick";
import { enterStudent, ist, resetDb, setNow } from "./helpers";

const MINUTE = 60 * 1000;
const start = ist("2026-12-15 10:00");
const after = (minutes: number) => new Date(start.getTime() + minutes * MINUTE);

beforeEach(async () => {
  await resetDb();
  await setNow(start);
});
afterEach(() => vi.restoreAllMocks());

const whatsappRow = () => db.message.findFirstOrThrow({ where: { channel: "WHATSAPP" } });

test("success gives SENT", async () => {
  await enterStudent();
  await runDueJobs();
  expect(await sendQueuedMessages()).toBe(3);

  const messages = await db.message.findMany();
  expect(messages.map((m) => m.status)).toEqual(["SENT", "SENT", "SENT"]);
  expect(messages.every((m) => m.attempts === 1 && m.sentAt && m.providerId)).toBe(true);
  // Nothing left to send.
  expect(await sendQueuedMessages()).toBe(0);
});

test("a temporary failure requeues with waits of 1, 5, then 15 minutes", async () => {
  await db.settings.update({ where: { id: 1 }, data: { sendMaxAttempts: 4 } });
  await enterStudent("pay_1", { parentPhone: "+919811111111" });
  await runDueJobs();

  const waits: number[] = [];
  let clock = start;
  for (let attempt = 1; attempt <= 3; attempt++) {
    await sendQueuedMessages();
    const row = await whatsappRow();
    expect(row.status).toBe("QUEUED");
    expect(row.attempts).toBe(attempt);
    expect(row.lastError).toBe("WhatsApp provider timeout");
    waits.push(Math.round((row.nextAttemptAt.getTime() - clock.getTime()) / MINUTE));
    // Not due yet: sending again right now does nothing.
    expect(await sendQueuedMessages()).toBe(0);
    clock = new Date(row.nextAttemptAt.getTime() + 1000);
    await setNow(clock);
  }
  expect(waits).toEqual([1, 5, 15]);
});

test("after 3 attempts: FAILED plus one SMS fallback row that is SENT", async () => {
  const student = await enterStudent("pay_1", { parentPhone: "+919811111111" });
  await runDueJobs();
  await sendQueuedMessages();
  await setNow(after(2));
  await sendQueuedMessages();
  await setNow(after(8));
  await sendQueuedMessages();

  const failed = await whatsappRow();
  expect(failed.status).toBe("FAILED");
  expect(failed.attempts).toBe(3);

  const fallbacks = await db.message.findMany({ where: { channel: "SMS" } });
  expect(fallbacks).toHaveLength(1);
  expect(fallbacks[0].fallbackOfId).toBe(failed.id);
  expect(fallbacks[0].dedupeKey).toBe(`${student.id}:AWAITING_PARENT_FORM:0:PARENT:SMS`);
  expect(fallbacks[0].body).toBe(failed.body);
  expect(fallbacks[0].status).toBe("SENT");
  // The number itself is fine, only WhatsApp failed.
  expect((await db.student.findFirstOrThrow()).phoneInvalid).toBe(false);
});

test("invalid number: FAILED, phoneInvalid set, no fallback", async () => {
  await enterStudent("pay_1", { parentPhone: "+919800000000" });
  await tick();
  const row = await whatsappRow();
  expect(row.status).toBe("FAILED");
  expect(row.attempts).toBe(1);
  expect(row.lastError).toBe("invalid number");
  expect(await db.message.count({ where: { channel: "SMS" } })).toBe(0);
  expect((await db.student.findFirstOrThrow()).phoneInvalid).toBe(true);
});

test("a bounce sets emailInvalid", async () => {
  await enterStudent("pay_1", { parentEmail: "bounce@example.com" });
  await tick();
  const row = await db.message.findFirstOrThrow({ where: { recipient: "PARENT", channel: "EMAIL" } });
  expect(row.status).toBe("FAILED");
  expect(row.lastError).toBe("bounced");
  const student = await db.student.findFirstOrThrow();
  expect(student.emailInvalid).toBe(true);
  expect(student.phoneInvalid).toBe(false);
});

test("a message stuck in SENDING for over 2 minutes is retried", async () => {
  await enterStudent();
  await runDueJobs();
  // Simulate a worker that died right after claiming.
  await db.message.updateMany({ data: { status: "SENDING", lockedAt: start, attempts: 1 } });

  await setNow(after(1));
  expect(await sendQueuedMessages()).toBe(0); // only 1 minute: maybe still in flight

  await setNow(after(3));
  expect(await sendQueuedMessages()).toBe(3);
  const messages = await db.message.findMany();
  expect(messages.every((m) => m.status === "SENT" && m.attempts === 2)).toBe(true);
});

test("a message due at 9:00 PM waits until 8:00 AM", async () => {
  await enterStudent();
  await runDueJobs();
  await setNow(ist("2026-12-15 21:00"));
  expect(await sendQueuedMessages()).toBe(0);

  const held = await db.message.findMany();
  expect(held.every((m) => m.status === "QUEUED")).toBe(true);
  expect(held.every((m) => m.nextAttemptAt.getTime() === ist("2026-12-16 08:00").getTime())).toBe(true);

  await setNow(ist("2026-12-16 07:59"));
  expect(await sendQueuedMessages()).toBe(0);
  await setNow(ist("2026-12-16 08:00"));
  expect(await sendQueuedMessages()).toBe(3);
});

test("a queued message for a stage the student has left is cancelled", async () => {
  const student = await enterStudent();
  await runDueJobs();
  // Test setup only: move the stage by hand.
  await db.student.update({ where: { id: student.id }, data: { stage: "AWAITING_FIRST_LOGIN" } });
  expect(await sendQueuedMessages()).toBe(0);
  expect((await db.message.findMany()).every((m) => m.status === "CANCELLED")).toBe(true);
});

test("two concurrent tick() calls invoke the adapter once per message", async () => {
  const keys: string[] = [];
  for (const adapter of Object.values(adapters)) {
    const real = adapter.send;
    vi.spyOn(adapter, "send").mockImplementation(async (input) => {
      keys.push(input.key);
      await new Promise((resolve) => setTimeout(resolve, 20)); // keep both ticks overlapping
      return real(input);
    });
  }
  for (let i = 0; i < 5; i++) await enterStudent(`pay_${i}`);

  await Promise.all([tick(), tick()]);

  expect(keys).toHaveLength(15);
  expect(new Set(keys).size).toBe(15);
  expect(await db.message.count({ where: { status: "SENT" } })).toBe(15);
});

test("tick() twice in a row sends nothing twice", async () => {
  await enterStudent();
  expect(await tick()).toEqual({ jobs: 1, sends: 3 });
  expect(await tick()).toEqual({ jobs: 0, sends: 0 });
  expect(await db.message.count()).toBe(3);
});
