"use client";

// Customers (Dec 2026) — upload the old order sheet / Steadfast export. Each
// upload is read first (nothing saved) and its counts shown; "Import" then
// sends the same file again to write.

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDateTime, money } from "@/lib/format";
import { LEGACY_STATUS_LABELS } from "@/lib/customer-list-constants";

type Kind = "sheet" | "courier";
type Summary = Record<string, unknown>;

const MAX_BYTES = 25 * 1024 * 1024;

export function CustomerImportClient({
  recent,
}: {
  recent: { id: number; kind: string; fileName: string; at: string; summary: Summary }[];
}) {
  return (
    <div className="space-y-4">
      <div>
        <Link href="/customers" className="text-sm text-muted-foreground hover:underline">
          ← Customers
        </Link>
        <h1 className="text-2xl font-semibold">Import old customers</h1>
        <p className="text-sm text-muted-foreground">
          Upload the courier export first, then the order sheet, so sheet orders get their
          delivery result. Each file is checked first; nothing is saved until you press Import.
        </p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Uploader
          kind="courier"
          title="1. Steadfast consignment export"
          help="Steadfast portal → Consignments → Export (.xlsx). Gives each parcel's delivery result. Uploading again updates parcels already imported."
        />
        <Uploader
          kind="sheet"
          title="2. Old Google order sheet"
          help="In Google Sheets: File → Download → Microsoft Excel (.xlsx). Every tab with Customer's Contact and Receiver's Contact columns is read. If the whole file is too big, download each order tab as CSV (File → Download → CSV) and pick all the CSV files together. The sheet's Customer Name is the recipient's name, so clients come in without a name; add it after the call. A new upload replaces the previous sheet import; customers and call notes stay."
        />
      </div>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Recent imports</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {recent.length === 0 && <p className="text-muted-foreground">None yet.</p>}
          {recent.map((r) => (
            <div key={r.id} className="flex justify-between gap-2">
              <span>
                {r.kind === "COURIER" ? "Courier" : "Order sheet"} · {r.fileName}
              </span>
              <span className="text-muted-foreground">{formatDateTime(r.at)}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function Uploader({ kind, title, help }: { kind: Kind; title: string; help: string }) {
  const router = useRouter();
  const [files, setFiles] = useState<File[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function send(dryRun: boolean) {
    if (!files.length) return;
    if (files.reduce((n, f) => n + f.size, 0) > MAX_BYTES) {
      toast.error("Files must be 25MB or smaller in total");
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      for (const f of files) form.append("file", f);
      form.set("kind", kind);
      form.set("dryRun", dryRun ? "1" : "0");
      const res = await fetch("/api/customers/import", { method: "POST", body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Import failed");
      setSummary(body.summary);
      setDone(!dryRun);
      if (!dryRun) {
        toast.success("Imported");
        router.refresh();
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{help}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Input
          type="file"
          accept=".xlsx,.csv"
          multiple={kind === "sheet"}
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []));
            setSummary(null);
            setDone(false);
          }}
        />
        <div className="flex gap-2">
          <Button variant="outline" disabled={!files.length || busy} onClick={() => send(true)}>
            {busy && !summary ? "Reading…" : "Check file"}
          </Button>
          {summary && !done && (
            <Button disabled={busy} onClick={() => send(false)}>
              {busy ? "Importing…" : "Import"}
            </Button>
          )}
        </div>
        {summary && (
          <div className="rounded-md border p-3 text-sm">
            <div className="mb-2 font-medium">{done ? "Imported" : "Found in this file"}</div>
            {kind === "sheet" ? <SheetSummary s={summary} /> : <CourierSummary s={summary} />}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const n = (v: unknown) => (typeof v === "number" ? v.toLocaleString("en-IN") : "0");

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function SheetSummary({ s }: { s: Summary }) {
  const tabs =
    (s.tabs as {
      tab: string;
      used: boolean;
      orders: number;
      duplicates: number;
      noNumber: number;
      recipientOnly?: number;
    }[]) ?? [];
  const byStatus = (s.byStatus as Record<string, number>) ?? {};
  const byCountry = Object.entries((s.byCountry as Record<string, number>) ?? {}).sort(
    (a, b) => b[1] - a[1]
  );
  return (
    <div className="space-y-1">
      <Line label="Orders" value={n(s.orders)} />
      <Line label="Dates" value={`${s.dateFrom ?? "?"} → ${s.dateTo ?? "?"}`} />
      <Line label="Clients" value={n(s.clients)} />
      <Line label="  probashi (foreign number)" value={n(s.probashiClients)} />
      <Line label="  local (BD number)" value={n(s.localClients)} />
      <Line label="  number without country code" value={n(s.needsCheckClients)} />
      <Line label="  new / already in CRM" value={`${n(s.newClients)} / ${n(s.existingClients)}`} />
      <Line
        label="Linked to courier"
        value={`${n(s.linkedById)} by Delivery ID, ${n(s.linkedByPhone)} by number`}
      />
      <Line label="Sales (not cancelled)" value={money(Number(s.totalAmount ?? 0))} />
      {Number(s.replacedOrders) > 0 && (
        <Line label="Replaces previous sheet import" value={`${n(s.replacedOrders)} orders`} />
      )}
      <div className="pt-2 text-muted-foreground">Status</div>
      {Object.entries(byStatus).map(([k, v]) => (
        <Line key={k} label={`  ${LEGACY_STATUS_LABELS[k] ?? k}`} value={n(v)} />
      ))}
      <div className="pt-2 text-muted-foreground">Clients by country</div>
      {byCountry.slice(0, 12).map(([k, v]) => (
        <Line key={k} label={`  ${k}`} value={n(v)} />
      ))}
      <div className="pt-2 text-muted-foreground">Tabs</div>
      {tabs.map((t) => (
        <Line
          key={t.tab}
          label={`  ${t.tab}`}
          value={
            t.used
              ? `${n(t.orders)} orders${t.duplicates ? `, ${n(t.duplicates)} repeats` : ""}${
                  t.recipientOnly ? `, ${n(t.recipientOnly)} no buyer number` : ""
                }${t.noNumber ? `, ${n(t.noNumber)} no number` : ""}`
              : "skipped"
          }
        />
      ))}
    </div>
  );
}

function CourierSummary({ s }: { s: Summary }) {
  const byStatus = Object.entries((s.byStatus as Record<string, number>) ?? {}).sort(
    (a, b) => b[1] - a[1]
  );
  return (
    <div className="space-y-1">
      <Line label="Parcels" value={n(s.consignments)} />
      <Line label="  new" value={n(s.newConsignments)} />
      <Line label="Dates" value={`${s.dateFrom ?? "?"} → ${s.dateTo ?? "?"}`} />
      <Line label="Rows without a parcel id" value={n(s.skippedRows)} />
      <Line
        label="Sheet orders linked to a parcel"
        value={`${n(s.linkedOrdersBefore)} → ${n(s.linkedOrdersAfter)}`}
      />
      <div className="pt-2 text-muted-foreground">Delivery status</div>
      {byStatus.map(([k, v]) => (
        <Line key={k} label={`  ${k}`} value={n(v)} />
      ))}
    </div>
  );
}
