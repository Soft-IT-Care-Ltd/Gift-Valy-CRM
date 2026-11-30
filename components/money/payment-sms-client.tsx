"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { money, formatDateTime } from "@/lib/format";
import { PAYMENT_METHOD_LABELS, type PaymentMethodValue } from "@/lib/order-constants";

type Status = "waiting" | "problem" | "verified";

export interface PaymentSmsRow {
  id: number;
  status: Status;
  provider: PaymentMethodValue;
  transactionId: string;
  amount: number;
  senderNumber: string | null;
  time: string;
  orderNo: string | null;
  problem: string | null;
  pastedBy: string;
  rawText: string;
}

const TABS: { key: Status; label: string; empty: string }[] = [
  { key: "waiting", label: "Waiting", empty: "No message is waiting for a payment entry." },
  { key: "problem", label: "Not matched", empty: "No mismatches." },
  { key: "verified", label: "Verified", empty: "No verified messages yet." },
];

export function PaymentSmsClient({ rows }: { rows: PaymentSmsRow[] }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [skipped, setSkipped] = useState<{ text: string; reason: string }[]>([]);
  const [tab, setTab] = useState<Status>("waiting");
  const [search, setSearch] = useState("");

  const q = search.trim().toLowerCase();
  const found = q
    ? rows.filter((r) =>
        [r.transactionId, r.senderNumber, r.orderNo, String(r.amount)].some((v) =>
          v?.toLowerCase().includes(q)
        )
      )
    : rows;
  const visible = found.filter((r) => r.status === tab);

  async function submit() {
    setSaving(true);
    const res = await fetch("/api/payment-sms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    setSaving(false);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(data?.error ?? "Failed to save the messages");
      return;
    }
    toast.success(
      [
        `${data.added} new`,
        `${data.verified} verified`,
        data.duplicates > 0 ? `${data.duplicates} already saved` : null,
        data.skipped.length > 0 ? `${data.skipped.length} not accepted` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    );
    setSkipped(data.skipped);
    setText("");
    router.refresh();
  }

  async function remove(row: PaymentSmsRow) {
    if (!confirm(`Remove the ${money(row.amount)} message (${row.transactionId})?`)) return;
    const res = await fetch(`/api/payment-sms/${row.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to remove");
      return;
    }
    toast.success("Message removed");
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Payment SMS</h1>
        <p className="text-sm text-muted-foreground">
          Paste the bKash / Nagad money-received messages from your phone. When a
          payment entry has the same transaction ID and amount, it is verified
          automatically.
        </p>
      </div>

      <Card>
        <CardContent className="space-y-3">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={6}
            aria-label="Payment messages"
            placeholder={"Paste one or many messages here, each starting on a new line.\n\nYou have received Tk 200.00 from 01XXXXXXXXX. Fee Tk 0.00. Balance Tk … TrxID ………… at 30/11/2026 14:33"}
          />
          <Button onClick={submit} disabled={saving || !text.trim()}>
            {saving ? "Checking…" : "Add messages"}
          </Button>
          {skipped.length > 0 && (
            <div className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm">
              <p className="font-medium text-destructive">Not accepted ({skipped.length})</p>
              {skipped.map((s, i) => (
                <div key={i}>
                  <p>{s.reason}</p>
                  <p className="line-clamp-2 break-all text-xs text-muted-foreground">{s.text}</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        {TABS.map((t) => (
          <Button
            key={t.key}
            size="sm"
            variant={tab === t.key ? "default" : "outline"}
            onClick={() => setTab(t.key)}
          >
            {t.label} ({found.filter((r) => r.status === t.key).length})
          </Button>
        ))}
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search TrxID, number, amount, order"
          className="w-full sm:ml-auto sm:w-72"
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{TABS.find((t) => t.key === tab)!.label}</CardTitle>
          <CardDescription>
            {tab === "waiting"
              ? "No payment entry has this transaction ID yet."
              : tab === "problem"
                ? "A payment entry has this transaction ID, but it could not be verified."
                : "Matched with a payment entry (latest 200)."}
          </CardDescription>
        </CardHeader>
        <CardContent className="divide-y">
          {visible.map((r) => (
            <div key={r.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-lg font-semibold">{money(r.amount)}</span>
                <Badge variant="outline">{PAYMENT_METHOD_LABELS[r.provider]}</Badge>
                <span className="font-mono text-sm">{r.transactionId}</span>
                <Badge
                  variant={
                    r.status === "verified" ? "secondary" : r.status === "problem" ? "destructive" : "outline"
                  }
                >
                  {r.status === "verified" ? "Verified" : r.status === "problem" ? "Not matched" : "Waiting"}
                </Badge>
                {r.orderNo && <span className="font-mono text-sm">{r.orderNo}</span>}
                {r.status !== "verified" && (
                  <Button variant="ghost" size="sm" className="ml-auto" onClick={() => remove(r)}>
                    Remove
                  </Button>
                )}
              </div>
              {r.problem && <p className="text-sm text-destructive">{r.problem}</p>}
              <p className="text-xs text-muted-foreground">
                {r.senderNumber ? `From ${r.senderNumber} · ` : ""}
                {formatDateTime(r.time)} · pasted by {r.pastedBy}
              </p>
              <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">Full message</summary>
                <p className="whitespace-pre-wrap break-all pt-1">{r.rawText}</p>
              </details>
            </div>
          ))}
          {visible.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {q ? "Nothing matches the search." : TABS.find((t) => t.key === tab)!.empty}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
