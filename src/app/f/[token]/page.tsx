"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

const PROBLEMS = {
  USED: "This form has already been submitted. Thank you!",
  EXPIRED: "This link has expired. Please ask your Alcovia contact for a new one.",
  INVALID: "This link is not valid. Please use the link from your message.",
};

export default function ParentFormPage() {
  const { token } = useParams<{ token: string }>();
  const form = trpc.parentForm.get.useQuery({ token });
  const submit = trpc.parentForm.submit.useMutation();
  const [studentPhone, setStudentPhone] = useState("");
  const [grade, setGrade] = useState("");
  const [school, setSchool] = useState("");

  if (!form.data) return <Shell>Loading...</Shell>;
  if (submit.isSuccess) {
    return <Shell>Thank you! We have sent the app link. Your child can log in and get started.</Shell>;
  }
  if (form.data.status !== "OPEN") return <Shell>{PROBLEMS[form.data.status]}</Shell>;

  return (
    <Shell>
      <p className="mb-4 text-sm text-muted-foreground">
        A few details so we can set up {form.data.studentFirstName}&apos;s account.
      </p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit.mutate({ token, studentPhone: studentPhone || undefined, grade, school });
        }}
      >
        <div>
          <Label htmlFor="grade">Class</Label>
          <Input id="grade" value={grade} onChange={(e) => setGrade(e.target.value)} required />
        </div>
        <div>
          <Label htmlFor="school">School</Label>
          <Input id="school" value={school} onChange={(e) => setSchool(e.target.value)} required />
        </div>
        <div>
          <Label htmlFor="studentPhone">Student&apos;s phone (optional)</Label>
          <Input id="studentPhone" value={studentPhone} onChange={(e) => setStudentPhone(e.target.value)} />
        </div>
        <Button type="submit" disabled={submit.isPending}>
          Submit
        </Button>
        {submit.error && <p className="text-sm text-destructive">{submit.error.message}</p>}
      </form>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto mt-16 max-w-md p-6">
      <h1 className="mb-2 text-xl font-semibold">Alcovia onboarding form</h1>
      <div className="text-sm">{children}</div>
    </main>
  );
}
