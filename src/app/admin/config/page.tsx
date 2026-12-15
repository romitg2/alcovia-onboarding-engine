"use client";

import { SettingsForm } from "@/components/admin/settings-form";
import { TreeEditor } from "@/components/admin/tree-editor";
import { trpc } from "@/lib/trpc";

// Everything here is a row in Postgres, read at run time. No deploy needed.
export default function ConfigPage() {
  const settings = trpc.admin.settings.useQuery();
  const tree = trpc.admin.tree.useQuery();

  return (
    <div className="space-y-8">
      <h1 className="text-xl font-semibold">Config</h1>

      <section className="space-y-3">
        <h2 className="font-semibold">Reminders and quiet hours</h2>
        {settings.data && <SettingsForm initial={settings.data} />}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold">Question tree</h2>
        {tree.data && <TreeEditor key={tree.data.id} initial={tree.data.definition} version={tree.data.version} />}
      </section>
    </div>
  );
}
