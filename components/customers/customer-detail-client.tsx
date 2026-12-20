"use client";

// Customers (Dec 2026) — one customer: totals, who they send to, every order
// (CRM and old sheet), and the follow-up call log with "log a call".

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { money, formatDate, formatDateTime } from "@/lib/format";
import {
  FOLLOW_UP_LABELS,
  FOLLOW_UP_OUTCOMES,
  LEGACY_STATUS_LABELS,
  waLink,
  type FollowUpOutcomeValue,
} from "@/lib/customer-list-constants";
import type { CustomerDetail } from "@/lib/customer-list";

const GOOD = new Set(["DELIVERED", "COMPLETED", "PARTLY_DELIVERED"]);
const BAD = new Set(["CANCELLED", "RETURNED", "REFUNDED"]);

export function CustomerDetailClient({
  customer,
  canEdit,
}: {
  customer: CustomerDetail;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [logOpen, setLogOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const real = customer.orders.filter((o) => o.status !== "LEAD" && o.status !== "DRAFT");
  const spent = real.filter((o) => !BAD.has(o.status)).reduce((s, o) => s + o.amount, 0);
  const wa = waLink(customer.phone);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Link href="/customers" className="text-sm text-muted-foreground hover:underline">
            ← Customers
          </Link>
          <h1 className="text-2xl font-semibold">{customer.name || "(name not known)"}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono">{customer.phone}</span>
            <Badge variant="outline">{customer.country}</Badge>
            {customer.isLocal && <Badge variant="outline">Local buyer</Badge>}
            {customer.phoneNeedsCheck && (
              <Badge variant="outline" className="text-amber-700">
                Number has no country code
              </Badge>
            )}
            {customer.source === "IMPORT" && (
              <Badge variant="outline" className="text-muted-foreground">
                From old sheet
              </Badge>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {customer.phone.startsWith("+") && (
            <Button variant="outline" asChild>
              <a href={`tel:${customer.phone}`}>Call</a>
            </Button>
          )}
          {wa && (
            <Button variant="outline" asChild>
              <a href={wa} target="_blank" rel="noreferrer">
                WhatsApp
              </a>
            </Button>
          )}
          {canEdit && (
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              Edit
            </Button>
          )}
          <Button onClick={() => setLogOpen(true)}>Log a call</Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Orders" value={String(real.length)} />
        <Stat label="Spent" value={money(Math.round(spent))} />
        <Stat
          label="Next follow-up"
          value={customer.nextFollowUpAt ? formatDate(customer.nextFollowUpAt) : "—"}
        />
        <Stat
          label="Last call"
          value={customer.lastContactedAt ? formatDate(customer.lastContactedAt) : "—"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Orders</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Product</TableHead>
                  <TableHead>Recipient</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {customer.orders.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                      No orders.
                    </TableCell>
                  </TableRow>
                )}
                {customer.orders.map((o) => (
                  <TableRow key={`${o.kind}-${o.id}`}>
                    <TableCell className="whitespace-nowrap text-sm">
                      {o.date ? formatDate(o.date) : "—"}
                      <div className="text-xs text-muted-foreground">
                        {o.kind === "crm" ? (
                          <Link href={`/orders/${o.id}`} className="hover:underline">
                            {o.ref}
                          </Link>
                        ) : (
                          o.ref
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[16rem] text-sm">
                      {o.product ?? "—"}
                      {o.occasion && (
                        <div className="text-xs text-muted-foreground">{o.occasion}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm">
                      {o.recipientName ?? ""}
                      <div className="font-mono text-xs text-muted-foreground">
                        {o.recipientPhone ?? ""}
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-sm">{money(Math.round(o.amount))}</TableCell>
                    <TableCell className="text-sm">
                      <Badge
                        variant="outline"
                        className={
                          GOOD.has(o.status)
                            ? "text-green-700"
                            : BAD.has(o.status)
                              ? "text-red-700"
                              : ""
                        }
                      >
                        {o.kind === "sheet" ? LEGACY_STATUS_LABELS[o.status] ?? o.status : o.status}
                      </Badge>
                      {o.courierStatus && (
                        <div className="text-xs text-muted-foreground">
                          Courier: {o.courierStatus}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Sends to</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              {customer.recipients.length === 0 && (
                <p className="text-muted-foreground">No recipient numbers.</p>
              )}
              {customer.recipients.map((r) => (
                <div key={r.phone} className="flex justify-between gap-2">
                  <div>
                    <div>{r.name || "—"}</div>
                    <div className="font-mono text-xs text-muted-foreground">{r.phone}</div>
                  </div>
                  <div className="text-right text-xs text-muted-foreground">
                    {r.orders} order{r.orders > 1 ? "s" : ""}
                    {r.lastAt && <div>{formatDate(r.lastAt)}</div>}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Follow-up calls</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {customer.followUps.length === 0 && (
                <p className="text-muted-foreground">No calls logged yet.</p>
              )}
              {customer.followUps.map((f) => (
                <div key={f.id} className="border-b pb-2 last:border-0">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">
                      {FOLLOW_UP_LABELS[f.outcome as FollowUpOutcomeValue] ?? f.outcome}
                    </span>
                    <span className="text-xs text-muted-foreground">{formatDateTime(f.at)}</span>
                  </div>
                  {f.note && <p className="mt-1 whitespace-pre-wrap">{f.note}</p>}
                  <div className="mt-1 text-xs text-muted-foreground">
                    {f.by}
                    {f.nextFollowUpAt && ` · next call ${formatDate(f.nextFollowUpAt)}`}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>

      {logOpen && (
        <LogCallDialog
          customer={customer}
          onClose={() => setLogOpen(false)}
          onSaved={() => {
            setLogOpen(false);
            router.refresh();
          }}
        />
      )}
      {editOpen && (
        <EditCustomerDialog
          customer={customer}
          onClose={() => setEditOpen(false)}
          onSaved={() => {
            setEditOpen(false);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="py-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-lg font-semibold">{value}</div>
      </CardContent>
    </Card>
  );
}

function plusDays(days: number): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function LogCallDialog({
  customer,
  onClose,
  onSaved,
}: {
  customer: CustomerDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [outcome, setOutcome] = useState<FollowUpOutcomeValue>("NO_ANSWER");
  const [note, setNote] = useState("");
  const [next, setNext] = useState(plusDays(3));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch(`/api/customers/${customer.id}/follow-ups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outcome, note, nextFollowUpAt: next || null }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save");
      toast.success("Call logged");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Log a call</DialogTitle>
          <DialogDescription>
            {customer.name || "(name not known)"} · {customer.phone}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label>What happened</Label>
            <Select
              value={outcome}
              onValueChange={(v) => {
                const o = v as FollowUpOutcomeValue;
                setOutcome(o);
                if (o === "NOT_INTERESTED" || o === "WRONG_NUMBER") setNext("");
                else if (o === "ORDERED") setNext(plusDays(30));
                else if (o === "NO_ANSWER") setNext(plusDays(3));
              }}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FOLLOW_UP_OUTCOMES.map((o) => (
                  <SelectItem key={o} value={o}>
                    {FOLLOW_UP_LABELS[o]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1">
            <Label>Note</Label>
            <Textarea
              rows={3}
              placeholder="What they said, what to offer next time…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <Label>Next call on</Label>
            <Input type="date" value={next} onChange={(e) => setNext(e.target.value)} />
            <p className="text-xs text-muted-foreground">Leave empty for no more calls.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EditCustomerDialog({
  customer,
  onClose,
  onSaved,
}: {
  customer: CustomerDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const res = await fetch(`/api/customers/${customer.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), phone: phone.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not save");
      toast.success("Customer updated");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit customer</DialogTitle>
          <DialogDescription>
            Write the number with its country code (e.g. +966…). The country updates from the code.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid gap-1">
            <Label>Number</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
