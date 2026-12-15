"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

const EMPTY = { studentName: "", parentName: "", parentPhone: "", parentEmail: "" };

export function GrantTrial() {
  const utils = trpc.useUtils();
  const [open, setOpen] = useState(false);
  // Created once when the dialog opens. A double click sends the same id, so one student is created.
  const [requestId, setRequestId] = useState("");
  const [form, setForm] = useState(EMPTY);
  const grant = trpc.admin.grantTrial.useMutation({
    onSuccess: () => {
      setOpen(false);
      setForm(EMPTY);
      utils.invalidate();
    },
  });

  const field = (key: keyof typeof EMPTY, label: string, type = "text") => (
    <div>
      <Label htmlFor={`trial-${key}`}>{label}</Label>
      <Input
        id={`trial-${key}`}
        type={type}
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        required
      />
    </div>
  );

  return (
    <>
      <Button
        onClick={() => {
          setRequestId(crypto.randomUUID());
          grant.reset();
          setOpen(true);
        }}
      >
        Grant trial
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Grant a trial</DialogTitle>
            <DialogDescription>
              Starts onboarding exactly like a payment: the parent gets the form link and a CRO is assigned.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              grant.mutate({ requestId, ...form });
            }}
          >
            {field("studentName", "Student name")}
            {field("parentName", "Parent name")}
            {field("parentPhone", "Parent phone")}
            {field("parentEmail", "Parent email", "email")}
            {grant.error && <p className="text-sm text-destructive">{grant.error.message}</p>}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={grant.isPending}>
                Start onboarding
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
