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
  const refresh = { onSuccess: () => utils.studentApp.invalidate() };
  const app = trpc.studentApp.get.useQuery({ token });
  const login = trpc.studentApp.login.useMutation(refresh);
  const answer = trpc.studentApp.answer.useMutation(refresh);
  const studyLog = trpc.studentApp.submitStudyLog.useMutation(refresh);

  if (!app.data) return <Shell>Loading...</Shell>;
  if (app.data.status !== "OPEN") return <Shell>{PROBLEMS[app.data.status]}</Shell>;
  const { firstName, stage, question, content, loggedToday } = app.data;

  if (stage === "AWAITING_FIRST_LOGIN") {
    return (
      <Shell>
        <p className="mb-4">Hi {firstName}! Log in to get started.</p>
        <Button onClick={() => login.mutate({ token })} disabled={login.isPending}>
          Log in
        </Button>
        {login.error && <p className="mt-2 text-destructive">{login.error.message}</p>}
      </Shell>
    );
  }

  if (stage === "ONBOARDING_QUESTIONS" && question) {
    return (
      <Shell>
        <p className="mb-3 font-medium">{question.text}</p>
        <div className="flex flex-wrap gap-2">
          {question.options.map((option) => (
            <Button
              key={option}
              variant="outline"
              disabled={answer.isPending}
              onClick={() => answer.mutate({ token, questionId: question.id, value: option })}
            >
              {option}
            </Button>
          ))}
        </div>
        {answer.error && <p className="mt-2 text-destructive">{answer.error.message}</p>}
      </Shell>
    );
  }

  return (
    <Shell>
      <p className="mb-3">You are all set, {firstName}. Here is what we picked for you:</p>
      <ul className="list-disc pl-5">
        {content.map((title) => (
          <li key={title}>{title}</li>
        ))}
        <li>Your daily study log</li>
      </ul>
      <div className="mt-4">
        {loggedToday ? (
          <p>Today&apos;s study log is submitted. Nice work!</p>
        ) : (
          <Button onClick={() => studyLog.mutate({ token })} disabled={studyLog.isPending}>
            Submit today&apos;s study log
          </Button>
        )}
        {studyLog.error && <p className="mt-2 text-destructive">{studyLog.error.message}</p>}
      </div>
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
