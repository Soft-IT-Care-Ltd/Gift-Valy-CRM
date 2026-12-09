"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money } from "@/lib/format";
import { COST_TYPE_LABELS, type CategoryOption } from "@/lib/expense-constants";
import type { WalletOption } from "@/lib/wallet";
import type { FixedCostRow } from "@/lib/fixed-costs";

const NO_WALLET = "none";

function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

interface Line {
  checked: boolean;
  amount: string;
  walletId: string;
}

interface FormState {
  id: number | null;
  name: string;
  categoryId: string;
  amount: string;
  walletId: string;
  dayOfMonth: string;
  notes: string;
}

const EMPTY_FORM: FormState = { id: null, name: "", categoryId: "", amount: "", walletId: NO_WALLET, dayOfMonth: "1", notes: "" };

export function FixedCostsClient({
  month,
  thisMonth,
  costs,
  categories,
  wallets,
}: {
  month: string;
  thisMonth: string;
  costs: FixedCostRow[];
  categories: CategoryOption[];
  wallets: WalletOption[];
}) {
  const router = useRouter();
  // Per-row choices for "Add month"; rows without an entry (a cost added or
  // edited since) fall back to the cost's own defaults.
  const [lines, setLines] = useState<Record<number, Line>>({});
  const lineOf = (c: FixedCostRow): Line =>
    lines[c.id] ?? {
      checked: true,
      amount: String(c.amount),
      walletId: c.walletId ? String(c.walletId) : NO_WALLET,
    };
  const [posting, setPosting] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);

  const open = costs.filter((c) => !c.posted && c.isActive);
  const chosen = open.filter((c) => lineOf(c).checked);
  const chosenTotal = chosen.reduce((s, c) => s + (Number(lineOf(c).amount) || 0), 0);
  const postedTotal = costs.reduce((s, c) => s + (c.posted?.amount ?? 0), 0);
  const activeTotal = costs.filter((c) => c.isActive).reduce((s, c) => s + c.amount, 0);

  function setLine(c: FixedCostRow, patch: Partial<Line>) {
    setLines((prev) => ({ ...prev, [c.id]: { ...(prev[c.id] ?? lineOf(c)), ...patch } }));
  }

  function goMonth(m: string) {
    router.push(`/money/fixed-costs${m === thisMonth ? "" : `?month=${m}`}`);
  }

  async function postMonth() {
    if (chosen.some((c) => !(Number(lineOf(c).amount) > 0))) {
      toast.error("Every chosen cost needs an amount above zero");
      return;
    }
    setPosting(true);
    const res = await fetch("/api/fixed-costs/post-month", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        month,
        lines: chosen.map((c) => ({
          fixedCostId: c.id,
          amount: Number(lineOf(c).amount),
          walletId: lineOf(c).walletId === NO_WALLET ? null : Number(lineOf(c).walletId),
        })),
      }),
    });
    setPosting(false);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(data?.error ?? "Failed to add the month's costs");
      return;
    }
    toast.success(`${data.created} cost${data.created === 1 ? "" : "s"} added to ${monthLabel(month)} — ${money(data.total)}`);
    router.refresh();
  }

  async function undo(c: FixedCostRow) {
    if (!c.posted) return;
    if (!confirm(`Remove ${c.name} (${money(c.posted.amount)}) from ${monthLabel(month)}'s expenses?`)) return;
    const res = await fetch(`/api/fixed-costs/posted/${c.posted.expenseId}`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(data?.error ?? "Failed to remove");
      return;
    }
    toast.success(`${c.name} removed from ${monthLabel(month)}`);
    router.refresh();
  }

  async function saveForm() {
    if (!form) return;
    if (!form.name.trim() || !form.categoryId || !(Number(form.amount) > 0)) {
      toast.error("Name, category and an amount above zero are required");
      return;
    }
    setSaving(true);
    const body = {
      name: form.name.trim(),
      categoryId: Number(form.categoryId),
      amount: Number(form.amount),
      walletId: form.walletId === NO_WALLET ? null : Number(form.walletId),
      dayOfMonth: Math.min(Math.max(Number(form.dayOfMonth) || 1, 1), 31),
      notes: form.notes.trim() || null,
    };
    const res = await fetch(form.id ? `/api/fixed-costs/${form.id}` : "/api/fixed-costs", {
      method: form.id ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setSaving(false);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(data?.error ?? "Failed to save");
      return;
    }
    toast.success(form.id ? "Fixed cost updated" : "Fixed cost added");
    if (form.id) {
      const id = form.id;
      setLines((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    }
    setForm(null);
    router.refresh();
  }

  async function toggleActive(c: FixedCostRow) {
    const res = await fetch(`/api/fixed-costs/${c.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !c.isActive }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to update");
      return;
    }
    router.refresh();
  }

  async function remove(c: FixedCostRow) {
    if (!confirm(`Delete the fixed cost "${c.name}"? Months already added stay in the expenses.`)) return;
    const res = await fetch(`/api/fixed-costs/${c.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      toast.error(data?.error ?? "Failed to delete");
      return;
    }
    toast.success(data?.deactivated ? `${c.name} switched off (it has months on record)` : `${c.name} deleted`);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Monthly fixed costs</h1>
          <p className="text-sm text-muted-foreground">
            মাসের fixed খরচগুলো (ভাড়া, বেতন, ইন্টারনেট…) একবার লিস্টে রাখুন, তারপর প্রতি মাসে এক ক্লিকে সব expense-এ যোগ করুন।
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link href="/money/cash-flow">Income vs expense</Link>
          </Button>
          <Button onClick={() => setForm({ ...EMPTY_FORM, categoryId: String(categories.find((c) => c.costType === "FIXED")?.id ?? "") })}>
            + New fixed cost
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle>{monthLabel(month)}</CardTitle>
            <CardDescription>
              Added {money(postedTotal)} · Monthly list total {money(activeTotal)}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => goMonth(shiftMonth(month, -1))} aria-label="Previous month">
              ‹
            </Button>
            <Input
              type="month"
              value={month}
              onChange={(e) => e.target.value && goMonth(e.target.value)}
              className="w-40"
            />
            <Button variant="outline" size="sm" onClick={() => goMonth(shiftMonth(month, 1))} aria-label="Next month">
              ›
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          {costs.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No fixed costs yet — add rent, salaries, internet… with “+ New fixed cost”.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-8" />
                    <TableHead>Cost</TableHead>
                    <TableHead>Day</TableHead>
                    <TableHead>Paid via</TableHead>
                    <TableHead className="text-right">Amount (৳)</TableHead>
                    <TableHead>{monthLabel(month)}</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {costs.map((c) => {
                    const line = lineOf(c);
                    const editable = c.isActive && !c.posted;
                    return (
                      <TableRow key={c.id} className={c.isActive ? "" : "opacity-60"}>
                        <TableCell>
                          {editable && (
                            <Checkbox
                              checked={line.checked}
                              onCheckedChange={(v) => setLine(c, { checked: v === true })}
                              aria-label={`Add ${c.name}`}
                            />
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="font-medium">{c.name}</div>
                          <div className="text-xs text-muted-foreground">
                            {c.categoryName}
                            {c.notes ? ` · ${c.notes}` : ""}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm whitespace-nowrap">{c.dayOfMonth}</TableCell>
                        <TableCell className="min-w-[150px]">
                          {editable ? (
                            <Select value={line.walletId} onValueChange={(v) => setLine(c, { walletId: v })}>
                              <SelectTrigger className="h-8">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={NO_WALLET}>Unassigned</SelectItem>
                                {wallets.map((w) => (
                                  <SelectItem key={w.id} value={String(w.id)}>
                                    {w.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className="text-sm">{c.walletName ?? "—"}</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          {editable ? (
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              className="ml-auto h-8 w-28 text-right"
                              value={line.amount}
                              onChange={(e) => setLine(c, { amount: e.target.value })}
                            />
                          ) : (
                            <span className="text-sm">{money(c.posted?.amount ?? c.amount)}</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {c.posted ? (
                            <div className="flex items-center gap-2">
                              <Badge className="bg-emerald-600 text-white hover:bg-emerald-600">✓ Added</Badge>
                              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => undo(c)}>
                                Undo
                              </Button>
                            </div>
                          ) : c.isActive ? (
                            <Badge variant="outline" className="border-amber-500 text-amber-700 dark:text-amber-300">
                              Not added
                            </Badge>
                          ) : (
                            <Badge variant="outline">Off</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setForm({
                                id: c.id,
                                name: c.name,
                                categoryId: String(c.categoryId),
                                amount: String(c.amount),
                                walletId: c.walletId ? String(c.walletId) : NO_WALLET,
                                dayOfMonth: String(c.dayOfMonth),
                                notes: c.notes ?? "",
                              })
                            }
                          >
                            Edit
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => toggleActive(c)}>
                            {c.isActive ? "Turn off" : "Turn on"}
                          </Button>
                          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => remove(c)}>
                            Delete
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
          {open.length > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-3">
              <span className="text-sm text-muted-foreground">
                {chosen.length} of {open.length} chosen · {money(chosenTotal)}
              </span>
              <Button onClick={postMonth} disabled={posting || chosen.length === 0}>
                {posting ? "Adding…" : `Add ${chosen.length} cost${chosen.length === 1 ? "" : "s"} to ${monthLabel(month)}`}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={form != null} onOpenChange={(v) => !v && setForm(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{form?.id ? "Edit fixed cost" : "New fixed cost"}</DialogTitle>
            <DialogDescription>
              The amount is the usual monthly figure — you can still change it each month before adding.
            </DialogDescription>
          </DialogHeader>
          {form && (
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label className="text-xs">Name</Label>
                <Input placeholder="e.g. Office rent" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Category</Label>
                <Select value={form.categoryId} onValueChange={(v) => setForm({ ...form, categoryId: v })}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select category" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((c) => (
                      <SelectItem key={c.id} value={String(c.id)}>
                        {c.name} · {COST_TYPE_LABELS[c.costType]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label className="text-xs">Monthly amount (৳)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label className="text-xs">Day of month</Label>
                  <Input
                    type="number"
                    min="1"
                    max="31"
                    value={form.dayOfMonth}
                    onChange={(e) => setForm({ ...form, dayOfMonth: e.target.value })}
                  />
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Usually paid via (wallet)</Label>
                <Select value={form.walletId} onValueChange={(v) => setForm({ ...form, walletId: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_WALLET}>Unassigned</SelectItem>
                    {wallets.map((w) => (
                      <SelectItem key={w.id} value={String(w.id)}>
                        {w.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label className="text-xs">Note (optional)</Label>
                <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>
              Cancel
            </Button>
            <Button onClick={saveForm} disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
