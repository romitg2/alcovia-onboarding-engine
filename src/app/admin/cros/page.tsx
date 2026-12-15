"use client";

import Link from "next/link";
import { CloseTaskButton } from "@/components/admin/close-task-button";
import { Badge } from "@/components/ui/badge";
import { formatDuration, formatTime, STAGE_NAMES } from "@/lib/format";
import { trpc } from "@/lib/trpc";

// What each CRO has on their plate: calls to make first, then their students.
export default function CrosPage() {
  const cros = trpc.admin.cros.useQuery(undefined, { refetchInterval: 5000 });
  const clock = trpc.admin.clock.useQuery();
  if (!cros.data) return <p className="text-sm text-muted-foreground">Loading...</p>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">CROs</h1>
        <p className="text-sm text-muted-foreground">
          One block per Customer Relations Officer. New students go to the CRO with the fewest students still
          onboarding.
        </p>
      </div>

      {cros.data.map((cro) => {
        const onboarding = cro.students.filter((s) => s.stage !== "ACTIVE");
        return (
          <section key={cro.id} className="space-y-3 rounded-lg border p-4" data-testid={`cro-${cro.id}`}>
            <div className="flex flex-wrap items-baseline gap-3">
              <h2 className="text-lg font-semibold">{cro.name}</h2>
              <span className="text-sm text-muted-foreground">{cro.email}</span>
              <span className="ml-auto text-sm">
                {onboarding.length} onboarding · {cro.students.length - onboarding.length} active ·{" "}
                <strong>{cro.tasks.length} calls to make</strong>
              </span>
            </div>

            {cro.tasks.map((task) => (
              <div key={task.id} className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <strong>{task.kind === "CALL_ABOUT_APP" ? "Call about the app" : "Call the parent"}</strong> ·{" "}
                <Link className="underline" href={`/admin/students/${task.student.id}`}>
                  {task.student.name}
                </Link>{" "}
                · since {formatTime(task.createdAt)}
                <p>{task.context}</p>
                <CloseTaskButton taskId={task.id} />
              </div>
            ))}

            {cro.students.length === 0 ? (
              <p className="text-sm text-muted-foreground">No students yet.</p>
            ) : (
              <ul className="text-sm">
                {cro.students.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-2 border-t py-1.5 first:border-t-0">
                    <Link className="font-medium underline" href={`/admin/students/${s.id}`}>
                      {s.name}
                    </Link>
                    <Badge variant={s.stage === "ACTIVE" ? "default" : "secondary"}>{STAGE_NAMES[s.stage]}</Badge>
                    {s.paused && <Badge variant="outline">Paused</Badge>}
                    <span className="text-muted-foreground">
                      {clock.data && `for ${formatDuration(s.stageEnteredAt, clock.data.now)} · `}
                      parent {s.parentName}, {s.parentPhone}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
