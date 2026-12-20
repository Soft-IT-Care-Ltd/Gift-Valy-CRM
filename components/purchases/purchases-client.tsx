"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { money, formatDate } from "@/lib/format";
import { DateFilter } from "@/components/ui/date-filter";
import { detectPreset } from "@/lib/date-filter";
import type { WalletOption } from "@/lib/wallet";
import type { PurchaseDues, PurchaseDueRow } from "@/lib/purchases";
import {
  PURCHASE_PAYMENT_STATUSES,
  PURCHASE_PAYMENT_STATUS_LABELS,
  type PurchasePaymentStatusValue,
} from "@/lib/stock-constants";

export interface ProductOption {
  id: number;
  sku: string;
  name: string;
  unit: string;
  avgCost: number;
  stockQty: number;
}

export interface PurchaseRow {
  id: number;
  supplierName: string;
  purchaseDate: string;
  dueDate: string | null;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentStatus: string;
  /** 9 Dec 2026 — transport paid with the purchase (its own expense). */
  transportCost: number;
  notes: string | null;
  items: {
    sku: string;
    name: string;
    unit: string;
    qty: number;
    unitCost: number;
    lineTotal: number;
  }[];
}

interface DraftLine {
  productId: string;
  qty: string;
  unitCost: string;
}

/** 20 Dec 2026 — a hand-typed line: bought, but not in the product list. */
interface ExtraLine {
  name: string;
  qty: string;
  unitCost: string;
}

/** 20 Dec 2026 — a saved requirement sheet / purchase draft. */
export interface PurchaseDraftRow {
  id: number;
  title: string | null;
  supplierName: string;
  purchaseDate: string | null;
  notes: string | null;
  lines: { productId: number; qty: number; unitCost: number | null }[];
  extras: { name: string; qty: number; unitCost: number | null }[];
  updatedAt: string;
  /** Goods total of the priced lines. */
  total: number;
}

const numOrNull = (v: string) => (v.trim() === "" || !(Number(v) >= 0) ? null : Number(v));

const todayDhaka = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

const round2 = (n: number) => Math.round(n * 100) / 100;

function PaymentBadge({ status }: { status: string }) {
  const label =
    PURCHASE_PAYMENT_STATUS_LABELS[status as PurchasePaymentStatusValue] ?? status;
  const variant =
    status === "PAID" ? "secondary" : status === "PARTIAL" ? "outline" : "destructive";
  return <Badge variant={variant}>{label}</Badge>;
}

