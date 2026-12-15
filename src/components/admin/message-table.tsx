"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatTime, STAGE_NAMES } from "@/lib/format";
import { TEMPLATE_INFO } from "@/server/engine/templateInfo";

export type MessageRow = {
  id: string;
  createdAt: string;
  sentAt: string | null;
  nextAttemptAt: string;
  stage: string;
  recipient: string;
  channel: string;
  toAddress: string;
  templateKey: string;
  status: string;
  attempts: number;
  lastError: string | null;
  providerId: string | null;
  dedupeKey: string;
  body: string;
  manual: boolean;
  fallbackOfId: string | null;
  student?: { id: string; name: string };
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  SENT: "default",
  QUEUED: "secondary",
  SENDING: "secondary",
  FAILED: "destructive",
  CANCELLED: "outline",
  SCHEDULED: "outline",
};

// What a status means, in words an ops person can act on.
function explain(m: MessageRow): string {
  if (m.status === "SCHEDULED") return `Planned for ${formatTime(m.nextAttemptAt)}. Not written yet.`;
  if (m.status === "SENT") return `Accepted by the provider on ${formatTime(m.sentAt)}.`;
  if (m.status === "QUEUED") return `Waiting to send. Next attempt: ${formatTime(m.nextAttemptAt)}.`;
  if (m.status === "SENDING") return "Being sent right now.";
  if (m.status === "FAILED") return `Gave up after ${m.attempts} attempt(s): ${m.lastError ?? "unknown error"}.`;
  return "Cancelled: the student moved to the next stage before this went out.";
}

// The notification history: used on the student page, the outbox and Needs attention.
// Click a row to read the whole message in a side panel.
export function MessageTable({ messages }: { messages: MessageRow[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = messages.find((m) => m.id === openId) ?? null;

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>When</TableHead>
            {messages[0]?.student && <TableHead>Student</TableHead>}
            <TableHead>To</TableHead>
            <TableHead>Channel</TableHead>
            <TableHead>Message</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Attempts</TableHead>
            <TableHead>Preview</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {messages.map((m) => (
            <TableRow
              key={m.id}
              tabIndex={0}
              className="cursor-pointer align-top"
              onClick={() => setOpenId(m.id)}
              onKeyDown={(e) => e.key === "Enter" && setOpenId(m.id)}
            >
              <TableCell className="whitespace-nowrap">{formatTime(m.createdAt)}</TableCell>
              {m.student && <TableCell>{m.student.name}</TableCell>}
              <TableCell>
                {m.recipient}
                <div className="text-xs text-muted-foreground">{m.toAddress}</div>
              </TableCell>
              <TableCell>
                {m.channel}
                {m.fallbackOfId && <div className="text-xs text-muted-foreground">fallback</div>}
                {m.manual && <div className="text-xs text-muted-foreground">manual resend</div>}
              </TableCell>
              <TableCell>
                {TEMPLATE_INFO[m.templateKey]?.title ?? m.templateKey}
                <div className="font-mono text-xs text-muted-foreground">{m.templateKey}</div>
              </TableCell>
              <TableCell>
                <Badge variant={STATUS_VARIANT[m.status]}>{m.status}</Badge>
                {m.status === "SCHEDULED" && (
                  <div className="text-xs text-muted-foreground">due {formatTime(m.nextAttemptAt)}</div>
                )}
                {m.status === "QUEUED" && (
                  <div className="text-xs text-muted-foreground">sends {formatTime(m.nextAttemptAt)}</div>
                )}
                {m.lastError && <div className="text-xs text-destructive">{m.lastError}</div>}
              </TableCell>
              <TableCell>{m.attempts}</TableCell>
              <TableCell className="max-w-xs truncate text-xs text-muted-foreground">{m.body}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {messages.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No messages yet.</p>}

      <Sheet open={open !== null} onOpenChange={(isOpen) => !isOpen && setOpenId(null)}>
        <SheetContent className="overflow-y-auto data-[side=right]:sm:max-w-lg">
          {open && <MessageDetail message={open} />}
        </SheetContent>
      </Sheet>
    </>
  );
}

function MessageDetail({ message: m }: { message: MessageRow }) {
  // An email stores its subject as the first line of the body.
  const [subject, ...rest] = m.channel === "EMAIL" && m.body.includes("\n\n") ? m.body.split("\n\n") : ["", m.body];
  const text = rest.join("\n\n");
  const rows: [string, React.ReactNode][] = [
    ["To", `${m.recipient.toLowerCase()} · ${m.toAddress}`],
    ["Channel", `${m.channel}${m.fallbackOfId ? " (fallback after WhatsApp failed)" : ""}${m.manual ? " (manual resend)" : ""}`],
    ["Stage", STAGE_NAMES[m.stage] ?? m.stage],
    [m.status === "SCHEDULED" ? "Due" : "Created", formatTime(m.createdAt)],
    ["Sent", formatTime(m.sentAt)],
    ["Attempts", m.attempts],
    ["Last error", m.lastError ?? "-"],
    ["Provider id", m.providerId ?? "-"],
    ["Idempotency key", m.dedupeKey],
  ];

  return (
    <>
      <SheetHeader>
        <SheetTitle>{TEMPLATE_INFO[m.templateKey]?.title ?? m.templateKey}</SheetTitle>
        <SheetDescription>
          <span className="font-mono text-xs">{m.templateKey}</span>
        </SheetDescription>
      </SheetHeader>
      <div className="space-y-5 px-4 pb-6">
        <div className="space-y-1">
          <Badge variant={STATUS_VARIANT[m.status]}>{m.status}</Badge>
          <p className="text-sm">{explain(m)}</p>
        </div>

        <div className="rounded-lg border bg-muted/40 p-3">
          {subject && <p className="mb-2 border-b pb-2 font-medium">{subject}</p>}
          <p className="text-sm break-words whitespace-pre-wrap">{text}</p>
        </div>

        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-all">{value}</dd>
            </div>
          ))}
        </dl>

        {m.student && (
          <Link className="text-sm underline" href={`/admin/students/${m.student.id}`}>
            Open {m.student.name}
          </Link>
        )}
      </div>
    </>
  );
}
