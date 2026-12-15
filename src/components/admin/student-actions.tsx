"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

type Props = {
  studentId: string;
  paused: boolean;
  croId: string;
  cros: { id: string; name: string }[];
  canResend: boolean;
};

// The admin's manual overrides for one student.
export function StudentActions({ studentId, paused, croId, cros, canResend }: Props) {
  const utils = trpc.useUtils();
  const refresh = { onSuccess: () => utils.invalidate() };
  const setPaused = trpc.admin.setPaused.useMutation(refresh);
  const reassign = trpc.admin.reassign.useMutation(refresh);
  // One id per intended resend. A double click reuses it, so only one set is queued.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const resend = trpc.admin.resend.useMutation({
    onSuccess: () => {
      setRequestId(crypto.randomUUID());
      utils.invalidate();
    },
  });

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <Button
        size="sm"
        variant="outline"
        disabled={setPaused.isPending}
        onClick={() => setPaused.mutate({ studentId, paused: !paused })}
      >
        {paused ? "Resume" : "Pause"}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={!canResend || resend.isPending}
        onClick={() => resend.mutate({ studentId, requestId })}
      >
        Resend current step
      </Button>
      <label className="flex items-center gap-2">
        CRO:
        <select
          className="rounded-md border px-2 py-1"
          value={croId}
          disabled={reassign.isPending}
          onChange={(e) => reassign.mutate({ studentId, croId: e.target.value })}
        >
          {cros.map((cro) => (
            <option key={cro.id} value={cro.id}>
              {cro.name}
            </option>
          ))}
        </select>
      </label>
      {resend.data && (
        <span className="text-muted-foreground">
          {/* A double click sends the same request twice. The second one is a duplicate and queues nothing. */}
          {resend.data.duplicate ? "Already queued." : `Queued ${resend.data.queued} messages.`}
        </span>
      )}
      {(setPaused.error || resend.error || reassign.error) && (
        <span className="text-destructive">
          {setPaused.error?.message ?? resend.error?.message ?? reassign.error?.message}
        </span>
      )}
    </div>
  );
}
