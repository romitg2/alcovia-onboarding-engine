"use client";

import Link from "next/link";
import { useState } from "react";
import { GrantTrial } from "@/components/admin/grant-trial";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDuration, formatTime, STAGE_NAMES } from "@/lib/format";
import { trpc } from "@/lib/trpc";

export default function PipelinePage() {
  // "" means all stages. Filtering happens in the browser so the counts stay visible.
  const [stage, setStage] = useState("");
  const students = trpc.admin.students.useQuery({}, { refetchInterval: 5000 });
  const clock = trpc.admin.clock.useQuery();
  const all = students.data ?? [];
  const shown = stage ? all.filter((s) => s.stage === stage) : all;

  const tile = (value: string, label: string, count: number) => (
    <button
      key={value}
      onClick={() => setStage(value)}
      className={`rounded-lg border px-4 py-3 text-left ${stage === value ? "border-foreground bg-muted" : "hover:bg-muted/50"}`}
    >
      <div className="text-2xl font-semibold">{count}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </button>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center">
        <h1 className="text-xl font-semibold">Pipeline</h1>
        <div className="ml-auto">
          <GrantTrial />
        </div>
      </div>

      {/* One tile per stage: how many students are there right now. Click to filter. */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {tile("", "All students", all.length)}
        {Object.entries(STAGE_NAMES).map(([value, label]) =>
          tile(value, label, all.filter((s) => s.stage === value).length),
        )}
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Student</TableHead>
            <TableHead>Stage</TableHead>
            <TableHead>Time in stage</TableHead>
            <TableHead>CRO</TableHead>
            <TableHead>Next action due</TableHead>
            <TableHead title="Anything unusual about this student: paused by an admin, escalated to a CRO call, or sends that failed">
              Alerts
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((s) => (
            <TableRow key={s.id}>
              <TableCell>
                <Link href={`/admin/students/${s.id}`} className="font-medium underline">
                  {s.name}
                </Link>
                <div className="text-xs text-muted-foreground">
                  {s.parentName} · {s.source === "TRIAL" ? "Trial" : "Paid"}
                </div>
              </TableCell>
              <TableCell>
                <Badge variant={s.stage === "ACTIVE" ? "default" : "secondary"}>{STAGE_NAMES[s.stage]}</Badge>
              </TableCell>
              <TableCell>{clock.data ? formatDuration(s.stageEnteredAt, clock.data.now) : "-"}</TableCell>
              <TableCell>{s.croName}</TableCell>
              <TableCell>{formatTime(s.nextDueAt)}</TableCell>
              <TableCell className="space-x-1">
                {s.paused && (
                  <Badge variant="secondary" title="An admin paused automation: nothing is sent until it is resumed">
                    Paused
                  </Badge>
                )}
                {s.escalated && (
                  <Badge variant="destructive" title="Reminders did not work: the CRO has an open task to call">
                    Escalated
                  </Badge>
                )}
                {s.failedSends > 0 && (
                  <Badge variant="outline" title="Messages that failed and were not rescued by a fallback">
                    {s.failedSends} failed sends
                  </Badge>
                )}
                {!s.paused && !s.escalated && s.failedSends === 0 && (
                  <span className="text-xs text-muted-foreground">None</span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {students.data && shown.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {stage
            ? "No students in this stage."
            : "No students yet. Grant a trial here, or fire a payment webhook from the Simulate page."}
        </p>
      )}
    </div>
  );
}
