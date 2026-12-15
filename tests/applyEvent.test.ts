import { beforeEach, expect, test } from "vitest";
import { db } from "@/server/db";
import { applyEvent } from "@/server/engine/applyEvent";
import { ist, payment, resetDb, setNow } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await setNow(ist("2026-12-15 10:00"));
});

test("an entry event creates the student, the parent link and job 0", async () => {
  const result = await applyEvent(payment("pay_1"));
  expect(result.duplicate).toBe(false);

  const student = await db.student.findFirstOrThrow();
  expect(student.stage).toBe("AWAITING_PARENT_FORM");
  expect(student.source).toBe("PAYMENT");

  const link = await db.link.findFirstOrThrow();
  expect(link.purpose).toBe("PARENT_FORM");
  expect(link.expiresAt.getTime() - student.createdAt.getTime()).toBe(7 * 24 * 60 * 60 * 1000);

  const job = await db.job.findFirstOrThrow();
  expect(job.dedupeKey).toBe(`${student.id}:AWAITING_PARENT_FORM:0`);
  expect(job.status).toBe("PENDING");
  // 10:00 AM is inside the window, so the job is due right away.
  expect(job.dueAt).toEqual(student.createdAt);

  const event = await db.event.findFirstOrThrow();
  expect(event.studentId).toBe(student.id);
  expect(event.idempotencyKey).toBe("razorpay:pay_1");
});

test("the same key twice gives one student, one link, one job", async () => {
  const first = await applyEvent(payment("pay_1"));
  const second = await applyEvent(payment("pay_1"));
  expect(first.duplicate).toBe(false);
  expect(second).toEqual({ duplicate: true });
  expect(await db.student.count()).toBe(1);
  expect(await db.link.count()).toBe(1);
  expect(await db.job.count()).toBe(1);
  expect(await db.event.count()).toBe(1);
});

test("ten concurrent calls with the same key give one student", async () => {
  const results = await Promise.all(Array.from({ length: 10 }, () => applyEvent(payment("pay_1"))));
  expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
  expect(await db.student.count()).toBe(1);
  expect(await db.link.count()).toBe(1);
  expect(await db.job.count()).toBe(1);
});

test("a trial grant runs the same path as a payment", async () => {
  await applyEvent({ ...payment("x"), type: "TRIAL_GRANTED", idempotencyKey: "trial:req_1" });
  const student = await db.student.findFirstOrThrow();
  expect(student.source).toBe("TRIAL");
  expect(student.stage).toBe("AWAITING_PARENT_FORM");
  expect(await db.job.count()).toBe(1);
});

test("the CRO with fewer non-active students is chosen", async () => {
  // Three entries alternate: asha, rahul, asha.
  await applyEvent(payment("pay_1"));
  await applyEvent(payment("pay_2"));
  await applyEvent(payment("pay_3"));
  const count = (croId: string) => db.student.count({ where: { croId } });
  expect(await count("cro_asha")).toBe(2);
  expect(await count("cro_rahul")).toBe(1);

  // Rahul has fewer, so he gets the next one.
  await applyEvent(payment("pay_4"));
  expect(await count("cro_rahul")).toBe(2);

  // Active students do not count as load. Test setup only: real code never writes stage here.
  await db.student.updateMany({ where: { croId: "cro_rahul" }, data: { stage: "ACTIVE" } });
  await applyEvent(payment("pay_5"));
  expect(await count("cro_rahul")).toBe(3);
});

test("an entry at 11:00 PM gives a job due at 8:00 AM", async () => {
  await setNow(ist("2026-12-15 23:00"));
  await applyEvent(payment("pay_night"));
  const job = await db.job.findFirstOrThrow();
  expect(job.dueAt).toEqual(ist("2026-12-16 08:00"));
});
