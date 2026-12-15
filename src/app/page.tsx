"use client";

import { trpc } from "@/lib/trpc";

export default function Home() {
  const health = trpc.health.useQuery();
  return (
    <main className="p-8">
      <h1 className="text-xl font-semibold">Alcovia onboarding engine</h1>
      <p className="text-sm text-muted-foreground">
        API: {health.isLoading ? "checking..." : health.data?.ok ? "ok" : "down"}
      </p>
    </main>
  );
}
