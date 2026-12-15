import { createHmac } from "node:crypto";
import type { Link, LinkPurpose } from "@prisma/client";
import { safeEqual } from "./auth";
import type { Db } from "./db";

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

export type LinkCheck =
  | { ok: true; link: Link }
  | { ok: false; reason: "INVALID" | "EXPIRED" | "USED" };

// Check a token from a URL. The signature is verified before the database is touched,
// so a guessed or edited token never reaches a query.
export async function checkToken(client: Db, token: string, purpose: LinkPurpose, at: Date): Promise<LinkCheck> {
  const dot = token.lastIndexOf(".");
  const linkId = dot === -1 ? "" : token.slice(0, dot);
  if (!linkId || !safeEqual(token, signToken(linkId))) return { ok: false, reason: "INVALID" };

  const link = await client.link.findUnique({ where: { id: linkId } });
  if (!link || link.purpose !== purpose || link.revokedAt) return { ok: false, reason: "INVALID" };
  if (link.expiresAt <= at) return { ok: false, reason: "EXPIRED" };
  // Only the parent form is single-use. The student app link is reusable.
  if (purpose === "PARENT_FORM" && link.usedAt) return { ok: false, reason: "USED" };
  return { ok: true, link };
}
