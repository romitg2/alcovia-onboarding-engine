"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";

const EMPTY = { studentName: "", parentName: "", parentPhone: "", parentEmail: "" };

export function GrantTrial() {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  // Created once when the form opens. A double click sends the same id, so one student is created.
  const [requestId, setRequestId] = useState("");
  const [form, setForm] = useState(EMPTY);
  const grant = trpc.admin.grantTrial.useMutation({
    onSuccess: () => {
      setOpen(false);
      setForm(EMPTY);
      utils.invalidate();
    },
  });

  if (!open) {
    return (
      <Button
        onClick={() => {
          setRequestId(crypto.randomUUID());
          setOpen(true);
        }}
      >
        Grant trial
      </Button>
    );
  }

  const field = (key: keyof typeof EMPTY, placeholder: string) => (
    <Input
      placeholder={placeholder}
      value={form[key]}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      required
    />
  );

  return (
    <form
      className="grid w-full max-w-3xl grid-cols-2 gap-2 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        grant.mutate({ requestId, ...form });
      }}
    >
      {field("studentName", "Student name")}
      {field("parentName", "Parent name")}
      {field("parentPhone", "Parent phone")}
      {field("parentEmail", "Parent email")}
      <div className="col-span-2 flex items-center gap-2">
        <Button type="submit" disabled={grant.isPending}>
          Grant trial
        </Button>
        <Button type="button" variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
        {grant.error && <span className="text-sm text-destructive">{grant.error.message}</span>}
      </div>
    </form>
  );
}
