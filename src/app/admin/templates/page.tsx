"use client";

import { TemplateEditor } from "@/components/admin/template-editor";
import { trpc } from "@/lib/trpc";

// Every message the engine can send. Rows in Postgres, read at send time: no deploy needed.
export default function TemplatesPage() {
  const templates = trpc.admin.templates.useQuery();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Message templates</h1>
        <p className="text-sm text-muted-foreground">
          Each card says who gets the message and when. Use the Insert buttons to add a variable such as the
          parent&apos;s name: a misspelt variable cannot be saved. A change applies to the next message written.
        </p>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {templates.data?.map((template) => <TemplateEditor key={template.key} template={template} />)}
      </div>
    </div>
  );
}
