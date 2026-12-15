import { createHmac, timingSafeEqual } from "node:crypto";

export const ADMIN_COOKIE = "admin_session";

// The cookie holds an HMAC made from the password, never the password itself.
export function sessionValue(): string {
  const password = process.env.ADMIN_PASSWORD;
  if (!password) throw new Error("ADMIN_PASSWORD is not set");
  return createHmac("sha256", password).update("alcovia-admin-session").digest("hex");
}

// Compare two strings without leaking where they differ.
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function isAdminRequest(req: Request): boolean {
  const cookies = req.headers.get("cookie") ?? "";
  const match = cookies.split(";").find((c) => c.trim().startsWith(`${ADMIN_COOKIE}=`));
  if (!match) return false;
  return safeEqual(match.trim().slice(ADMIN_COOKIE.length + 1), sessionValue());
}
