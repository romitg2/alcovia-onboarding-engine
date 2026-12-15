"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatTime } from "@/lib/format";
import { trpc } from "@/lib/trpc";

// Shows the simulated IST time and lets the admin move it forward.
// Each button moves the clock and then runs tick(), so every page is refreshed after.
export function ClockBar() {
  const utils = trpc.useUtils();
  const clock = trpc.admin.clock.useQuery(undefined, { refetchInterval: 5000 });
  const refresh = { onSuccess: () => utils.invalidate() };
  const fastForward = trpc.admin.fastForward.useMutation(refresh);
  const jump = trpc.admin.jumpToNextDueJob.useMutation(refresh);
  const busy = fastForward.isPending || jump.isPending;

  return (
    <div className="flex flex-wrap items-center gap-3 border-b bg-muted px-6 py-2 text-sm">
      <span>
        Simulated time (IST): <strong>{formatTime(clock.data?.now)}</strong>
      </span>
      <span className="text-muted-foreground">Next job due: {formatTime(clock.data?.nextDueAt)}</span>
      {clock.data &&
        (clock.data.insideWindow ? (
          <Badge variant="outline">
            Send window open ({clock.data.windowStart} to {clock.data.windowEnd})
          </Badge>
        ) : (
          <Badge variant="destructive">Quiet hours: messages are held until {clock.data.windowStart}</Badge>
        ))}
      <span className="ml-auto flex gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => fastForward.mutate({ hours: 1 })}>
          +1 hour
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => fastForward.mutate({ hours: 4 })}>
          +4 hours
        </Button>
        <Button size="sm" disabled={busy || !clock.data?.nextDueAt} onClick={() => jump.mutate()}>
          Jump to next due job
        </Button>
      </span>
    </div>
  );
}
