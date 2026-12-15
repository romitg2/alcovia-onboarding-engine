"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

type Settings = {
  reminderIntervalMinutes: number;
  maxReminders: number;
  windowStart: string;
  windowEnd: string;
  sendMaxAttempts: number;
  stuckAfterHours: number;
};

// `initial` comes from the server. The parent only renders this once it has loaded.
export function SettingsForm({ initial }: { initial: Settings }) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState(initial);
  const save = trpc.admin.updateSettings.useMutation({ onSuccess: () => utils.invalidate() });

  const number = (key: "reminderIntervalMinutes" | "maxReminders" | "sendMaxAttempts" | "stuckAfterHours", label: string) => (
    <div>
      <Label htmlFor={key}>{label}</Label>
      <Input
        id={key}
        type="number"
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })}
      />
    </div>
  );
  const time = (key: "windowStart" | "windowEnd", label: string) => (
    <div>
      <Label htmlFor={key}>{label}</Label>
      <Input id={key} type="time" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );

  return (
    <form
      className="grid max-w-2xl grid-cols-2 gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(form);
      }}
    >
      {number("reminderIntervalMinutes", "Reminder interval (minutes)")}
      {number("maxReminders", "Maximum reminders")}
      {time("windowStart", "Send window starts (IST)")}
      {time("windowEnd", "Send window ends (IST)")}
      {number("sendMaxAttempts", "Send attempts before giving up")}
      {number("stuckAfterHours", "Flag as stuck after (hours)")}
      <div className="col-span-2 flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          Save settings
        </Button>
        {save.isSuccess && <span className="text-sm text-muted-foreground">Saved. Applies to the next job.</span>}
        {save.error && <span className="text-sm text-destructive">{save.error.message}</span>}
      </div>
    </form>
  );
}