export function PurchasesClient({
  purchases,
  capped = false,
  from = "",
  to = "",
  products,
  wallets,
  dues,
  vendorNames,
  drafts = [],
}: {
  vendorNames: string[];
  drafts?: PurchaseDraftRow[];
  purchases: PurchaseRow[];
  capped?: boolean;
  from?: string; // applied date filter (YYYY-MM-DD, "" = default this month)
  to?: string;
  products: ProductOption[];
  wallets: WalletOption[];
  dues: PurchaseDues;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [supplierName, setSupplierName] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(todayDhaka());
  const [paymentStatus, setPaymentStatus] =
    useState<PurchasePaymentStatusValue>("PAID");
  const [walletId, setWalletId] = useState("");
  const [partialAmount, setPartialAmount] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [transportCost, setTransportCost] = useState("");
  const [transportWalletId, setTransportWalletId] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([
    { productId: "", qty: "", unitCost: "" },
  ]);
  const [saving, setSaving] = useState(false);
  // 20 Dec 2026 — extra (hand-typed) lines, and the draft being edited.
  const [extras, setExtras] = useState<ExtraLine[]>([]);
  const [draftId, setDraftId] = useState<number | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [sheetBusy, setSheetBusy] = useState<"draft" | "pdf" | "png" | null>(null);

  const productById = useMemo(
    () => new Map(products.map((p) => [String(p.id), p])),
    [products]
  );

  // CORRECTIONS Stock/Purchase §1 — the Requirement Planner's "Pre-fill purchase
  // entry" hands a requisition over via sessionStorage: open the New Purchase
  // dialog pre-filled with the short products (qty = shortage, cost = estimate).
  // Consume it once so a later manual visit starts blank.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem("gv_purchase_prefill");
      if (!raw) return;
      sessionStorage.removeItem("gv_purchase_prefill");
      const data = JSON.parse(raw) as {
        supplierName?: string;
        lines?: { productId: number; qty: number; unitCost: number }[];
        notes?: string;
      };
      if (!data.lines?.length) return;
      setLines(
        data.lines.map((l) => ({
          productId: String(l.productId),
          qty: String(l.qty),
          unitCost: String(l.unitCost),
        }))
      );
      if (data.supplierName) setSupplierName(data.supplierName);
      if (data.notes) setNotes(data.notes);
      setOpen(true);
      toast.info("Pre-filled from the planner — check quantity and price, then save.");
    } catch {
      /* malformed prefill — ignore */
    }
  }, []);

  const total = round2(
    [...lines, ...extras].reduce((s, l) => {
      const q = Number(l.qty);
      const c = Number(l.unitCost);
      return s + (q > 0 && c >= 0 ? q * c : 0);
    }, 0)
  );

  // Cash paid now depends on the chosen status; the rest becomes a supplier due.
  const payingNow =
    paymentStatus === "PAID"
      ? total
      : paymentStatus === "PARTIAL"
        ? Math.min(Math.max(Number(partialAmount) || 0, 0), total)
        : 0;
  const remainingDue = round2(Math.max(total - payingNow, 0));
  const needsWallet = payingNow > 0;
  const needsDueDate = remainingDue > 0;

  function reset() {
    setSupplierName("");
    setPurchaseDate(todayDhaka());
    setPaymentStatus("PAID");
    setWalletId("");
    setPartialAmount("");
    setDueDate("");
    setNotes("");
    setTransportCost("");
    setTransportWalletId("");
    setLines([{ productId: "", qty: "", unitCost: "" }]);
    setExtras([]);
    setDraftId(null);
    setDraftTitle("");
  }

  // ---------- 20 Dec 2026 — drafts + the sheet as PDF / image ----------

  /** The form as a draft / sheet body (prices may be empty). */
  function sheetBody() {
    return {
      title: draftTitle.trim() || null,
      supplierName: supplierName.trim(),
      purchaseDate: purchaseDate || null,
      notes: notes.trim() || null,
      lines: lines
        .filter((l) => l.productId)
        .map((l) => ({
          productId: Number(l.productId),
          qty: Math.max(0, Math.floor(Number(l.qty) || 0)),
          unitCost: numOrNull(l.unitCost),
        })),
      extras: extras
        .filter((x) => x.name.trim())
        .map((x) => ({
          name: x.name.trim(),
          qty: Math.max(0, Math.floor(Number(x.qty) || 0)),
          unitCost: numOrNull(x.unitCost),
        })),
    };
  }

  async function saveDraft() {
    const body = sheetBody();
    if (body.lines.length === 0 && body.extras.length === 0) {
      return toast.error("Add at least one line first");
    }
    setSheetBusy("draft");
    const res = await fetch(draftId ? `/api/purchases/drafts/${draftId}` : "/api/purchases/drafts", {
      method: draftId ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setSheetBusy(null);
    const data = await res.json().catch(() => null);
    if (!res.ok) return toast.error(data?.error ?? "Could not save the draft");
    setDraftId(data.id);
    toast.success("ড্রাফট সেভ হয়েছে / Draft saved — nothing is recorded until you record the purchase");
    router.refresh();
  }

  async function downloadSheet(format: "pdf" | "png", body = sheetBody()) {
    if (body.lines.length === 0 && body.extras.length === 0) {
      return toast.error("Add at least one line first");
    }
    setSheetBusy(format);
    try {
      const res = await fetch(`/api/purchases/sheet?format=${format}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        toast.error(data?.error ?? "Could not make the file");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `requirement-sheet-${(body.purchaseDate ?? todayDhaka()).replace(/-/g, "")}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } finally {
      setSheetBusy(null);
    }
  }

  function openDraft(d: PurchaseDraftRow) {
    reset();
    setDraftId(d.id);
    setDraftTitle(d.title ?? "");
    setSupplierName(d.supplierName);
    if (d.purchaseDate) setPurchaseDate(d.purchaseDate);
    setNotes(d.notes ?? "");
    setLines(
      d.lines.length
        ? d.lines.map((l) => ({
            productId: String(l.productId),
            qty: String(l.qty),
            unitCost: l.unitCost == null ? "" : String(l.unitCost),
          }))
        : [{ productId: "", qty: "", unitCost: "" }]
    );
    setExtras(
      d.extras.map((x) => ({ name: x.name, qty: String(x.qty), unitCost: x.unitCost == null ? "" : String(x.unitCost) }))
    );
    setOpen(true);
  }

  async function deleteDraft(d: PurchaseDraftRow) {
    if (!confirm(`Delete the draft${d.title ? ` "${d.title}"` : ""}?`)) return;
    const res = await fetch(`/api/purchases/drafts/${d.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      return toast.error(data?.error ?? "Could not delete the draft");
    }
    if (draftId === d.id) setDraftId(null);
    toast.success("Draft deleted");
    router.refresh();
  }

  function setExtra(i: number, patch: Partial<ExtraLine>) {
    setExtras((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  // 9 Dec 2026 — list totals (what is shown) + the date filter.
  const sum = (f: (p: PurchaseRow) => number) => round2(purchases.reduce((a, p) => a + f(p), 0));
  const listTotals = {
    goods: sum((p) => p.totalAmount),
    paid: sum((p) => p.paidAmount),
    due: sum((p) => p.dueAmount),
    transport: sum((p) => p.transportCost),
  };
  function applyRange(f: string, t: string) {
    const params = new URLSearchParams();
    if (f) params.set("from", f);
    if (t) params.set("to", t);
    router.push(`/purchases${params.toString() ? `?${params}` : ""}`);
  }
  const transport = Math.max(Number(transportCost) || 0, 0);

  function setLine(i: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  // Prefill unit cost with the current weighted-avg as a sensible starting point.
  function onPickProduct(i: number, productId: string) {
    const p = productById.get(productId);
    setLine(i, {
      productId,
      unitCost: lines[i].unitCost || (p ? String(p.avgCost) : ""),
    });
  }

  function addLine() {
    setLines((prev) => [...prev, { productId: "", qty: "", unitCost: "" }]);
  }

  function removeLine(i: number) {
    setLines((prev) => (prev.length === 1 ? prev : prev.filter((_, j) => j !== i)));
  }

  async function save() {
    const items = lines
      .filter((l) => l.productId && Number(l.qty) > 0)
      .map((l) => ({
        productId: Number(l.productId),
        qty: Number(l.qty),
        unitCost: Number(l.unitCost),
      }));
    // Extra rows with anything typed are used; an untouched row is ignored.
    const usedExtras = extras.filter((x) => x.name.trim() || x.qty.trim() || x.unitCost.trim());
    const extraItems = usedExtras.map((x) => ({
      name: x.name.trim(),
      qty: Number(x.qty),
      unitCost: Number(x.unitCost),
    }));
    if (!supplierName.trim()) return toast.error("Supplier name is required");
    if (items.length === 0 && extraItems.length === 0)
      return toast.error("Add at least one product or extra item line");
    if (
      usedExtras.some(
        (x) => !x.name.trim() || !(Number(x.qty) >= 1) || x.unitCost.trim() === "" || !(Number(x.unitCost) >= 0)
      )
    )
      return toast.error("Every extra item needs a name, a quantity and a price");
    // A draft may have lines without a price; a purchase can't.
    if (lines.some((l) => l.productId && Number(l.qty) > 0 && (l.unitCost.trim() === "" || !(Number(l.unitCost) >= 0))))
      return toast.error("Set the unit price of every product line");
    const ids = new Set(items.map((i) => i.productId));
    if (ids.size !== items.length)
      return toast.error("Duplicate product — merge into one line");
    if (paymentStatus === "PARTIAL" && !(Number(partialAmount) > 0))
      return toast.error("Enter the amount you are paying now");
    if (paymentStatus === "PARTIAL" && payingNow >= total)
      return toast.error("Partial payment must be less than the total — use Paid instead");
    if (needsWallet && !walletId)
      return toast.error("Select the wallet the payment came from");
    if (needsDueDate && !dueDate)
      return toast.error("Set the date the remaining balance is due");

    setSaving(true);
    const res = await fetch("/api/purchases", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        supplierName: supplierName.trim(),
        purchaseDate,
        paidAmount: round2(payingNow),
        walletId: needsWallet ? Number(walletId) : null,
        dueDate: needsDueDate ? dueDate : null,
        notes: notes.trim() || null,
        transportCost: round2(transport),
        transportWalletId:
          transport > 0 ? Number(transportWalletId || walletId) || null : null,
        items,
        extras: extraItems,
        draftId,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to save purchase");
      return;
    }
    toast.success(
      draftId
        ? "Purchase recorded from the draft — stock and avg cost updated, draft removed"
        : "Purchase recorded — stock and avg cost updated"
    );
    setOpen(false);
    reset();
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Purchases</CardTitle>
            <CardDescription>
              Supplier purchases increase stock and update weighted-avg cost. The
              cost is expensed as it is paid — a Due purchase posts no expense until
              you pay it down (SPEC §6.3).
            </CardDescription>
          </div>
          <Button
            onClick={() => {
              reset();
              setOpen(true);
            }}
          >
            New purchase
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <DateFilter
              value={detectPreset(from, to, "month")}
              from={from}
              to={to}
              onApply={(_p, f, t) => applyRange(f, t)}
            />
            {capped && (
              <span className="text-xs text-muted-foreground">
                Showing the latest {purchases.length} — narrow the dates to see all.
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead>Items</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Due</TableHead>
                <TableHead className="text-right">Transport</TableHead>
                <TableHead>Payment</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {purchases.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="whitespace-nowrap">
                    {formatDate(p.purchaseDate)}
                  </TableCell>
                  <TableCell className="font-medium whitespace-normal">{p.supplierName}</TableCell>
                  {/* Long purchases list one item per line (wraps) instead of
                      one long line that ran over the totals. */}
                  <TableCell className="min-w-[260px] max-w-md whitespace-normal text-sm text-muted-foreground">
                    <ul className="space-y-0.5">
                      {p.items.map((it, j) => (
                        <li key={j} className="break-words">
                          {it.qty} × {it.name} @ {money(it.unitCost)}
                        </li>
                      ))}
                    </ul>
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {money(p.totalAmount)}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {money(p.paidAmount)}
                  </TableCell>
                  <TableCell className="text-right">
                    {p.dueAmount > 0 ? (
                      <span className="font-medium text-destructive">
                        {money(p.dueAmount)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {p.transportCost > 0 ? money(p.transportCost) : "—"}
                  </TableCell>
                  <TableCell>
                    <PaymentBadge status={p.paymentStatus} />
                  </TableCell>
                </TableRow>
              ))}
              {purchases.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-muted-foreground">
                    No purchases in this date range.
                  </TableCell>
                </TableRow>
              )}
              {purchases.length > 0 && (
                <TableRow className="border-t-2 bg-muted/50 font-semibold hover:bg-muted/50">
                  <TableCell colSpan={3}>
                    Total · {purchases.length} purchase{purchases.length === 1 ? "" : "s"}
                  </TableCell>
                  <TableCell className="text-right">{money(listTotals.goods)}</TableCell>
                  <TableCell className="text-right">{money(listTotals.paid)}</TableCell>
                  <TableCell className="text-right text-destructive">
                    {listTotals.due > 0 ? money(listTotals.due) : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    {listTotals.transport > 0 ? money(listTotals.transport) : "—"}
                  </TableCell>
                  <TableCell />
                </TableRow>
              )}
            </TableBody>
          </Table>
          </div>
          {purchases.length > 0 && (
            <p className="text-right text-sm text-muted-foreground">
              Goods {money(listTotals.goods)}
              {listTotals.transport > 0 ? ` + transport ${money(listTotals.transport)}` : ""} ={" "}
              <span className="font-semibold text-foreground">
                {money(round2(listTotals.goods + listTotals.transport))}
              </span>
            </p>
          )}
        </CardContent>
      </Card>

      {drafts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>ড্রাফট / Saved drafts</CardTitle>
            <CardDescription>
              Requirement sheets kept for later — nothing is recorded (no stock, no money) until you open
              one and record the purchase.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Draft</TableHead>
                    <TableHead>Supplier</TableHead>
                    <TableHead className="text-right">Lines</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead>Saved</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {drafts.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="font-medium">{d.title || `Draft #${d.id}`}</TableCell>
                      <TableCell>{d.supplierName || "—"}</TableCell>
                      <TableCell className="text-right">{d.lines.length + d.extras.length}</TableCell>
                      <TableCell className="text-right">{money(d.total)}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">
                        {formatDate(d.updatedAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button size="sm" onClick={() => openDraft(d)}>
                            Open
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={sheetBusy !== null}
                            onClick={() =>
                              downloadSheet("pdf", {
                                title: d.title,
                                supplierName: d.supplierName,
                                purchaseDate: d.purchaseDate,
                                notes: d.notes,
                                lines: d.lines,
                                extras: d.extras,
                              })
                            }
                          >
                            PDF
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => deleteDraft(d)}>
                            Delete
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <SupplierDues dues={dues} wallets={wallets} />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>{draftId ? "New purchase · from a draft" : "New purchase"}</DialogTitle>
            <DialogDescription>
              Only stock-tracked products appear here; perishables are costed per
              order.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="grid gap-2 sm:col-span-1">
                <Label>Supplier</Label>
                <Input
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  placeholder="Supplier name"
                  list="vendor-names"
                />
                <datalist id="vendor-names">
                  {vendorNames.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
              <div className="grid gap-2">
                <Label>Date</Label>
                <Input
                  type="date"
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label>Payment status</Label>
                <Select
                  value={paymentStatus}
                  onValueChange={(v) =>
                    setPaymentStatus(v as PurchasePaymentStatusValue)
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PURCHASE_PAYMENT_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        {PURCHASE_PAYMENT_STATUS_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-2">
              <Label>Product lines</Label>
              <div className="space-y-2">
                {lines.map((line, i) => {
                  const p = productById.get(line.productId);
                  const lineTotal =
                    Number(line.qty) > 0 && Number(line.unitCost) >= 0
                      ? Number(line.qty) * Number(line.unitCost)
                      : 0;
                  return (
                    <div key={i} className="flex flex-wrap items-end gap-2">
                      <div className="grid min-w-52 flex-1 gap-1">
                        <Select
                          value={line.productId}
                          onValueChange={(v) => onPickProduct(i, v)}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Select product" />
                          </SelectTrigger>
                          <SelectContent>
                            {products.map((p) => (
                              <SelectItem key={p.id} value={String(p.id)}>
                                {p.name} ({p.sku}) · {p.stockQty} on hand
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="grid w-24 gap-1">
                        <Input
                          type="number"
                          min={1}
                          placeholder="Qty"
                          value={line.qty}
                          onChange={(e) => setLine(i, { qty: e.target.value })}
                        />
                      </div>
                      <div className="grid w-28 gap-1">
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          placeholder="Unit cost"
                          value={line.unitCost}
                          onChange={(e) => setLine(i, { unitCost: e.target.value })}
                        />
                      </div>
                      <div className="w-24 pb-2 text-right text-sm text-muted-foreground">
                        {p ? money(lineTotal) : ""}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => removeLine(i)}
                        disabled={lines.length === 1}
                      >
                        ✕
                      </Button>
                    </div>
                  );
                })}
              </div>
              <Button type="button" variant="outline" size="sm" onClick={addLine}>
                + Add line
              </Button>
            </div>

            {/* 20 Dec 2026 — bought but not in the product list: typed by
                hand. Counts in the total (paid / due), never in stock. */}
            <div className="grid gap-2 rounded-md border p-3">
              <Label>অতিরিক্ত জিনিস / Extra items (not in the product list)</Label>
              <p className="text-xs text-muted-foreground">
                হাতে লিখে যোগ করুন — টোটালে যোগ হবে, স্টকে নয় / Typed by hand — added to the total, not to stock.
              </p>
              {extras.map((x, i) => (
                <div key={i} className="flex flex-wrap items-end gap-2">
                  <Input
                    className="min-w-52 flex-1"
                    placeholder="Item name"
                    value={x.name}
                    onChange={(e) => setExtra(i, { name: e.target.value })}
                  />
                  <Input
                    className="w-24"
                    type="number"
                    min={1}
                    placeholder="Qty"
                    value={x.qty}
                    onChange={(e) => setExtra(i, { qty: e.target.value })}
                  />
                  <Input
                    className="w-28"
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Unit cost"
                    value={x.unitCost}
                    onChange={(e) => setExtra(i, { unitCost: e.target.value })}
                  />
                  <div className="w-24 pb-2 text-right text-sm text-muted-foreground">
                    {Number(x.qty) > 0 && Number(x.unitCost) >= 0 ? money(round2(Number(x.qty) * Number(x.unitCost))) : ""}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setExtras((prev) => prev.filter((_, j) => j !== i))}
                  >
                    ✕
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-fit"
                onClick={() => setExtras((prev) => [...prev, { name: "", qty: "", unitCost: "" }])}
              >
                + Add extra item
              </Button>
            </div>

            {/* Payment details — conditional on the status (SPEC §6.3). */}
            <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
              {paymentStatus === "PARTIAL" && (
                <div className="grid gap-2">
                  <Label>Paying now</Label>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    placeholder="Amount"
                    value={partialAmount}
                    onChange={(e) => setPartialAmount(e.target.value)}
                  />
                </div>
              )}
              {needsWallet && (
                <div className="grid gap-2">
                  <Label>Paid from wallet</Label>
                  <Select value={walletId} onValueChange={setWalletId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select wallet" />
                    </SelectTrigger>
                    <SelectContent>
                      {wallets.map((w) => (
                        <SelectItem key={w.id} value={String(w.id)}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {needsDueDate && (
                <div className="grid gap-2">
                  <Label>Balance due date</Label>
                  <Input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </div>
              )}
              <div className="col-span-full flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
                <span>
                  Paying now:{" "}
                  <span className="font-medium text-foreground">
                    {money(round2(payingNow))}
                  </span>
                </span>
                <span>
                  Remaining due:{" "}
                  <span
                    className={
                      remainingDue > 0
                        ? "font-medium text-destructive"
                        : "font-medium text-foreground"
                    }
                  >
                    {money(remainingDue)}
                  </span>
                </span>
              </div>
            </div>

            {/* 9 Dec 2026 — transport for this purchase: its own expense. */}
            <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label>Transportation cost (optional)</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0"
                  value={transportCost}
                  onChange={(e) => setTransportCost(e.target.value)}
                />
              </div>
              {transport > 0 && (
                <div className="grid gap-2">
                  <Label>Transport paid from</Label>
                  <Select
                    value={transportWalletId || walletId}
                    onValueChange={setTransportWalletId}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select wallet (optional)" />
                    </SelectTrigger>
                    <SelectContent>
                      {wallets.map((w) => (
                        <SelectItem key={w.id} value={String(w.id)}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <p className="col-span-full text-xs text-muted-foreground">
                গাড়ি/রিকশা/কুরিয়ার ভাড়া — &quot;Transportation Cost&quot; খরচ হিসেবে Expense-এ আলাদা যোগ হবে।
              </p>
            </div>

            <div className="grid gap-2">
              <Label>Draft / sheet name (optional)</Label>
              <Input
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                placeholder="e.g. Chawkbazar list — 21 Dec"
              />
            </div>

            <div className="grid gap-2">
              <Label>Notes (optional)</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Invoice number, delivery note, etc."
              />
            </div>

            <div className="space-y-1 border-t pt-3">
              {transport > 0 && (
                <div className="flex items-center justify-between text-sm text-muted-foreground">
                  <span>Goods {money(total)} + transport {money(round2(transport))}</span>
                  <span>{money(round2(total + transport))}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-lg font-semibold">
                <span>Total</span>
                <span>{money(total)}</span>
              </div>
            </div>
          </div>

          <DialogFooter className="flex-wrap gap-2 sm:justify-between">
            {/* 20 Dec 2026 — keep the sheet as a draft, or download it. */}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={saveDraft} disabled={sheetBusy !== null}>
                {sheetBusy === "draft" ? "Saving…" : draftId ? "Update draft" : "Save as draft"}
              </Button>
              <Button variant="outline" onClick={() => downloadSheet("pdf")} disabled={sheetBusy !== null}>
                {sheetBusy === "pdf" ? "Making…" : "Download PDF"}
              </Button>
              <Button variant="outline" onClick={() => downloadSheet("png")} disabled={sheetBusy !== null}>
                {sheetBusy === "png" ? "Making…" : "Download image"}
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Record purchase"}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ---------- Supplier dues (outstanding bills + pay action) ----------

function SupplierDues({
  dues,
  wallets,
}: {
  dues: PurchaseDues;
  wallets: WalletOption[];
}) {
  const router = useRouter();
  const [target, setTarget] = useState<PurchaseDueRow | null>(null);
  const [amount, setAmount] = useState("");
  const [walletId, setWalletId] = useState("");
  const [payDate, setPayDate] = useState(todayDhaka());
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  function openPay(row: PurchaseDueRow) {
    setTarget(row);
    setAmount(String(row.due));
    setWalletId("");
    setPayDate(todayDhaka());
    setNotes("");
  }

  async function pay() {
    if (!target) return;
    const amt = Number(amount);
    if (!(amt > 0)) return toast.error("Enter a payment amount");
    if (amt > target.due)
      return toast.error(`Amount exceeds the outstanding due of ${money(target.due)}`);
    if (!walletId) return toast.error("Select the wallet the payment came from");

    setSaving(true);
    const res = await fetch(`/api/purchases/${target.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amount: amt,
        walletId: Number(walletId),
        paymentDate: payDate,
        notes: notes.trim() || null,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to record payment");
      return;
    }
    toast.success("Payment recorded — wallet and expense updated");
    setTarget(null);
    router.refresh();
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>Supplier dues</CardTitle>
            <CardDescription>
              Outstanding purchase bills. Paying one records the expense on the pay
              date and reduces the chosen wallet (SPEC §6.3 / §9.1).
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge variant="outline">
              Outstanding: {money(dues.totalOutstanding)}
            </Badge>
            {dues.overdueCount > 0 && (
              <Badge variant="destructive">
                {dues.overdueCount} overdue · {money(dues.overdueTotal)}
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Supplier</TableHead>
              <TableHead>Purchased</TableHead>
              <TableHead>Due date</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Paid</TableHead>
              <TableHead className="text-right">Due</TableHead>
              <TableHead className="text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dues.rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">
                  {r.supplierName}
                  <div className="max-w-xs truncate text-xs text-muted-foreground">
                    {r.itemsSummary}
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {formatDate(r.purchaseDate)}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {r.dueDate ? (
                    r.overdue ? (
                      <Badge variant="destructive">
                        {formatDate(r.dueDate)} · {r.ageDays}d overdue
                      </Badge>
                    ) : (
                      formatDate(r.dueDate)
                    )
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell className="text-right">{money(r.total)}</TableCell>
                <TableCell className="text-right text-muted-foreground">
                  {money(r.paid)}
                </TableCell>
                <TableCell className="text-right font-medium text-destructive">
                  {money(r.due)}
                </TableCell>
                <TableCell className="text-right">
                  <Button size="sm" variant="outline" onClick={() => openPay(r)}>
                    Pay
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {dues.rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  No outstanding supplier dues. 🎉
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={target !== null} onOpenChange={(o) => !o && setTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Pay supplier due</DialogTitle>
            <DialogDescription>
              {target
                ? `${target.supplierName} · outstanding ${money(target.due)}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-2">
              <Label>Amount</Label>
              <Input
                type="number"
                min={0}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Pay the full due or enter a smaller amount for a partial payment.
              </p>
            </div>
            <div className="grid gap-2">
              <Label>Paid from wallet</Label>
              <Select value={walletId} onValueChange={setWalletId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select wallet" />
                </SelectTrigger>
                <SelectContent>
                  {wallets.map((w) => (
                    <SelectItem key={w.id} value={String(w.id)}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Payment date</Label>
              <Input
                type="date"
                value={payDate}
                onChange={(e) => setPayDate(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label>Notes (optional)</Label>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Reference, cheque no., etc."
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>
              Cancel
            </Button>
            <Button onClick={pay} disabled={saving}>
              {saving ? "Saving…" : "Record payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
