"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDate, formatDateTime, money } from "@/lib/format";
import { PACKED_UNPRINTED_WARNING, type OrderPrintStatus } from "@/lib/print-kit";
import { PrintBar } from "@/components/orders/print/print-bar";
import {
  openInvoicePdf,
  openInvoicesPrintJob,
} from "@/components/orders/print/invoice-print-job";
import { ORDER_STATUS_LABELS, type OrderStatusValue } from "@/lib/order-constants";
import {
  COURIER_STATUS_LABELS,
  displayedCourierStatus,
  type CourierStatusValue,
} from "@/lib/courier-constants";
import { cn } from "@/lib/utils";
import { ExternalLink, PackageCheck, RefreshCw, Truck } from "lucide-react";
import { PackingSendDialog, type SendTarget } from "@/components/packing/packing-send-dialog";
import {
  HandDeliveryDialog,
  type HandDeliveryTarget,
} from "@/components/orders/hand-delivery-dialog";
import { HAND_DELIVERY_LABEL } from "@/lib/courier-constants";
import {
  ReturnReceiveDialog,
  type ReceiveTarget,
} from "@/components/orders/return-receive-dialog";

export interface PickLine {
  productId: number;
  /** 9 Dec 2026 — pieces missing after the orders ahead took their share (0 = fits). */
  short: number;
  sku: string;
  name: string;
  unit: string;
  qty: number;
  onHand: number | null; // null = per-order product (not stock-tracked)
}

// §2.2 — one line of an item's full BOM explosion, nesting preserved via
// depth: components with qty, chosen variants (choiceLabel set), packing
// materials (kind MATERIAL). Quantities are order totals (item qty included).
export interface BreakdownLine {
  depth: number;
  kind: "PRODUCT" | "PACKAGE" | "MATERIAL";
  name: string;
  sku: string | null;
  qty: number;
  unit: string;
  choiceLabel: string | null;
}

export interface PackingOrder {
  id: number;
  orderNo: string;
  /** The Sales Executive who took the order. */
  salesExecutiveName: string;
  createdAt: string;
  recipientName: string;
  recipientPhoneBd: string;
  district: string;
  thana: string;
  occasion: string | null;
  deliveryDateMode: "ASAP" | "ANY_DAY" | "FIXED";
  requestedDeliveryDate: string | null;
  lateRisk: boolean; // §3 — fixed date due today/tomorrow, still un-packed
  notes: string | null;
  courierNote: string | null;
  /** 20 Dec 2026 — what the courier collects for this order. */
  codAmount: number;
  items: {
    name: string;
    isPackage: boolean;
    qty: number;
    breakdown: BreakdownLine[];
  }[];
  pickList: PickLine[];
  perOrderItems: PickLine[];
  /** PHOTO_PRINT PP-7 — null when the order has no photo kit. */
  print: PackingPrint | null;
  /** 9 Dec 2026 — every stock-tracked piece is on hand (Ready to pack). */
  stockReady: boolean;
}

/** PP-7 — the order's print state (shared with the order page). */
export type PackingPrint = OrderPrintStatus;

/** ROUND3 R3-3 — an order already packed and on its way. 29 Nov 2026: one
 *  shape for the Packed, With courier and Returns tabs, with the courier's
 *  side of the parcel. No money — except the COD (what the courier
 *  collects, also on the invoice), on every tab since 20 Dec 2026. */
export interface ShippingOrder {
  id: number;
  orderNo: string;
  /** The Sales Executive who took the order. */
  salesExecutiveName: string;
  status: OrderStatusValue;
  recipientName: string;
  recipientPhoneBd: string;
  area: string;
  address: string;
  deliveryDateMode: "ASAP" | "ANY_DAY" | "FIXED";
  requestedDeliveryDate: string | null;
  items: string[];
  /** What the courier collects (the send dialog shows it too). */
  codAmount: number;
  /** Packed rows only — the photo/card print state (null = no kit). */
  print: PackingPrint | null;
  shipment: ShippingShipment | null;
}

