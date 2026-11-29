"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { money } from "@/lib/format";
import {
  DELIVERY_ZONES,
  DELIVERY_ZONE_LABELS,
  type DeliveryZoneValue,
} from "@/lib/order-constants";

// 29 Nov 2026 — "Send to Steadfast" from the Packing queue's Packed tab
// (courier.ship). The same /api/couriers/steadfast/send call as the Orders
// PACKED tab, minus the courier-cost column: Packing is cost-blind, and the
// estimate route answers it with zone + weight only. Zone + weight still ride
// along so the shipment records them (Steadfast's own figures override later).

export interface SendTarget {
  id: number;
  orderNo: string;
  recipientName: string;
  recipientPhoneBd: string;
  address: string;
  codAmount: number;
}

interface SendResult {
  orderId: number;
  orderNo: string;
  ok: boolean;
  skipped?: boolean;
  trackingCode?: string;
  consignmentId?: number;
  error?: string;
}

interface Pick {
  zone: DeliveryZoneValue | "";
  weightKg: string;
}

export function PackingSendDialog({
  targets,
  onClose,
  onSent,
}: {
  targets: SendTarget[] | null; // null = closed
  onClose: () => void;
  onSent: () => void; // at least one order went — refresh the queue
}) {
  const [picks, setPicks] = useState<Record<number, Pick>>({});
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<SendResult[] | null>(null);

  // A new target set → fresh picks (reset during render, "reset state on prop
  // change") + a prefill: the order's zone and its BOM weight.
  const key = targets ? targets.map((t) => t.id).join(",") : "";
  const [prevKey, setPrevKey] = useState("");
  if (key !== prevKey) {
    setPrevKey(key);
    setPicks({});
    setResults(null);
  }
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    (async () => {
      const res = await fetch("/api/couriers/steadfast/estimate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderIds: key.split(",").map(Number) }),
      });
      const data = await res.json().catch(() => null);
      if (cancelled || !res.ok || !data) return; // still works — just no prefill
      const next: Record<number, Pick> = {};
      for (const row of data.rows ?? []) {
        next[row.orderId] = {
          zone: (row.zone ?? "") as Pick["zone"],
          weightKg: row.weightKg != null ? String(row.weightKg) : "",
        };
      }
      // Never clobber what the packer already typed while the prefill loaded.
      setPicks((prev) => ({ ...next, ...prev }));
    })();
    return () => {
      cancelled = true;
    };
  }, [key]);

  function setPick(id: number, patch: Partial<Pick>) {
    setPicks((prev) => ({
      ...prev,
      [id]: { zone: prev[id]?.zone ?? "", weightKg: prev[id]?.weightKg ?? "", ...patch },
    }));
  }

  async function send() {
    if (!targets || targets.length === 0 || sending) return;
    setSending(true);
    try {
      const overrides = targets.map((t) => {
        const p = picks[t.id];
        const w = p && p.weightKg !== "" ? Number(p.weightKg) : null;
        return {
          orderId: t.id,
          deliveryZone: p?.zone ? p.zone : null,
          weightKg: w != null && Number.isFinite(w) && w >= 0 ? w : null,
        };
      });
      const res = await fetch("/api/couriers/steadfast/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderIds: targets.map((t) => t.id), overrides }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error ?? "Failed to send to Steadfast");
        return;
      }
      const rows = (data.results ?? []) as SendResult[];
      setResults(rows);
      const okCount = rows.filter((r) => r.ok).length;
      if (okCount > 0) {
        toast.success(`${okCount} order${okCount === 1 ? "" : "s"} sent to Steadfast`);
        onSent();
      } else {
        toast.error("No orders were sent — see details");
      }
    } finally {
      setSending(false);
    }
  }

  const list = targets ?? [];

  return (
    <Dialog open={targets !== null} onOpenChange={(o) => !o && !sending && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{results ? "Steadfast results" : "Send to Steadfast"}</DialogTitle>
          <DialogDescription>
            {results
              ? "Orders that went through are now with the courier (“With courier” tab)."
              : `Check ${list.length} order${list.length === 1 ? "" : "s"} — a Steadfast consignment is booked for each, with the COD shown. Zone and weight are recorded with the parcel.`}
          </DialogDescription>
        </DialogHeader>

        {!results ? (
          <div className="max-h-[50vh] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Recipient</TableHead>
                  <TableHead>Address</TableHead>
                  <TableHead className="text-right">COD</TableHead>
                  <TableHead>Zone</TableHead>
                  <TableHead className="text-right">Weight (kg)</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((t) => {
                  const p = picks[t.id];
                  return (
                    <TableRow key={t.id}>
                      <TableCell className="font-mono text-xs">{t.orderNo}</TableCell>
                      <TableCell className="text-sm">
                        {t.recipientName}
                        <div className="text-[11px] text-muted-foreground">{t.recipientPhoneBd}</div>
                      </TableCell>
                      <TableCell className="max-w-[200px] text-xs text-muted-foreground">
                        {t.address || "—"}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">{money(t.codAmount)}</TableCell>
                      <TableCell>
                        <Select
                          value={p?.zone ?? ""}
                          onValueChange={(v) => setPick(t.id, { zone: v as DeliveryZoneValue })}
                        >
                          <SelectTrigger className="h-8 w-[130px] text-xs">
                            <SelectValue placeholder="Zone…" />
                          </SelectTrigger>
                          <SelectContent>
                            {DELIVERY_ZONES.map((z) => (
                              <SelectItem key={z} value={z}>
                                {DELIVERY_ZONE_LABELS[z]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </TableCell>
                      <TableCell className="text-right">
                        <Input
                          type="number"
                          min={0}
                          step="0.1"
                          className="ml-auto h-8 w-20 text-right text-xs"
                          placeholder="—"
                          value={p?.weightKg ?? ""}
                          onChange={(ev) => setPick(t.id, { weightKg: ev.target.value })}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="max-h-[50vh] overflow-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((r) => (
                  <TableRow key={r.orderId}>
                    <TableCell className="font-mono text-xs">{r.orderNo}</TableCell>
                    <TableCell>
                      {r.ok ? (
                        <Badge className="bg-green-100 text-green-800">✓ Sent</Badge>
                      ) : (
                        <Badge variant="outline" className="bg-red-100 text-red-800">
                          ✗ {r.skipped ? "Skipped" : "Failed"}
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {r.ok ? `Tracking ${r.trackingCode ?? r.consignmentId}` : r.error}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        <DialogFooter>
          {!results ? (
            <>
              <Button variant="outline" onClick={onClose} disabled={sending}>
                Cancel
              </Button>
              <Button onClick={send} disabled={sending || list.length === 0}>
                {sending ? "Sending…" : `Confirm & send ${list.length}`}
              </Button>
            </>
          ) : (
            <Button onClick={onClose}>Close</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
