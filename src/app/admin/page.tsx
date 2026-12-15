"use client";

import Link from "next/link";
import { useState } from "react";
import { GrantTrial } from "@/components/admin/grant-trial";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDuration, formatTime, STAGE_NAMES } from "@/lib/format";
import { trpc } from "@/lib/trpc";

type StageFilter = "" | "AWAITING_PARENT_FORM" | "AWAITING_FIRST_LOGIN" | "ONBOARDING_QUESTIONS" | "ACTIVE";

export default function PipelinePage() {
  const [stage, setStage] = useState<StageFilter>("");
  const students = trpc.admin.students.useQuery({ stage: stage || undefined }, { refetchInterval: 5000 });
  const clock = trpc.admin.clock.useQuery();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <h1 className="text-xl font-semibold">Pipeline</h1>
        <select
          className="rounded-md border px-2 py-1 text-sm"
          value={stage}
          onChange={(e) => setStage(e.target.value as StageFilter)}
        >
          <option value="">All stages</option>
          {Object.entries(STAGE_NAMES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <div className="ml-auto">
          <GrantTrial />
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Student</TableHead>
            <TableHead>Stage</TableHead>
            <TableHead>Time in stage</TableHead>
            <TableHead>CRO</TableHead>
            <TableHead>Next action due</TableHead>
            <TableHead>Flags</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {students.data?.map((s) => (
            <TableRow key={s.id}>
              <TableCell>
                <Link href={`/admin/students/${s.id}`} className="font-medium underline">
                  {s.name}
                </Link>
                <div className="text-xs text-muted-foreground">
                  {s.parentName} · {s.source === "TRIAL" ? "Trial" : "Paid"}
                </div>
              </TableCell>
              <TableCell>{STAGE_NAMES[s.stage]}</TableCell>
              <TableCell>{clock.data ? formatDuration(s.stageEnteredAt, clock.data.now) : "-"}</TableCell>
              <TableCell>{s.croName}</TableCell>
              <TableCell>{formatTime(s.nextDueAt)}</TableCell>
              <TableCell className="space-x-1">
                {s.paused && <Badge variant="secondary">Paused</Badge>}
                {s.escalated && <Badge variant="destructive">Escalated</Badge>}
                {s.failedSends > 0 && <Badge variant="outline">{s.failedSends} failed sends</Badge>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {students.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          No students yet. Grant a trial here, or fire a payment webhook from the Simulate page.
        </p>
      )}
    </div>
  );
}