export interface ShippingShipment {
  id: number;
  courier: string;
  trackingNo: string | null;
  trackingUrl: string | null;
  viaSteadfast: boolean;
  courierStatus: CourierStatusValue | null;
  riderName: string | null;
  riderPhone: string | null;
  handoverDate: string;
  returnReceivedAt: string | null;
  updatedAt: string;
}

export type PackingTab = "ready" | "waiting" | "packed" | "courier" | "returns";

const TAB_LABELS: Record<PackingTab, string> = {
  ready: "Ready to pack",
  waiting: "Waiting for stock",
  packed: "Packed",
  courier: "With courier",
  returns: "Returns",
};

const COURIER_STATUS_BADGE: Record<CourierStatusValue, string> = {
  PENDING: "bg-slate-100 text-slate-700",
  ASSIGNED: "bg-sky-100 text-sky-800",
  DELIVERY_APPROVAL_PENDING: "bg-violet-100 text-violet-800",
  RETURN_APPROVAL_PENDING: "bg-orange-100 text-orange-800",
};

function deliverLabel(o: { deliveryDateMode: ShippingOrder["deliveryDateMode"]; requestedDeliveryDate: string | null }) {
  if (o.deliveryDateMode === "FIXED" && o.requestedDeliveryDate) return formatDate(o.requestedDeliveryDate);
  return o.deliveryDateMode === "ASAP" ? "ASAP" : "Any day";
}

