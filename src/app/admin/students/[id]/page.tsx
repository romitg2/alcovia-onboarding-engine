"use client";

import { useParams } from "next/navigation";
import { StudentActions } from "@/components/admin/student-actions";
import { CloseTaskButton } from "@/components/admin/close-task-button";
import { ContactForm } from "@/components/admin/contact-form";
import { MessageTable } from "@/components/admin/message-table";
import { Badge } from "@/components/ui/badge";
import { formatDuration, formatTime, STAGE_NAMES } from "@/lib/format";
import { trpc } from "@/lib/trpc";

export default function StudentPage() {
  const { id } = useParams<{ id: string }>();
  const detail = trpc.admin.student.useQuery({ id }, { refetchInterval: 5000 });
  const clock = trpc.admin.clock.useQuery();

  if (detail.error) return <p className="text-sm text-destructive">{detail.error.message}</p>;
  if (!detail.data) return <p className="text-sm text-muted-foreground">Loading...</p>;
  const { student } = detail.data;
  const openTasks = student.tasks.filter((t) => t.status === "OPEN");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{student.name}</h1>
        <p className="text-sm text-muted-foreground">
          Parent: {student.parentName} · {student.parentPhone} · {student.parentEmail}
          {student.studentPhone && ` · Student phone: ${student.studentPhone}`}
        </p>
        <p className="mt-2 space-x-2 text-sm">
          <Badge>{STAGE_NAMES[student.stage]}</Badge>
          {clock.data && <span>for {formatDuration(student.stageEnteredAt, clock.data.now)}</span>}
          <span>· CRO: {student.cro.name}</span>
          {student.paused && <Badge variant="secondary">Paused</Badge>}
          {openTasks.length > 0 && <Badge variant="destructive">Escalated</Badge>}
          {student.phoneInvalid && <Badge variant="destructive">Invalid phone</Badge>}
          {student.emailInvalid && <Badge variant="destructive">Email bounced</Badge>}
        </p>
        <StudentActions
          studentId={student.id}
          paused={student.paused}
          croId={student.croId}
          cros={detail.data.cros}
          canResend={student.stage === "AWAITING_PARENT_FORM" || student.stage === "AWAITING_FIRST_LOGIN"}
        />
      </div>

      <section>
        <h2 className="mb-2 font-semibold">Contact details</h2>
        <ContactForm
          key={`${student.parentPhone}|${student.parentEmail}|${student.studentPhone}`}
          studentId={student.id}
          parentPhone={student.parentPhone}
          parentEmail={student.parentEmail}
          studentPhone={student.studentPhone ?? ""}
        />
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Open tasks</h2>
        {openTasks.length === 0 && <p className="text-sm text-muted-foreground">None.</p>}
        {openTasks.map((task) => (
          <div key={task.id} className="rounded-lg border p-3 text-sm">
            <strong>{task.kind}</strong> · created {formatTime(task.createdAt)}
            <p>{task.context}</p>
            <CloseTaskButton taskId={task.id} />
          </div>
        ))}
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Pending jobs</h2>
        {student.jobs.length === 0 && <p className="text-sm text-muted-foreground">Nothing scheduled.</p>}
        <ul className="text-sm">
          {student.jobs.map((job) => (
            <li key={job.id}>
              {job.kind} #{job.sequence} for {STAGE_NAMES[job.stage]}: due {formatTime(job.dueAt)}
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 font-semibold">Event timeline</h2>
        <ul className="text-sm">
          {student.events.map((event) => (
            <li key={event.id}>
              <span className="text-muted-foreground">{formatTime(event.createdAt)}</span> · {event.type}
            </li>
          ))}
        </ul>
      </section>

      {student.answers.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Onboarding answers</h2>
          <ul className="text-sm">
            {student.answers.map((answer) => (
              <li key={answer.id}>
                {answer.questionId}: {answer.value}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 font-semibold">Notification history</h2>
        <MessageTable messages={student.messages} />
      </section>
    </div>
  );
}
