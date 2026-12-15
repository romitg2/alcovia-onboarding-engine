"use client";

import { trpc } from "@/lib/trpc";

const percent = (value: number | null) => (value === null ? "-" : `${Math.round(value * 100)}%`);

function duration(minutes: number | null) {
  if (minutes === null) return "-";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
}

function Tile({ label, value, note, bad }: { label: string; value: string; note: string; bad?: boolean }) {
  return (
    <div className={`rounded-lg border p-4 ${bad ? "border-destructive" : ""}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-2xl font-semibold ${bad ? "text-destructive" : ""}`}>{value}</div>
      <div className="mt-1 text-xs text-muted-foreground">{note}</div>
    </div>
  );
}

// The numbers that tell us onboarding is working, computed live from the engine's own tables.
export default function MetricsPage() {
  const metrics = trpc.admin.metrics.useQuery(undefined, { refetchInterval: 10000 });
  if (!metrics.data) return <p className="text-sm text-muted-foreground">Loading...</p>;
  const m = metrics.data;

  const stage = (title: string, s: typeof m.formStage) => (
    <section className="space-y-3">
      <h2 className="font-semibold">{title}</h2>
      <div className="grid gap-3 md:grid-cols-5">
        <Tile label="No reminder needed" value={String(s.reminders.none)} note={`of ${s.entered} who entered this stage`} />
        <Tile label="1 to 3 reminders" value={String(s.reminders.oneToThree)} note="The reminders are doing their job" />
        <Tile label="4 or more reminders" value={String(s.reminders.fourOrMore)} note="If this is large, the message or channel is wrong" />
        <Tile label="Escalated to a CRO call" value={`${s.escalated} (${percent(s.escalationRate)})`} note="Text did not work" />
        <Tile label="Converted after the call" value={String(s.convertedAfterEscalation)} note="Shows whether escalating to a call is worth it" />
      </div>
    </section>
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold">Metrics</h1>
        <p className="text-sm text-muted-foreground">
          Is onboarding working without anyone chasing? Computed live from events, jobs and messages.
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="font-semibold">Outcome</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <Tile label="Students onboarded" value={`${m.active} of ${m.students}`} note="Reached Active" />
          <Tile
            label="Zero-touch"
            value={percent(m.zeroTouch.share)}
            note={`${m.zeroTouch.count} reached Active with no admin override. The headline number.`}
          />
          <Tile
            label="Payment to form submitted"
            value={duration(m.paymentToForm.medianMinutes)}
            note={`Median. 90th percentile: ${duration(m.paymentToForm.p90Minutes)}`}
          />
          <Tile
            label="Form to first login"
            value={duration(m.formToLogin.medianMinutes)}
            note={`Median. 90th percentile: ${duration(m.formToLogin.p90Minutes)}`}
          />
        </div>
      </section>

      {stage("Parent form stage", m.formStage)}
      {stage("App install stage", m.appStage)}

      <section className="space-y-3">
        <h2 className="font-semibold">Delivery</h2>
        <div className="grid gap-3 md:grid-cols-5">
          {(["WHATSAPP", "SMS", "EMAIL"] as const).map((name) => (
            <Tile
              key={name}
              label={`${name} failure rate`}
              value={percent(m.channels[name].failureRate)}
              note={`${m.channels[name].failed} failed of ${m.channels[name].finished} finished sends`}
            />
          ))}
          <Tile label="WhatsApp to SMS fallbacks" value={`${m.fallbacks.count} (${percent(m.fallbacks.rate)})`} note="Of finished WhatsApp sends" />
          <Tile label="Duplicate sends" value={String(m.duplicateSends)} note="Must be zero, always" bad={m.duplicateSends > 0} />
        </div>
      </section>
    </div>
  );
}
