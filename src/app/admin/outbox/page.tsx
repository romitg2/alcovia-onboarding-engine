"use client";

import { MessageTable } from "@/components/admin/message-table";
import { trpc } from "@/lib/trpc";

export default function OutboxPage() {
  const outbox = trpc.admin.outbox.useQuery(undefined, { refetchInterval: 5000 });
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Outbox</h1>
      <p className="text-sm text-muted-foreground">
        Every message across all students, newest first. Providers are mocked, so this is what would have been sent.
        Click a row to read the full message.
      </p>
      <MessageTable messages={outbox.data ?? []} />
    </div>
  );
}
