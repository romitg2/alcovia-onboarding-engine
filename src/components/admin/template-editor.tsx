"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { TEMPLATE_INFO, unknownVariables, VARIABLE_HELP } from "@/server/engine/templateInfo";

type Template = { key: string; subject: string | null; body: string };

// One message template: what it is for, its text, and buttons that insert a
// variable at the cursor so nobody has to type {{...}} by hand.
export function TemplateEditor({ template }: { template: Template }) {
  const info = TEMPLATE_INFO[template.key];
  const [subject, setSubject] = useState(template.subject ?? "");
  const [body, setBody] = useState(template.body);
  // Which field the cursor was last in: a variable is inserted there.
  const [target, setTarget] = useState<"subject" | "body">("body");
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const utils = trpc.useUtils();
  // Reload the templates after a save, so "changed" compares against what is now stored.
  const save = trpc.admin.updateTemplate.useMutation({ onSuccess: () => utils.admin.templates.invalidate() });

  const hasSubject = template.subject !== null;
  const unknown = unknownVariables(template.key, `${subject} ${body}`);
  const changed = subject !== (template.subject ?? "") || body !== template.body;

  function insert(name: string) {
    const field = target === "subject" && hasSubject ? subjectRef.current : bodyRef.current;
    if (!field) return;
    const text = `{{${name}}}`;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? field.value.length;
    const next = field.value.slice(0, start) + text + field.value.slice(end);
    if (field === subjectRef.current) setSubject(next);
    else setBody(next);
    // Put the cursor right after the inserted variable, once React has updated the field.
    setTimeout(() => {
      field.focus();
      field.setSelectionRange(start + text.length, start + text.length);
    });
  }

  return (
    <div className="space-y-3 rounded-lg border p-4" data-testid={`template-${template.key}`}>
      <div>
        <div className="font-semibold">{info?.title ?? template.key}</div>
        <div className="font-mono text-xs text-muted-foreground">{template.key}</div>
        {info && (
          <p className="mt-1 text-sm text-muted-foreground">
            <strong>To:</strong> {info.sentTo}. <strong>When:</strong> {info.when}
          </p>
        )}
      </div>

      {hasSubject && (
        <div>
          <Label htmlFor={`${template.key}-subject`}>Email subject</Label>
          <Input
            id={`${template.key}-subject`}
            ref={subjectRef}
            value={subject}
            onFocus={() => setTarget("subject")}
            onChange={(e) => setSubject(e.target.value)}
          />
        </div>
      )}
      <div>
        <Label htmlFor={`${template.key}-body`}>Message</Label>
        <Textarea
          id={`${template.key}-body`}
          ref={bodyRef}
          rows={3}
          value={body}
          onFocus={() => setTarget("body")}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="text-muted-foreground">Insert:</span>
        {(info?.variables ?? Object.keys(VARIABLE_HELP)).map((name) => (
          <button
            key={name}
            type="button"
            title={VARIABLE_HELP[name]}
            className="rounded-full border bg-muted px-2 py-0.5 font-mono hover:bg-accent"
            onClick={() => insert(name)}
          >
            {name}
          </button>
        ))}
      </div>

      {unknown.length > 0 && (
        <p className="text-sm text-destructive">
          Unknown variable: {unknown.map((name) => `{{${name}}}`).join(", ")}. Use the Insert buttons above.
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button
          size="sm"
          disabled={save.isPending || unknown.length > 0 || !changed || body.trim() === ""}
          onClick={() => save.mutate({ key: template.key, subject: hasSubject ? subject : null, body })}
        >
          Save
        </Button>
        {save.isSuccess && !changed && <span className="text-xs text-muted-foreground">Saved.</span>}
        {save.error && <span className="text-xs text-destructive">{save.error.message}</span>}
      </div>
    </div>
  );
}
