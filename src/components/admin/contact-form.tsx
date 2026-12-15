"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

type Props = { studentId: string; parentPhone: string; parentEmail: string; studentPhone: string };

// Lets the admin correct a wrong number or email. Saving a changed contact
// clears its "invalid" flag, so the next reminder uses it again.
export function ContactForm({ studentId, ...initial }: Props) {
  const utils = trpc.useUtils();
  const [form, setForm] = useState(initial);
  const save = trpc.admin.updateContact.useMutation({ onSuccess: () => utils.invalidate() });

  const field = (key: keyof typeof form, label: string) => (
    <div>
      <Label htmlFor={key}>{label}</Label>
      <Input id={key} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );

  return (
    <form
      className="grid max-w-3xl grid-cols-3 items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ studentId, ...form });
      }}
    >
      {field("parentPhone", "Parent phone")}
      {field("parentEmail", "Parent email")}
      {field("studentPhone", "Student phone (optional)")}
      <div className="col-span-3 flex items-center gap-3 text-sm">
        <Button type="submit" size="sm" variant="outline" disabled={save.isPending}>
          Save contact
        </Button>
        {save.isSuccess && (
          <span className="text-muted-foreground">Saved. Use &quot;Resend current step&quot; to send now.</span>
        )}
        {save.error && <span className="text-destructive">{save.error.message}</span>}
      </div>
    </form>
  );
}
