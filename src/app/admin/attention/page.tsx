"use client";

import Link from "next/link";
import { CloseTaskButton } from "@/components/admin/close-task-button";
import { MessageTable } from "@/components/admin/message-table";
import { formatDuration, formatTime, STAGE_NAMES } from "@/lib/format";
import { trpc } from "@/lib/trpc";

export default function AttentionPage() {
  const attention = trpc.admin.attention.useQuery(undefined, { refetchInterval: 5000 });
  const clock = trpc.admin.clock.useQuery();
  if (!attention.data) return <p className="text-sm text-muted-foreground">Loading...</p>;
  const { failedSends, invalidContacts, openTasks, stuck, stuckAfterHours } = attention.data;
  const none = <p className="text-sm text-muted-foreground">None.</p>;

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Needs attention</h1>

      <section>
        <h2 className="mb-2 font-semibold">Open CRO tasks ({openTasks.length})</h2>
        {openTasks.length === 0 && none}
        {openTasks.map((task) => (
          <div key={task.id} className="mb-2 rounded-lg border p-3 text-sm">
            <strong>{task.kind}</strong> ·{" "}
            <Link className="underline" href={`/admin/students/${task.student.id}`}>
              {task.student.name}
            </Link>{" "}
            · CRO: {task.cro.name} · since {formatTime(task.createdAt)}
            <p>{task.context}</p>
            <CloseTaskButton taskId={task.id} />
          </div>
        ))}
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Invalid contacts ({invalidContacts.length})</h2>
        {invalidContacts.length === 0 && none}
        <ul className="text-sm">
          {invalidContacts.map((s) => (
            <li key={s.id}>
              <Link className="underline" href={`/admin/students/${s.id}`}>
                {s.name}
              </Link>
              {s.phoneInvalid && ` · invalid number: ${s.parentPhone}`}
              {s.emailInvalid && ` · bounced email: ${s.parentEmail}`}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">
          Stuck for more than {stuckAfterHours} hours ({stuck.length})
        </h2>
        {stuck.length === 0 && none}
        <ul className="text-sm">
          {stuck.map((s) => (
            <li key={s.id}>
              <Link className="underline" href={`/admin/students/${s.id}`}>
                {s.name}
              </Link>{" "}
              · {STAGE_NAMES[s.stage]}
              {clock.data && ` for ${formatDuration(s.stageEnteredAt, clock.data.now)}`} · CRO: {s.cro.name}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Failed sends ({failedSends.length})</h2>
        <p className="mb-2 text-sm text-muted-foreground">
          Only sends that still need someone: a failure drops off this list once a fallback or a later message got
          through, or the student moved to the next stage.
        </p>
        {failedSends.length === 0 ? none : <MessageTable messages={failedSends} />}
      </section>
    </div>
  );
}
