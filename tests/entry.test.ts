import { beforeEach, expect, test } from "vitest";
import { POST } from "@/app/api/webhooks/razorpay/route";
import { appRouter } from "@/server/routers";
import { signWebhook } from "@/server/webhook";
import { createContext } from "@/server/trpc";
import { ADMIN_COOKIE, sessionValue } from "@/server/auth";
import { db } from "@/server/db";
import { adminCaller, ist, publicCaller, resetDb, setNow } from "./helpers";

beforeEach(async () => {
  await resetDb();
  await setNow(ist("2026-12-15 10:00"));
});

const body = JSON.stringify({
  event: "payment.captured",
  payload: {
    payment: {
      entity: {
        id: "pay_ABC123",
        notes: {
          student_name: "Meera Shah",
          parent_name: "Anita Shah",
          parent_phone: "+919812345678",
          parent_email: "anita@example.com",
        },
      },
    },
  },
});

const webhook = (signature: string, raw = body) =>
  POST(
    new Request("http://localhost/api/webhooks/razorpay", {
      method: "POST",
      headers: { "x-razorpay-signature": signature },
      body: raw,
    }),
  );

test("a bad signature returns 401 and writes nothing", async () => {
  const response = await webhook("not-the-signature");
  expect(response.status).toBe(401);
  expect(await db.event.count()).toBe(0);
  expect(await db.student.count()).toBe(0);

  // A valid signature for a different body does not work either.
  expect((await webhook(signWebhook("{}"))).status).toBe(401);
  expect(await db.event.count()).toBe(0);
});

test("the same webhook twice returns 200 both times and creates one student", async () => {
  const first = await webhook(signWebhook(body));
  const second = await webhook(signWebhook(body));
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(await first.json()).toEqual({ ok: true, duplicate: false });
  expect(await second.json()).toEqual({ ok: true, duplicate: true });

  expect(await db.student.count()).toBe(1);
  expect(await db.job.count({ where: { sequence: 0 } })).toBe(1);
  // One set of messages, already sent by the tick that follows the event.
  expect(await db.message.count()).toBe(3);
  expect(await db.message.count({ where: { status: "SENT" } })).toBe(3);
  expect((await db.event.findFirstOrThrow()).idempotencyKey).toBe("razorpay:pay_ABC123");
});

test("a signed webhook with missing details returns 400 and creates no student", async () => {
  const raw = JSON.stringify({ event: "payment.captured", payload: {} });
  expect((await webhook(signWebhook(raw), raw)).status).toBe(400);
  expect(await db.student.count()).toBe(0);
});

const trial = {
  requestId: "req_1",
  studentName: "Kabir Rao",
  parentName: "Dev Rao",
  parentPhone: "+919898989898",
  parentEmail: "dev@example.com",
};

test("grantTrial with the same requestId twice creates one student", async () => {
  const admin = adminCaller();
  const [first, second] = await Promise.all([admin.admin.grantTrial(trial), admin.admin.grantTrial(trial)]);
  expect([first.duplicate, second.duplicate].sort()).toEqual([false, true]);
  expect(await db.student.count()).toBe(1);
  const student = await db.student.findFirstOrThrow();
  expect(student.source).toBe("TRIAL");
  expect((await db.event.findFirstOrThrow()).idempotencyKey).toBe("trial:req_1");
});

test("admin procedures fail without the cookie", async () => {
  await expect(publicCaller().admin.grantTrial(trial)).rejects.toThrow("Admin login required");
  expect(await db.student.count()).toBe(0);
});

test("login sets the cookie, and only the right cookie makes a request admin", async () => {
  const resHeaders = new Headers();
  const request = (cookie?: string) =>
    new Request("http://localhost/api/trpc", { headers: cookie ? { cookie } : {} });
  const caller = appRouter.createCaller({ isAdmin: false, resHeaders });

  await expect(caller.admin.login({ password: "wrong" })).rejects.toThrow("Wrong password");
  expect(resHeaders.get("set-cookie")).toBeNull();

  await caller.admin.login({ password: process.env.ADMIN_PASSWORD! });
  expect(resHeaders.get("set-cookie")).toContain(`${ADMIN_COOKIE}=${sessionValue()}`);
  expect(resHeaders.get("set-cookie")).toContain("HttpOnly");

  expect(createContext(request(), new Headers()).isAdmin).toBe(false);
  expect(createContext(request(`${ADMIN_COOKIE}=forged`), new Headers()).isAdmin).toBe(false);
  expect(createContext(request(`other=1; ${ADMIN_COOKIE}=${sessionValue()}`), new Headers()).isAdmin).toBe(true);
});