/** Courier · tracking (linked when the courier gave a page) · rider. */
function CourierCell({ s }: { s: ShippingShipment | null }) {
  if (!s) return <span className="text-xs text-muted-foreground">No courier entry</span>;
  const hasRider = !!s.riderName;
  return (
    <div className="text-sm">
      <div>
        {s.courier}
        {s.trackingNo && (
          <>
            {" · "}
            {s.trackingUrl ? (
              <a
                href={s.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 font-mono text-xs underline underline-offset-2"
              >
                {s.trackingNo}
                <ExternalLink className="size-3" />
              </a>
            ) : (
              <span className="font-mono text-xs">{s.trackingNo}</span>
            )}
          </>
        )}
      </div>
      <div className="text-xs text-muted-foreground">
        Handed {formatDate(s.handoverDate)}
        {hasRider ? ` · Rider ${s.riderName}${s.riderPhone ? ` (${s.riderPhone})` : ""}` : ""}
      </div>
    </div>
  );
}

export function PackingQueueClient({
  queue,
  packed,
  withCourier,
  returns,
  capped,
  codTotals,
  initialTab,
  canShip,
  steadfastEnabled,
  lastSyncAt,
  canPrint,
  canPrintInvoices,
  borderless,
}: {
  queue: PackingOrder[];
  packed: ShippingOrder[];
  withCourier: ShippingOrder[];
  returns: ShippingOrder[];
  capped: { packed: boolean; courier: boolean; returns: boolean };
  /** 20 Dec 2026 — the whole tab's COD (counted in the database, so a capped
   *  list still shows the full total). */
  codTotals: { packed: number; courier: number; returns: number };
  initialTab: PackingTab;
  /** 29 Nov 2026 — courier.ship / courier.manage: send to Steadfast + sync. */
  canShip: boolean;
  steadfastEnabled: boolean;
  lastSyncAt: string | null;
  canPrint: boolean;
  /** R3-3 — single + bulk invoice print (invoice.print with orders.pack). */
  canPrintInvoices: boolean;
  borderless: boolean;
}) {
  const router = useRouter();
  const [packingId, setPackingId] = useState<number | null>(null);
  const [tab, setTab] = useState<PackingTab>(initialTab);
  // Selection for the bulk actions — per tab, cleared when the tab changes.
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [bulkPrinting, setBulkPrinting] = useState(false);
  const [sendTargets, setSendTargets] = useState<SendTarget[] | null>(null);
  const [handTarget, setHandTarget] = useState<HandDeliveryTarget | null>(null);
  const [receiveTargets, setReceiveTargets] = useState<ReceiveTarget[] | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncedAt, setSyncedAt] = useState<string | null>(lastSyncAt);

  const readyQueue = queue.filter((o) => o.stockReady);
  const waitingQueue = queue.filter((o) => !o.stockReady);
  const isQueueTab = tab === "ready" || tab === "waiting";
  const cards = tab === "ready" ? readyQueue : tab === "waiting" ? waitingQueue : [];
  const rowsFor: Record<Exclude<PackingTab, "ready" | "waiting">, ShippingOrder[]> = {
    packed,
    courier: withCourier,
    returns,
  };
  const tabRows = isQueueTab ? null : rowsFor[tab as keyof typeof rowsFor];
  const tabIds = isQueueTab ? cards.map((o) => o.id) : tabRows!.map((o) => o.id);
  const selectedIds = tabIds.filter((id) => selected.has(id));
  const allSelected = tabIds.length > 0 && selectedIds.length === tabIds.length;

  const canSend = canShip && steadfastEnabled;
  // Returned orders are outside the Packing invoice reach (R3-3) — no print there.
  const printHere = canPrintInvoices && tab !== "returns";
  const selectable =
    printHere || (tab === "packed" && canSend) || tab === "returns";

  const counts: Record<PackingTab, string> = {
    ready: String(readyQueue.length),
    waiting: String(waitingQueue.length),
    packed: `${packed.length}${capped.packed ? "+" : ""}`,
    courier: `${withCourier.length}${capped.courier ? "+" : ""}`,
    returns: `${returns.length}${capped.returns ? "+" : ""}`,
  };

  // 20 Dec 2026 — the COD total of every tab, shown above the list.
  const sumCod = (rows: { codAmount: number }[]) =>
    Math.round(rows.reduce((a, o) => a + o.codAmount, 0) * 100) / 100;
  const tabCod: Record<PackingTab, { orders: number; cod: number }> = {
    ready: { orders: readyQueue.length, cod: sumCod(readyQueue) },
    waiting: { orders: waitingQueue.length, cod: sumCod(waitingQueue) },
    packed: { orders: packed.length, cod: codTotals.packed },
    courier: { orders: withCourier.length, cod: codTotals.courier },
    returns: { orders: returns.length, cod: codTotals.returns },
  };
  const selectedCod = sumCod(
    (isQueueTab ? cards : tabRows!).filter((o) => selected.has(o.id))
  );

  function switchTab(next: PackingTab) {
    setTab(next);
    setSelected(new Set());
    // Keep the tab in the address so a refresh (or a link) lands on it.
    const url = next === "ready" ? "/packing" : `/packing?tab=${next}`;
    window.history.replaceState(null, "", url);
  }
  function toggle(id: number, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  async function printOne(id: number, orderNo: string) {
    setOpeningId(id);
    try {
      await openInvoicePdf(id, orderNo);
    } finally {
      setOpeningId(null);
    }
  }
  async function printSelected() {
    if (selectedIds.length === 0 || bulkPrinting) return;
    setBulkPrinting(true);
    try {
      await openInvoicesPrintJob(selectedIds);
    } finally {
      setBulkPrinting(false);
    }
  }

  function toSendTarget(o: ShippingOrder): SendTarget {
    return {
      id: o.id,
      orderNo: o.orderNo,
      recipientName: o.recipientName,
      recipientPhoneBd: o.recipientPhoneBd,
      address: o.address,
      codAmount: o.codAmount ?? 0,
    };
  }
  function sendSelected() {
    const rows = packed.filter((o) => selected.has(o.id));
    if (rows.length > 0) setSendTargets(rows.map(toSendTarget));
  }
  function receive(rows: ShippingOrder[]) {
    const targets = rows
      .filter((o) => o.shipment && !o.shipment.returnReceivedAt)
      .map((o) => ({ orderId: o.id, orderNo: o.orderNo, shipmentId: o.shipment!.id }));
    if (targets.length === 0) {
      toast.error("No receivable returns selected (each needs a courier entry)");
      return;
    }
    setReceiveTargets(targets);
  }

  async function syncNow() {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await fetch("/api/couriers/steadfast/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ statuses: ["HANDED_TO_COURIER", "IN_TRANSIT"], force: true }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error ?? "Sync failed");
        return;
      }
      setSyncedAt(new Date().toISOString());
      toast.success(
        `Synced — ${data.polled} parcel${data.polled === 1 ? "" : "s"} checked, ${data.changed} updated`
      );
      router.refresh();
    } finally {
      setSyncing(false);
    }
  }

  async function markPacked(order: PackingOrder) {
    // PP-7 — not-printed photos/cards: a warning, never a block.
    const unprinted = order.print && order.print.state !== "PRINTED";
    const ask = `Mark ${order.orderNo} as PACKED? This deducts stock.`;
    if (!confirm(unprinted ? `${PACKED_UNPRINTED_WARNING}\n\n${ask}` : ask)) return;
    setPackingId(order.id);
    const res = await fetch(`/api/orders/${order.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: "PACKED" }),
    });
    setPackingId(null);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to mark as packed");
      return;
    }
    toast.success(
      canSend
        ? `${order.orderNo} packed — stock deducted. Send it from the Packed tab.`
        : `${order.orderNo} packed — stock deducted`
    );
    router.refresh();
  }

  const subtitle: Record<PackingTab, string> = {
    ready:
      readyQueue.length === 0
        ? "Nothing ready to pack — an order shows here as soon as every piece of it is in stock."
        : `${readyQueue.length} order${readyQueue.length === 1 ? "" : "s"} with every piece in stock — ASAP first, then fixed dates, then flexible.`,
    waiting:
      waitingQueue.length === 0
        ? "No order is waiting for stock."
        : `${waitingQueue.length} confirmed order${waitingQueue.length === 1 ? "" : "s"} missing stock — each moves to Ready to pack by itself once the stock comes in (purchase or adjust).`,
    packed:
      packed.length === 0
        ? "No packed orders waiting for the courier."
        : canSend
          ? `${packed.length} packed order${packed.length === 1 ? "" : "s"} waiting for the courier — select and send to Steadfast.`
          : `${packed.length} packed order${packed.length === 1 ? "" : "s"} waiting for the courier.`,
    courier:
      withCourier.length === 0
        ? "No parcels with the courier right now."
        : `${withCourier.length} parcel${withCourier.length === 1 ? "" : "s"} handed to the courier or in transit — oldest handover first. Steadfast updates these by itself.`,
    returns:
      returns.length === 0
        ? "No returns waiting to be received."
        : `${returns.length} return${returns.length === 1 ? "" : "s"} coming back — receive each one when it arrives (OK items go back to stock, damaged ones are logged).`,
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Packing Queue</h1>
        <p className="text-sm text-muted-foreground">{subtitle[tab]}</p>
      </div>

      {/* R3-3 tabs + the bulk actions of the active tab */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex flex-wrap rounded-md border p-0.5">
          {(Object.keys(TAB_LABELS) as PackingTab[]).map((t) => (
            <Button
              key={t}
              size="sm"
              variant={tab === t ? "default" : "ghost"}
              onClick={() => switchTab(t)}
            >
              {TAB_LABELS[t]} ({counts[t]})
            </Button>
          ))}
        </div>
        {tab === "courier" && canSend && withCourier.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {syncedAt ? `Last synced ${formatDateTime(syncedAt)}` : "Not synced yet"}
            </span>
            <Button size="sm" variant="outline" onClick={syncNow} disabled={syncing}>
              <RefreshCw className={cn("mr-1.5 size-3.5", syncing && "animate-spin")} />
              {syncing ? "Syncing…" : "Sync now"}
            </Button>
          </div>
        )}
        {selectable && tabIds.length > 0 && (
          <>
            <label className="ml-auto flex items-center gap-2 text-sm">
              <Checkbox
                checked={allSelected}
                onCheckedChange={(v) =>
                  setSelected(v === true ? new Set(tabIds) : new Set())
                }
                aria-label="Select all orders on this tab"
              />
              Select all
            </label>
            {tab === "packed" && canSend && (
              <Button onClick={sendSelected} disabled={selectedIds.length === 0}>
                <Truck className="mr-1.5 size-4" />
                Send to Steadfast ({selectedIds.length})
              </Button>
            )}
            {tab === "returns" && (
              <Button
                onClick={() => receive(returns.filter((o) => selected.has(o.id)))}
                disabled={selectedIds.length === 0}
              >
                <PackageCheck className="mr-1.5 size-4" />
                Receive ({selectedIds.length})
              </Button>
            )}
            {printHere && (
              <Button
                variant="outline"
                onClick={printSelected}
                disabled={selectedIds.length === 0 || bulkPrinting}
              >
                {bulkPrinting
                  ? "Preparing…"
                  : `Print invoices (${selectedIds.length})`}
              </Button>
            )}
          </>
        )}
      </div>

      {/* 20 Dec 2026 — the tab's total COD, and the selected orders' COD. */}
      {tabCod[tab].orders > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-md border bg-muted/40 px-3 py-2 text-sm">
          <span>
            মোট COD / Total COD:{" "}
            <span className="font-semibold">{money(tabCod[tab].cod)}</span>
          </span>
          <span className="text-muted-foreground">
            {counts[tab]} order{tabCod[tab].orders === 1 ? "" : "s"}
          </span>
          {selectedIds.length > 0 && (
            <span className="text-muted-foreground">
              Selected ({selectedIds.length}): <span className="font-medium text-foreground">{money(selectedCod)}</span>
            </span>
          )}
        </div>
      )}

      {tab === "packed" && canShip && !steadfastEnabled && packed.length > 0 && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          The Steadfast integration is switched off, so orders can&apos;t be sent from here.
          Ask the Admin to turn it on (Courier page).
        </p>
      )}

      {tabRows && (
        <Card>
          <CardContent className="pt-6">
            {tabRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {tab === "packed"
                  ? "Nothing packed and waiting right now."
                  : tab === "courier"
                    ? "Nothing with the courier right now."
                    : "No returns to receive."}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    {selectable && <TableHead className="w-8" />}
                    <TableHead>Order</TableHead>
                    {tab === "courier" && <TableHead>Status</TableHead>}
                    <TableHead>To</TableHead>
                    <TableHead>Items</TableHead>
                    {tab === "packed" ? (
                      <TableHead>Deliver</TableHead>
                    ) : (
                      <TableHead>Courier</TableHead>
                    )}
                    <TableHead className="text-right">COD</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tabRows.map((o) => (
                    <TableRow key={o.id}>
                      {selectable && (
                        <TableCell>
                          <Checkbox
                            checked={selected.has(o.id)}
                            onCheckedChange={(v) => toggle(o.id, v === true)}
                            aria-label={`Select ${o.orderNo}`}
                          />
                        </TableCell>
                      )}
                      <TableCell className="font-medium whitespace-nowrap">
                        {o.orderNo}
                        <span className="block text-xs font-normal text-muted-foreground">
                          SE: {o.salesExecutiveName}
                        </span>
                      </TableCell>
                      {tab === "courier" && (
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            <Badge variant="outline">{ORDER_STATUS_LABELS[o.status]}</Badge>
                            {o.status === "IN_TRANSIT" && o.shipment && (() => {
                              const cs = displayedCourierStatus(
                                o.shipment.courierStatus,
                                !!o.shipment.riderName
                              );
                              return (
                                <Badge variant="outline" className={cn("whitespace-nowrap", COURIER_STATUS_BADGE[cs])}>
                                  {COURIER_STATUS_LABELS[cs]}
                                </Badge>
                              );
                            })()}
                          </div>
                        </TableCell>
                      )}
                      <TableCell className="text-sm">
                        {o.recipientName}
                        <span className="block text-xs text-muted-foreground">
                          {o.recipientPhoneBd}
                          {o.area ? ` · ${o.area}` : ""}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-[320px] text-sm">
                        {o.items.join(", ")}
                        {o.print && o.print.state !== "PRINTED" && (
                          <div className="mt-2">
                            <PrintBar orderId={o.id} orderNo={o.orderNo} print={o.print} canPrint={canPrint} borderless={borderless} />
                          </div>
                        )}
                        {o.print?.state === "PRINTED" && (
                          <Badge variant="outline" className="mt-1 border-emerald-500 text-emerald-700 dark:text-emerald-300">
                            📷 Printed
                          </Badge>
                        )}
                      </TableCell>
                      {tab === "packed" ? (
                        <TableCell className="text-sm whitespace-nowrap">
                          {deliverLabel(o)}
                        </TableCell>
                      ) : (
                        <TableCell>
                          <CourierCell s={o.shipment} />
                        </TableCell>
                      )}
                      <TableCell className="text-right text-sm font-medium whitespace-nowrap">
                        {money(o.codAmount)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          {tab === "packed" && canSend && (
                            <Button size="sm" onClick={() => setSendTargets([toSendTarget(o)])}>
                              Send to Steadfast
                            </Button>
                          )}
                          {tab === "packed" && canShip && !o.shipment && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setHandTarget({
                                  id: o.id,
                                  orderNo: o.orderNo,
                                  recipientName: o.recipientName,
                                  codAmount: o.codAmount,
                                })
                              }
                            >
                              {HAND_DELIVERY_LABEL}
                            </Button>
                          )}
                          {tab === "returns" && o.shipment && (
                            <Button size="sm" onClick={() => receive([o])}>
                              Receive
                            </Button>
                          )}
                          {printHere && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => printOne(o.id, o.orderNo)}
                              disabled={openingId === o.id}
                            >
                              {openingId === o.id ? "Opening…" : "Print invoice"}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {!isQueueTab && capped[tab as keyof typeof capped] && (
              <p className="mt-2 text-xs text-muted-foreground">
                Showing the first {tabRows.length}.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <PackingSendDialog
        targets={sendTargets}
        onClose={() => setSendTargets(null)}
        onSent={() => {
          setSelected(new Set());
          router.refresh();
        }}
      />
      <HandDeliveryDialog
        target={handTarget}
        onClose={() => setHandTarget(null)}
        onDone={() => router.refresh()}
      />
      <ReturnReceiveDialog
        targets={receiveTargets}
        onClose={() => setReceiveTargets(null)}
        onDone={() => {
          setSelected(new Set());
          router.refresh();
        }}
      />
      {isQueueTab && cards.length === 0 && (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            {tab === "ready" ? (
              <>
                <PackageCheck className="mx-auto mb-2 size-8 opacity-60" />
                <div className="font-medium text-foreground">Nothing ready to pack</div>
                An order shows here as soon as every piece of it is in stock.
              </>
            ) : (
              "No order is waiting for stock."
            )}
          </CardContent>
        </Card>
      )}
      {isQueueTab && cards.map((o) => {
        const shortage = !o.stockReady;
        return (
          <Card key={o.id}>
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle className="flex flex-wrap items-center gap-2">
                  {canPrintInvoices && (
                    <Checkbox
                      checked={selected.has(o.id)}
                      onCheckedChange={(v) => toggle(o.id, v === true)}
                      aria-label={`Select ${o.orderNo}`}
                    />
                  )}
                  {o.orderNo}
                  <Badge variant="secondary" className="font-normal">
                    SE: {o.salesExecutiveName}
                  </Badge>
                  {shortage && <Badge variant="destructive">Waiting for stock</Badge>}
                  <Badge variant="outline" className="font-semibold">
                    COD {money(o.codAmount)}
                  </Badge>
                  {/* Delivery timing (CORRECTIONS Orders §1): fixed dates are
                      highlighted — pack these in the right priority order. */}
                  {o.deliveryDateMode === "FIXED" && o.requestedDeliveryDate && (
                    <Badge className="bg-violet-100 text-violet-800 hover:bg-violet-100 dark:bg-violet-950 dark:text-violet-300">
                      🎯 Deliver ON {formatDate(o.requestedDeliveryDate)}
                    </Badge>
                  )}
                  {/* §3 — late-risk: fixed date due today/tomorrow, not packed yet */}
                  {o.lateRisk && (
                    <Badge variant="destructive">⚠ At risk — deliver soon</Badge>
                  )}
                  {o.deliveryDateMode === "ASAP" && (
                    <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-300">
                      ⚡ ASAP / Urgent
                    </Badge>
                  )}
                </CardTitle>
                <CardDescription>
                  Confirmed {formatDateTime(o.createdAt)} · To {o.recipientName} (
                  {o.recipientPhoneBd})
                  {[o.thana, o.district].filter(Boolean).length > 0 &&
                    ` · ${[o.thana, o.district].filter(Boolean).join(", ")}`}
                  {o.occasion ? ` · ${o.occasion}` : ""}
                </CardDescription>
              </div>
              <div className="flex shrink-0 flex-wrap justify-end gap-2">
                {canPrintInvoices && (
                  <Button
                    variant="outline"
                    onClick={() => printOne(o.id, o.orderNo)}
                    disabled={openingId === o.id}
                  >
                    {openingId === o.id ? "Opening…" : "Print invoice"}
                  </Button>
                )}
                <Button
                  onClick={() => markPacked(o)}
                  disabled={packingId === o.id || shortage}
                  title={shortage ? "Not enough stock for this order yet — purchase or adjust first" : undefined}
                >
                  {packingId === o.id ? "Packing…" : "Mark as PACKED"}
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* §2.2 — each item with its FULL BOM explosion: what goes
                  inside each package (components, chosen variants, packing
                  materials), indented by nesting level. The table below stays
                  the aggregated pick list with stock checks. */}
              <div className="grid gap-2 text-sm">
                {o.items.map((it, i) => (
                  <div key={i}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">
                        {it.qty} × {it.name}
                      </span>
                      {it.isPackage && (
                        <Badge variant="outline">package</Badge>
                      )}
                    </div>
                    {it.breakdown.length > 0 && (
                      <div className="mt-1 grid gap-0.5">
                        {it.breakdown.map((l, j) => (
                          <div
                            key={j}
                            className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground"
                            style={{ paddingLeft: `${16 + l.depth * 16}px` }}
                          >
                            <span
                              className={
                                l.kind === "MATERIAL" ? "" : "text-foreground"
                              }
                            >
                              {l.qty} × {l.name}
                            </span>
                            {l.sku && (
                              <span className="font-mono text-[10px]">
                                {l.sku}
                              </span>
                            )}
                            {l.choiceLabel && (
                              <Badge className="bg-violet-100 text-[10px] text-violet-800 hover:bg-violet-100 dark:bg-violet-950 dark:text-violet-300">
                                {l.choiceLabel}: chosen
                              </Badge>
                            )}
                            {l.kind === "MATERIAL" && (
                              <Badge
                                variant="outline"
                                className="text-[10px]"
                              >
                                packing material
                              </Badge>
                            )}
                            {l.kind === "PACKAGE" && (
                              <Badge
                                variant="secondary"
                                className="text-[10px]"
                              >
                                sub-package
                              </Badge>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {o.print && (
                <PrintBar orderId={o.id} orderNo={o.orderNo} print={o.print} canPrint={canPrint} borderless={borderless} />
              )}
              {o.notes && (
                <div className="rounded-md bg-muted px-3 py-2 text-sm">
                  <span className="font-medium">Order note:</span> {o.notes}
                </div>
              )}
              {o.courierNote && (
                <div className="rounded-md bg-muted px-3 py-2 text-sm">
                  <span className="font-medium">Courier note:</span>{" "}
                  {o.courierNote}
                </div>
              )}

              {o.pickList.length > 0 && (
                <Table>
                  <caption className="mb-1 caption-top text-left text-xs font-medium text-muted-foreground">
                    Pick list — totals across the whole order
                  </caption>
                  <TableHeader>
                    <TableRow>
                      <TableHead>SKU</TableHead>
                      <TableHead>Pick item</TableHead>
                      <TableHead className="text-right">Need</TableHead>
                      <TableHead className="text-right">On hand</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {o.pickList.map((l) => (
                      <TableRow key={l.sku}>
                        <TableCell className="text-muted-foreground">{l.sku}</TableCell>
                        <TableCell className="font-medium">{l.name}</TableCell>
                        <TableCell className="text-right">
                          {l.qty} {l.unit}
                        </TableCell>
                        <TableCell className="text-right">{l.onHand}</TableCell>
                        <TableCell>
                          {l.short > 0 && (
                            <Badge
                              variant="destructive"
                              title="Orders ahead in the queue (ASAP, earlier dates) get the stock first"
                            >
                              short {l.short}
                            </Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              {o.perOrderItems.length > 0 && (
                <div className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">
                    Per-order (procure fresh):
                  </span>{" "}
                  {o.perOrderItems
                    .map((l) => `${l.qty} × ${l.name}`)
                    .join(", ")}{" "}
                  — not stock-tracked
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
