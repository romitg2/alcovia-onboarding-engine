"use client";

import { useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";

const PROBLEMS = {
  USED: "This link is no longer valid.",
  EXPIRED: "This link has expired. Please ask your Alcovia contact for a new one.",
  INVALID: "This link is not valid. Please use the link from your message.",
};

// A stand-in for the real student app.
export default function StudentAppPage() {
  const { token } = useParams<{ token: string }>();
  const utils = trpc.useUtils();
  const app = trpc.studentApp.get.useQuery({ token });
  const login = trpc.studentApp.login.useMutation({ onSuccess: () => utils.studentApp.invalidate() });

  if (!app.data) return <Shell>Loading...</Shell>;
  if (app.data.status !== "OPEN") return <Shell>{PROBLEMS[app.data.status]}</Shell>;

  if (app.data.stage === "AWAITING_FIRST_LOGIN") {
    return (
      <Shell>
        <p className="mb-4">Hi {app.data.firstName}! Log in to get started.</p>
        <Button onClick={() => login.mutate({ token })} disabled={login.isPending}>
          Log in
        </Button>
        {login.error && <p className="mt-2 text-destructive">{login.error.message}</p>}
      </Shell>
    );
  }

  return (
    <Shell>
      <p>Welcome, {app.data.firstName}. You are logged in.</p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto mt-16 max-w-md p-6">
      <h1 className="mb-2 text-xl font-semibold">Alcovia (mock student app)</h1>
      <div className="text-sm">{children}</div>
    </main>
  );
}
