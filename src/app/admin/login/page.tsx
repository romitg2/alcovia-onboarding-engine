"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

export default function LoginPage() {
  const router = useRouter();
  const utils = trpc.useUtils();
  const [password, setPassword] = useState("");
  const login = trpc.admin.login.useMutation({
    onSuccess: async () => {
      await utils.invalidate();
      router.replace("/admin");
    },
  });

  return (
    <main className="mx-auto mt-24 max-w-sm p-6">
      <h1 className="mb-4 text-xl font-semibold">Admin login</h1>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          login.mutate({ password });
        }}
      >
        <Label htmlFor="password">Password</Label>
        <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <Button type="submit" disabled={login.isPending}>
          Log in
        </Button>
        {login.error && <p className="text-sm text-destructive">{login.error.message}</p>}
      </form>
    </main>
  );
}
