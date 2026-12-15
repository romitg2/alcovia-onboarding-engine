"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";

type Template = { key: string; subject: string | null; body: string };

export function TemplateEditor({ template }: { template: Template }) {
  const [subject, setSubject] = useState(template.subject ?? "");
  const [body, setBody] = useState(template.body);
  const save = trpc.admin.updateTemplate.useMutation();

  return (
    <div className="space-y-1 rounded-lg border p-3">
      <div className="text-xs font-semibold">{template.key}</div>
      <Input placeholder="Email subject (optional)" value={subject} onChange={(e) => setSubject(e.target.value)} />
      <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={2} />
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          variant="outline"
          disabled={save.isPending}
          onClick={() => save.mutate({ key: template.key, subject: subject || null, body })}
        >
          Save
        </Button>
        {save.isSuccess && <span className="text-xs text-muted-foreground">Saved.</span>}
        {save.error && <span className="text-xs text-destructive">{save.error.message}</span>}
      </div>
    </div>
  );
}
