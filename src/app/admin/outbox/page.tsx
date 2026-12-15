"use client";

import { useState } from "react";
import { MessageTable } from "@/components/admin/message-table";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";

// SCHEDULED = a reminder that is planned but not written yet. QUEUED = written, waiting to go out.
const STATUSES = ["SCHEDULED", "QUEUED", "SENDING", "SENT", "FAILED", "CANCELLED"];
const CHANNELS = ["WHATSAPP", "SMS", "EMAIL"];
const RECIPIENTS = ["PARENT", "STUDENT", "CRO"];

export default function OutboxPage() {
  const outbox = trpc.admin.outbox.useQuery(undefined, { refetchInterval: 5000 });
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
        What is scheduled next, then every message written so far, newest first. Providers are mocked, so this is
        what would have been sent. Click a row for the details.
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

    </div>
  );
}
