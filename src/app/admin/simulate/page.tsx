"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";

type Signed = { body: string; signature: string };

export default function SimulatePage() {
  const utils = trpc.useUtils();
  const [form, setForm] = useState({
    paymentId: "pay_demo_1",
    studentName: "Meera Shah",
    parentName: "Anita Shah",
    parentPhone: "+919812345678",
    parentEmail: "anita@example.com",
  });
  const [last, setLast] = useState<Signed | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const sign = trpc.admin.signMockWebhook.useMutation();

  // POST to the real webhook route, exactly as Razorpay would.
  async function post(signed: Signed, label: string) {
    const response = await fetch("/api/webhooks/razorpay", {
      method: "POST",
      headers: { "content-type": "application/json", "x-razorpay-signature": signed.signature },
      body: signed.body,
    });
    const text = await response.text();
    setLog((lines) => [`${label}: HTTP ${response.status} ${text}`, ...lines]);
    utils.invalidate();
  }

  async function fire() {
    const signed = await sign.mutateAsync(form);
    setLast(signed);
    await post(signed, `Webhook ${form.paymentId}`);
  }

  const field = (key: keyof typeof form, label: string) => (
    <div>
      <Label htmlFor={key}>{label}</Label>
      <Input id={key} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </div>
  );

  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-xl font-semibold">Simulate a payment</h1>
      <p className="text-sm text-muted-foreground">
        Fires a signed mock Razorpay webhook at <code>/api/webhooks/razorpay</code>. Magic values: a phone ending in{" "}
        <code>1111</code> fails on WhatsApp and falls back to SMS, a phone ending in <code>0000</code> is an invalid
        number, and an email containing <code>bounce</code> bounces.
      </p>
      <div className="grid grid-cols-2 gap-3">
        {field("paymentId", "Payment id")}
        {field("studentName", "Student name")}
        {field("parentName", "Parent name")}
        {field("parentPhone", "Parent phone")}
        {field("parentEmail", "Parent email")}
      </div>
      <div className="flex gap-2">
        <Button onClick={fire} disabled={sign.isPending}>
          Fire webhook
        </Button>
        <Button variant="outline" disabled={!last} onClick={() => last && post(last, "Same webhook again")}>
          Send the same webhook again
        </Button>
        <Button
          variant="outline"
          onClick={() => last && post({ ...last, signature: "tampered" }, "Bad signature")}
          disabled={!last}
        >
          Send with a bad signature
        </Button>
      </div>
      {sign.error && <p className="text-sm text-destructive">{sign.error.message}</p>}
      <ul className="space-y-1 font-mono text-xs">
        {log.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
