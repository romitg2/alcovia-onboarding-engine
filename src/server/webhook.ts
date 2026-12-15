import { createHmac } from "node:crypto";

// Razorpay signs the raw request body with the webhook secret (hex HMAC-SHA256).
export function signWebhook(rawBody: string): string {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) throw new Error("RAZORPAY_WEBHOOK_SECRET is not set");
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}
