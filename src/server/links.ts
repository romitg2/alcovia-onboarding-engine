import { createHmac } from "node:crypto";
import type { Link } from "@prisma/client";

// Token = "{link.id}.{base64url(HMAC_SHA256(LINK_SECRET, link.id))}".
// Nothing secret is stored, and a reminder can rebuild the same URL from the Link row.
export function signToken(linkId: string): string {
  const secret = process.env.LINK_SECRET;
  if (!secret) throw new Error("LINK_SECRET is not set");
  const signature = createHmac("sha256", secret).update(linkId).digest("base64url");
  return `${linkId}.${signature}`;
}

export function linkUrl(link: Pick<Link, "id" | "purpose">): string {
  const path = link.purpose === "PARENT_FORM" ? "f" : "app";
  return `${process.env.APP_URL ?? ""}/${path}/${signToken(link.id)}`;
}
