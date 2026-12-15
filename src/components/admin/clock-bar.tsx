"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatClock, formatHHMM, formatTime } from "@/lib/format";
import { trpc } from "@/lib/trpc";

const two = (n: number) => String(n).padStart(2, "0");

// Shows the simulated IST time and lets the admin move it forward: to an exact
// time of day, or straight to the next due job. Each move runs tick() on the
// server, so every page is refreshed afterwards.
export function ClockBar() {
  const utils = trpc.useUtils();
  const clock = trpc.admin.clock.useQuery(undefined, { refetchInterval: 1000 });
  const refresh = { onSuccess: () => utils.invalidate() };
  const setClock = trpc.admin.setClock.useMutation(refresh);
  const jump = trpc.admin.jumpToNextDueJob.useMutation(refresh);
  const busy = setClock.isPending || jump.isPending;

  // The time to move to. 6:00:00 PM is a good start for the quiet-hours demo.
  const [time, setTime] = useState({ hour: 6, minute: 0, second: 0, period: "PM" as "AM" | "PM" });
  const part = (key: "hour" | "minute" | "second", label: string, min: number, max: number) => (
    <input
      aria-label={label}
      type="number"
      min={min}
      max={max}
      className="w-12 rounded-md border bg-background px-1 py-1 text-center"
      value={two(time[key])}
      onChange={(e) => setTime({ ...time, [key]: Math.min(max, Math.max(min, Number(e.target.value) || min)) })}
    />
  );

  return (
    <div className="flex flex-wrap items-center gap-3 border-b bg-muted px-6 py-2 text-sm">
      <span>
        Simulated time (IST): <strong data-testid="clock-now">{formatClock(clock.data?.now)}</strong>
      </span>
      <span className="text-muted-foreground">Next job due: {formatTime(clock.data?.nextDueAt)}</span>
      {clock.data &&
        (clock.data.insideWindow ? (
          <Badge variant="outline">
            Send window open ({formatHHMM(clock.data.windowStart)} to {formatHHMM(clock.data.windowEnd)})
          </Badge>
        ) : (
          <Badge variant="destructive">Quiet hours: messages are held until {formatHHMM(clock.data.windowStart)}</Badge>
        ))}

      <form
        className="ml-auto flex items-center gap-1"
        title="The clock only moves forward: this goes to the next time it is this time of day."
        onSubmit={(e) => {
          e.preventDefault();
          setClock.mutate(time);
        }}
      >
        <span className="mr-1 text-muted-foreground">Go to</span>
        {part("hour", "Hour", 1, 12)}:{part("minute", "Minute", 0, 59)}:{part("second", "Second", 0, 59)}
        <select
          aria-label="AM or PM"
          className="rounded-md border bg-background px-1 py-1"
          value={time.period}
          onChange={(e) => setTime({ ...time, period: e.target.value as "AM" | "PM" })}
        >
          <option>AM</option>
          <option>PM</option>
        </select>
        <Button type="submit" size="sm" variant="outline" disabled={busy}>
          Set time
        </Button>
      </form>
      <Button size="sm" disabled={busy || !clock.data?.nextDueAt} onClick={() => jump.mutate()}>
        Jump to next due job
      </Button>
    </div>
  );
}
