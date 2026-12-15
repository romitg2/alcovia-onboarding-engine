"use client";

import Link from "next/link";
import { useState } from "react";
import { MessageTable } from "@/components/admin/message-table";
import { Input } from "@/components/ui/input";
import { formatTime, STAGE_NAMES } from "@/lib/format";
import { trpc } from "@/lib/trpc";

// QUEUED = written and waiting to go out (pending). SENDING = in flight right now.
const STATUSES = ["QUEUED", "SENDING", "SENT", "FAILED", "CANCELLED"];
const CHANNELS = ["WHATSAPP", "SMS", "EMAIL"];
const RECIPIENTS = ["PARENT", "STUDENT", "CRO"];

export default function OutboxPage() {
  const outbox = trpc.admin.outbox.useQuery(undefined, { refetchInterval: 5000 });
  const upcoming = trpc.admin.upcoming.useQuery(undefined, { refetchInterval: 5000 });
  const [filters, setFilters] = useState({ status: "", channel: "", recipient: "", search: "" });
  const all = outbox.data ?? [];

  // Filtering happens in the browser, over the newest messages the page already has.
  const search = filters.search.trim().toLowerCase();
  const shown = all.filter(
    (m) =>
      (!filters.status || m.status === filters.status) &&
      (!filters.channel || m.channel === filters.channel) &&
      (!filters.recipient || m.recipient === filters.recipient) &&
      (!search ||
        [m.student.name, m.toAddress, m.templateKey, m.body].some((text) => text.toLowerCase().includes(search))),
  );

  const select = (key: "status" | "channel" | "recipient", label: string, options: string[]) => (
    <select
      aria-label={label}
      className="rounded-md border px-2 py-1.5 text-sm"
      value={filters[key]}
      onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
    >
      <option value="">{label}: all</option>
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  );

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Outbox</h1>
      <p className="text-sm text-muted-foreground">
        Every message across all students, newest first. Providers are mocked, so this is what would have been sent.
        Click a row to read the full message.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Search messages"
          className="w-72"
          placeholder="Search student, address, template or text"
          value={filters.search}
          onChange={(e) => setFilters({ ...filters, search: e.target.value })}
        />
        {select("status", "Status", STATUSES)}
        {select("channel", "Channel", CHANNELS)}
        {select("recipient", "To", RECIPIENTS)}
        <button
          className="text-sm text-muted-foreground underline"
          onClick={() => setFilters({ status: "", channel: "", recipient: "", search: "" })}
        >
          Clear
        </button>
        <span className="ml-auto text-sm text-muted-foreground" data-testid="outbox-count">
          Showing {shown.length} of {all.length}
        </span>
      </div>
      <MessageTable messages={shown} />

      <section className="space-y-2 pt-4">
        <h2 className="font-semibold">Scheduled next ({upcoming.data?.length ?? 0})</h2>
        <p className="text-sm text-muted-foreground">
          Not messages yet: a reminder is only written (and shown above) when it comes due. A message that is written
          but waiting, for example held by quiet hours, shows above as QUEUED.
        </p>
        <ul className="text-sm">
          {upcoming.data?.map((job) => (
            <li key={job.id}>
              <span className="text-muted-foreground">{formatTime(job.dueAt)}</span> ·{" "}
              <Link className="underline" href={`/admin/students/${job.student.id}`}>
                {job.student.name}
              </Link>{" "}
              · {job.kind === "REMINDER" ? (job.sequence === 0 ? "First message" : `Reminder ${job.sequence}`) : "Study log check"}{" "}
              ({STAGE_NAMES[job.stage]}){job.student.paused && " · paused, will wait"}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
