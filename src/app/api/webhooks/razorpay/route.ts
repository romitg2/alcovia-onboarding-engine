import { z } from "zod";
import { safeEqual } from "@/server/auth";
import { applyEvent } from "@/server/engine/applyEvent";
import { tick } from "@/server/engine/tick";
import { entryInput } from "@/server/routers/admin";
import { signWebhook } from "@/server/webhook";

// Assumption: the student and parent details travel in the payment's `notes`.
const webhookBody = z.object({
  event: z.string(),
  payload: z.object({
    payment: z.object({
      entity: z.object({
        id: z.string().min(1),
        notes: z.object({
          student_name: z.string(),
          parent_name: z.string(),
          parent_phone: z.string(),
          parent_email: z.string(),
        }),
      }),
    }),
  }),
});

// A plain route handler, because an outside service cannot call tRPC.
export async function POST(req: Request) {
  // Verify the signature over the raw bytes before trusting anything in the body.
  const rawBody = await req.text();
  const signature = req.headers.get("x-razorpay-signature") ?? "";
  if (!safeEqual(signature, signWebhook(rawBody))) {
    return Response.json({ error: "bad signature" }, { status: 401 });
  }

  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "body is not JSON" }, { status: 400 });
  }
  const body = webhookBody.safeParse(json);
  if (!body.success) return Response.json({ error: "unexpected payload" }, { status: 400 });
  // Other Razorpay events are acknowledged and ignored.
  if (body.data.event !== "payment.captured") return Response.json({ ok: true, ignored: true });

  const { id, notes } = body.data.payload.payment.entity;
  const payload = entryInput.safeParse({
    studentName: notes.student_name,
    parentName: notes.parent_name,
    parentPhone: notes.parent_phone,
    parentEmail: notes.parent_email,
  });
  if (!payload.success) return Response.json({ error: "missing student details" }, { status: 400 });

  // A repeat of the same payment id is a duplicate: still 200, so Razorpay stops retrying.
  const result = await applyEvent({
    type: "PAYMENT_SUCCEEDED",
    idempotencyKey: `razorpay:${id}`,
    payload: payload.data,
  });
  await tick();
  return Response.json({ ok: true, duplicate: result.duplicate });
}
