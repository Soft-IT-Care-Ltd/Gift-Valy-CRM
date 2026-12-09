"use client";

import { useState } from "react";
import Link from "next/link";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ChevronDown, Download, MessageCircle, Printer } from "lucide-react";
import { PhotoField } from "@/components/catalog/photo-field";
import { money, signedMoney, formatDate, formatDateTime } from "@/lib/format";
import { StatusBadge } from "./orders-list-client";
import {
  DELIVERY_DATE_MODE_LABELS,
  MFS_METHODS,
  ORDER_STATUS_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_TYPES,
  PAYMENT_TYPE_LABELS,
  joinAddress,
  orderIsInvoiceable,
  type DeliveryDateModeValue,
  type OrderStatusValue,
  type PaymentMethodValue,
  type PaymentTypeValue,
} from "@/lib/order-constants";
import {
  COURIER_STATUS_LABELS,
  SHIPMENT_STATUS_LABELS,
  displayedCourierStatus,
  formatDuration,
  isOvercharged,
  stuckLevel,
  type ShipmentStatusValue,
} from "@/lib/courier-constants";
import { WALLET_TYPE_LABELS, type WalletOption } from "@/lib/wallet";
import { buildInvoiceMessage } from "@/lib/invoice-message";
import type { WebsiteOrderPanelData } from "@/lib/website-orders";
import { WebsiteOrderPanel } from "./website-order-panel";
import { HandDeliveryDialog, type HandDeliveryTarget } from "./hand-delivery-dialog";
import { HAND_DELIVERY_COURIER, HAND_DELIVERY_LABEL } from "@/lib/courier-constants";
import type { CurrencyDisplay } from "@/lib/currency-constants";

export interface OrderDetail {
  id: number;
  orderNo: string;
  source: "STAFF" | "WEBSITE"; // ROUND3 W-6
  webRef: string | null;
  status: OrderStatusValue;
  cancelReason: string | null;
  createdAt: string;
  customer: {
    id: number;
    name: string;
    phoneForeign: string;
    country: string;
    fbLink: string | null;
  };
  recipientName: string;
  recipientPhoneBd: string;
  recipientRelation: string | null;
  deliveryAddress: string;
  district: string;
  thana: string;
  occasion: string | null;
  deliveryDateMode: DeliveryDateModeValue;
  requestedDeliveryDate: string | null;
  items: {
    id: number;
    itemType: "PRODUCT" | "PACKAGE";
    name: string;
    code: string | null;
    qty: number;
    unitPrice: number;
    lineTotal: number;
    choiceSelections?:
      | {
          groupId: number;
          label: string;
          productId: number;
          name: string;
          extraPrice?: number; // R3-2 — saved with the line
          qty?: number;
        }[]
      | null;
  }[];
  subtotal: number;
  discount: number;
  courierCharge: number;
  totalAmount: number;
  advanceAmount: number;
  dueAmount: number;
  codAmount: number;
  notes: string | null;
  invoiceNote: string | null;
  courierNote: string | null;
  salesExecutive: { id: number; name: string };
  team: { id: number; name: string } | null;
  payments: {
    id: number;
    paymentDate: string;
    type: PaymentTypeValue;
    method: PaymentMethodValue;
    amount: number;
    transactionId: string | null;
    senderNumber: string | null;
    screenshotUrl: string | null;
    walletId: number | null;
    walletName: string | null;
    isVerified: boolean;
    isRejected: boolean;
    rejectionReason: string | null;
  }[];
  statusHistory: {
    id: number;
    fromStatus: OrderStatusValue | null;
    toStatus: OrderStatusValue;
    byUser: string;
    at: string;
    note: string | null;
  }[];
  editRequests: {
    id: number;
    status: "PENDING" | "APPROVED" | "REJECTED";
    requestedBy: string;
    reason: string | null;
    reviewNote: string | null;
    createdAt: string;
  }[];
  invoices: {
    id: number;
    version: number;
    generatedAt: string;
  }[];
  whatsappSend: {
    status: "SENT" | "FAILED";
    trigger: "AUTO_CONFIRM" | "AUTO_EDIT" | "MANUAL";
    toPhone: string;
    error: string | null;
    createdAt: string;
  } | null; // latest WhatsApp API send attempt for this order
  shipment: {
    id: number;
    courier: string;
    trackingNo: string | null;
    status: ShipmentStatusValue;
    handoverDate: string;
    expectedDelivery: string | null;
    codAmount: number;
    codReceived: boolean;
    codReceivedAt: string | null;
    deliveredAt: string | null;
    returnedAt: string | null;
    returnApproved: boolean;
    returnReceivedAt: string | null; // §6n — receive-time inspection stamp
    consignmentId: number | null;
    trackingUrl: string | null; // §R7 — public tracking link
    weightKg: number | null; // §R7 — our recorded weight (BOM sum)
    steadfastWeightKg: number | null; // §R7 — what Steadfast counted
    steadfastStatus: string | null;
    // §6m — In Transit sub-state + rider info
    courierStatus:
      | "PENDING"
      | "ASSIGNED"
      | "DELIVERY_APPROVAL_PENDING"
      | "RETURN_APPROVAL_PENDING"
      | null;
    riderName: string | null;
    riderPhone: string | null;
    // §R6 — time-in-status clocks (ISO)
    inTransitAt: string | null;
    courierStatusAt: string | null;
    onHold: boolean;
    needsAttention: boolean;
    trackingEvents: {
      id: number;
      message: string;
      eventAt: string;
      source: string;
    }[];
    // §R7 — courier cost estimate + actual (COSTS: cost-visible roles only).
    courierCostActual?: number | null;
    courierCostEstimated?: number | null;
  } | null;
}

// §R7 — a labelled "Ours: … / SF: …" pair for the courier block. Mirrors the In
// Transit tab's OursVsSf: Steadfast's figure goes red with ⚠ when it exceeds our
// own by more than the tolerance. "SF: —" until Steadfast reports its number.
function CourierCompare({
  label,
  ours,
  sf,
  tolerancePct,
  format,
}: {
  label: string;
  ours: number | null | undefined;
  sf: number | null | undefined;
  tolerancePct: number;
  format: (n: number) => string;
}) {
  const over = isOvercharged(ours ?? null, sf ?? null, tolerancePct);
  return (
    <div>
      <div className="text-muted-foreground">{label}</div>
      <div className="leading-tight">
        <span className="text-muted-foreground">
          Ours: {ours != null ? format(ours) : "—"}
        </span>
        {" · "}
        <span
          className={
            over ? "font-semibold text-red-600 dark:text-red-400" : undefined
          }
        >
          SF: {sf != null ? format(sf) : "—"}
          {over && " ⚠"}
        </span>
      </div>
    </div>
  );
}

// §R6/§R7 — total time in transit + time in the current sub-status, escalating
// amber → red the longer the parcel sits (same thresholds as the In Transit tab).
function TransitDuration({
  inTransitAt,
  courierStatusAt,
  nowMs,
  amberDays,
  redDays,
}: {
  inTransitAt: string;
  courierStatusAt: string | null;
  nowMs: number;
  amberDays: number;
  redDays: number;
}) {
  const level = stuckLevel(courierStatusAt, nowMs, amberDays, redDays);
  return (
    <div
      className={
        level === "red"
          ? "font-medium text-red-600 dark:text-red-400"
          : level === "amber"
            ? "text-amber-700 dark:text-amber-400"
            : undefined
      }
    >
      {formatDuration(nowMs - new Date(inTransitAt).getTime())}
      {level === "red" && " ⚠"}
      {courierStatusAt && (
        <span className="text-xs text-muted-foreground">
          {" "}
          · this status {formatDuration(nowMs - new Date(courierStatusAt).getTime())}
        </span>
      )}
    </div>
  );
}

export function OrderDetailClient({
  order,
  canEdit,
  editBlockedReason,
  canRequestEdit,
  canAddPayment,
  canVerifyPayment,
  canApprove,
  allowedTransitions,
  overrideTargets = [],
  canHandDeliver = false,
  wallets,
  waApiEnabled,
  currency,
  showCosts,
  overchargeTolerancePct,
  stuckAmberDays,
  stuckRedDays,
  nowMs,
  printSection,
  website,
}: {
  order: OrderDetail;
  canEdit: boolean; // direct edit (privileged or within window)
  editBlockedReason: string | null; // why direct edit is unavailable
  canRequestEdit: boolean; // SE after window
  canAddPayment: boolean;
  canVerifyPayment: boolean; // Accounts sign-off (SPEC §8)
  canApprove: boolean;
  allowedTransitions: OrderStatusValue[]; // already permission-filtered
  overrideTargets?: OrderStatusValue[]; // 9 Dec 2026 — Admin override (orders.status_override): any → any
  canHandDeliver?: boolean; // 9 Dec 2026 — PACKED, no shipment, courier.ship/manage
  wallets: WalletOption[]; // active receiving wallets for the payment dialog
  waApiEnabled: boolean; // WhatsApp Cloud API configured + enabled (SPEC §5 Phase 4)
  currency: CurrencyDisplay | null; // customer-currency rate for this customer's country (§5)
  showCosts: boolean; // §R7 — cost-visible role: shows courier cost estimate + actual
  overchargeTolerancePct: number; // §R7/§R4 — Ours-vs-SF overcharge highlight tolerance
  stuckAmberDays: number; // §R7/§R6 — duration escalation thresholds (days)
  stuckRedDays: number;
  nowMs: number; // §R6 — server render time; durations compute against it
  printSection?: React.ReactNode; // PHOTO_PRINT PP-4 — "Photos & cards", under Items
  website?: WebsiteOrderPanelData | null; // ROUND3 W-6 — the Website panel (website orders only)
}) {
  const router = useRouter();

  // ---- payment dialog ----
  const [payOpen, setPayOpen] = useState(false);
  const [payType, setPayType] = useState<PaymentTypeValue>("PARTIAL");
  const [payMethod, setPayMethod] = useState<PaymentMethodValue | "">("");
  const [payWallet, setPayWallet] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payTxn, setPayTxn] = useState("");
  const [paySender, setPaySender] = useState("");
  const [payScreenshot, setPayScreenshot] = useState("");
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState<number | null>(null);

  // ---- payment reject dialog ----
  const [rejectId, setRejectId] = useState<number | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // ---- WhatsApp API send (SPEC §5 / §16 Phase 4) ----
  const [waSending, setWaSending] = useState(false);

  const payMfsMissingTxn =
    !!payMethod && MFS_METHODS.includes(payMethod) && !payTxn.trim();

  async function addPayment() {
    setSaving(true);
    const res = await fetch(`/api/orders/${order.id}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: payType,
        method: payMethod,
        amount: Number(payAmount),
        walletId: Number(payWallet),
        transactionId: payTxn || null,
        senderNumber: paySender || null,
        screenshotUrl: payScreenshot || null,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to record payment");
      return;
    }
    const data = await res.json();
    toast.success(
      `Payment recorded${data.autoVerified ? " and auto-verified" : ""} — due is now ${money(data.due)}`
    );
    setPayOpen(false);
    setPayAmount("");
    setPayTxn("");
    setPaySender("");
    setPayScreenshot("");
    setPayWallet("");
    router.refresh();
  }

  async function resolvePayment(
    id: number,
    action: "verify" | "reject" | "reopen",
    reason?: string
  ) {
    setVerifying(id);
    const res = await fetch(`/api/payments/${id}/verify`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, reason: reason ?? null }),
    });
    setVerifying(null);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to update payment");
      return false;
    }
    const data = await res.json();
    toast.success(
      action === "verify"
        ? "Payment verified"
        : action === "reject"
          ? `Payment rejected — due is now ${money(data.due)}`
          : "Payment reopened"
    );
    router.refresh();
    return true;
  }

  async function submitRejectPayment() {
    if (rejectId === null || rejectReason.trim().length < 3) return;
    const ok = await resolvePayment(rejectId, "reject", rejectReason.trim());
    if (ok) {
      setRejectId(null);
      setRejectReason("");
    }
  }

  // ---- 9 Dec 2026: hand delivery ----
  const [handTarget, setHandTarget] = useState<HandDeliveryTarget | null>(null);

  // ---- status change dialog ----
  const [statusOpen, setStatusOpen] = useState(false);
  const [statusTo, setStatusTo] = useState<OrderStatusValue | null>(null);
  const [statusNote, setStatusNote] = useState("");
  const [statusOverride, setStatusOverride] = useState(false);

  function openStatus(to: OrderStatusValue, override = false) {
    setStatusTo(to);
    setStatusNote("");
    setStatusOverride(override);
    setStatusOpen(true);
  }
  const noteRequired = statusTo === "CANCELLED" || statusOverride;

  async function changeStatus() {
    if (!statusTo) return;
    setSaving(true);
    const res = await fetch(`/api/orders/${order.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: statusTo,
        note: statusNote || null,
        ...(statusOverride ? { override: true } : {}),
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to change status");
      return;
    }
    toast.success(`Order moved to ${ORDER_STATUS_LABELS[statusTo]}`);
    const done = await res.json().catch(() => null);
    if (done?.warning) toast.warning(done.warning); // PP-7: photos not printed
    setStatusOpen(false);
    router.refresh();
  }

  // ---- edit request review ----
  async function review(requestId: number, action: "APPROVE" | "REJECT") {
    const note =
      action === "REJECT"
        ? prompt("Rejection note (optional)") ?? undefined
        : undefined;
    const res = await fetch(`/api/edit-requests/${requestId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, note }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      toast.error(data?.error ?? "Failed to review edit request");
      return;
    }
    toast.success(action === "APPROVE" ? "Edit applied" : "Request rejected");
    router.refresh();
  }

  const pendingRequest = order.editRequests.find((r) => r.status === "PENDING");
  // Rejected payments (money never received, SPEC §8) don't count as paid — so
  // Paid + Due stays equal to the total after a rejection.
  const paid = order.payments.reduce(
    (s, p) => (p.isRejected ? s : s + (p.type === "REFUND" ? -p.amount : p.amount)),
    0
  );

  // ---- invoice (§5): download / print / WhatsApp ----
  const latestInvoice = order.invoices[0] ?? null; // serialized newest-first
  const invoiceAvailable = latestInvoice !== null || orderIsInvoiceable(order.status);
  const invoiceUrl = `/api/orders/${order.id}/invoice`;

  // Loads the PDF inline in a hidden iframe and opens the print dialog.
  function printInvoice() {
    document.getElementById("invoice-print-frame")?.remove();
    const frame = document.createElement("iframe");
    frame.id = "invoice-print-frame";
    frame.style.display = "none";
    frame.src = `${invoiceUrl}?disposition=inline`;
    frame.onload = () => frame.contentWindow?.print();
    document.body.appendChild(frame);
  }

  // wa.me pre-filled message to the customer (SPEC §5) — the SE attaches the
  // downloaded PDF in the same chat. Same builder as the API-send caption, so
  // both paths read identically (incl. the customer-currency approx lines).
  const waText = buildInvoiceMessage(
    {
      orderNo: order.orderNo,
      customerName: order.customer.name,
      totalAmount: order.totalAmount,
      advanceAmount: order.advanceAmount,
      dueAmount: order.dueAmount,
      recipientName: order.recipientName,
      district: order.district,
    },
    currency
  );
  const waHref = `https://wa.me/${order.customer.phoneForeign.replace(/\D/g, "")}?text=${encodeURIComponent(waText)}`;

  // API send (SPEC §5 / §16 Phase 4): pushes the PDF into the customer's chat
  // directly — no download/attach step.
  async function sendWhatsApp() {
    setWaSending(true);
    try {
      const res = await fetch(`/api/orders/${order.id}/invoice/whatsapp`, {
        method: "POST",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "WhatsApp send failed");
      toast.success(`Invoice sent to +${body.toPhone} on WhatsApp`);
      router.refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "WhatsApp send failed");
      router.refresh(); // the failed attempt is logged — show it
    } finally {
      setWaSending(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-mono text-xl font-semibold">{order.orderNo}</h1>
        <StatusBadge status={order.status} />
        {order.source === "WEBSITE" && (
          <Badge variant="outline" className="border-sky-300 bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
            Website{order.webRef ? ` · ${order.webRef}` : ""}
          </Badge>
        )}
        <span className="text-sm text-muted-foreground">
          {formatDateTime(order.createdAt)} · {order.salesExecutive.name}
          {order.team ? ` · ${order.team.name}` : ""}
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {canEdit && (
            <Button variant="outline" asChild>
              <Link href={`/orders/${order.id}/edit`}>Edit</Link>
            </Button>
          )}
          {canRequestEdit && !pendingRequest && (
            <Button variant="outline" asChild>
              <Link href={`/orders/${order.id}/edit`}>Request edit</Link>
            </Button>
          )}
          {allowedTransitions.map((to) => (
            <Button
              key={to}
              variant={to === "CANCELLED" ? "destructive" : "default"}
              onClick={() => openStatus(to)}
            >
              → {ORDER_STATUS_LABELS[to]}
            </Button>
          ))}
          {overrideTargets.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline">
                  Change status (Admin) <ChevronDown className="ml-1 size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Any status → any status · reason required
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {overrideTargets.map((to) => (
                  <DropdownMenuItem key={to} onSelect={() => openStatus(to, true)}>
                    {ORDER_STATUS_LABELS[to]}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {editBlockedReason && !canEdit && (
        <p className="text-sm text-muted-foreground">{editBlockedReason}</p>
      )}

      {order.status === "CANCELLED" && order.cancelReason && (
        <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          Cancelled: {order.cancelReason}
        </div>
      )}

      {/* ROUND3 W-6 — the website order panel */}
      {website && (
        <WebsiteOrderPanel
          orderId={order.id}
          data={website}
          canAddPayment={canAddPayment}
          onRecordAdvance={() => {
            setPayType("ADVANCE");
            setPayOpen(true);
          }}
        />
      )}

      {/* Committed-but-unpaid draft (CORRECTIONS Leads §10) */}
      {order.status === "DRAFT" && (
        <div className="rounded-md border border-slate-300 bg-slate-50 p-3 text-sm text-slate-700 dark:border-slate-700 dark:bg-slate-900/40 dark:text-slate-300">
          <span className="font-medium">Draft — awaiting advance payment.</span>{" "}
          Nothing is reserved or invoiced yet.{" "}
          {canAddPayment
            ? "Record the advance below to confirm it — the real order number is assigned then."
            : "Recording the advance payment confirms it (real order number, stock reserve, invoice)."}
        </div>
      )}

      {pendingRequest && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Pending edit request</span>
            <span className="text-muted-foreground">
              by {pendingRequest.requestedBy} ·{" "}
              {formatDateTime(pendingRequest.createdAt)}
            </span>
            {canApprove && (
              <span className="ml-auto flex gap-2">
                <Button size="sm" onClick={() => review(pendingRequest.id, "APPROVE")}>
                  Approve & apply
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => review(pendingRequest.id, "REJECT")}
                >
                  Reject
                </Button>
              </span>
            )}
          </div>
          {pendingRequest.reason && (
            <p className="mt-1 text-muted-foreground">
              Reason: {pendingRequest.reason}
            </p>
          )}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Customer (abroad)</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1 text-sm">
            <div className="font-medium">{order.customer.name}</div>
            <div>{order.customer.phoneForeign}</div>
            <div className="text-muted-foreground">{order.customer.country}</div>
            {order.customer.fbLink && (
              <a
                href={order.customer.fbLink}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 hover:underline"
              >
                Profile link
              </a>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Recipient (Bangladesh)</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1 text-sm">
            <div className="font-medium">
              {order.recipientName}
              {order.recipientRelation && (
                <span className="ml-2 text-muted-foreground">
                  ({order.recipientRelation})
                </span>
              )}
            </div>
            <div>{order.recipientPhoneBd}</div>
            <div className="text-muted-foreground">
              {joinAddress(order.deliveryAddress, order.thana, order.district)}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
              {order.occasion && <span>Occasion: {order.occasion} ·</span>}
              {/* Delivery timing (CORRECTIONS Orders §1) — 🎯 highlights fixed dates */}
              {order.deliveryDateMode === "FIXED" &&
              order.requestedDeliveryDate ? (
                <Badge className="bg-violet-100 text-violet-800 hover:bg-violet-100 dark:bg-violet-950 dark:text-violet-300">
                  🎯 Deliver ON {formatDate(order.requestedDeliveryDate)}
                </Badge>
              ) : order.deliveryDateMode === "ASAP" ? (
                <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-300">
                  ⚡ {DELIVERY_DATE_MODE_LABELS.ASAP}
                </Badge>
              ) : (
                <span>Delivery: {DELIVERY_DATE_MODE_LABELS.ANY_DAY}</span>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {(order.shipment || order.status === "PACKED") && (
        <Card>
          <CardHeader>
            <CardTitle>Courier / Shipment</CardTitle>
            <CardDescription>
              {order.shipment
                ? "The full courier picture — status, rider, tracking and cost — mirrors the shipment (managed under the Courier module)."
                : "Packed and ready — hand over to a courier from the Courier module, or mark it hand delivered."}
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {order.shipment ? (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <div className="text-muted-foreground">Courier</div>
                  <div className="font-medium">
                    {order.shipment.courier === HAND_DELIVERY_COURIER ? HAND_DELIVERY_LABEL : order.shipment.courier}
                  </div>
                </div>
                {/* §R7 — Consignment ID + clickable tracking link */}
                <div>
                  <div className="text-muted-foreground">Consignment ID</div>
                  <div className="font-mono text-xs">
                    {order.shipment.consignmentId ?? "—"}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">Tracking</div>
                  {order.shipment.trackingUrl ? (
                    <a
                      href={order.shipment.trackingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-xs text-primary underline-offset-4 hover:underline"
                      title="Open the Steadfast tracking page"
                    >
                      {order.shipment.trackingNo ?? "Track"} ↗
                    </a>
                  ) : (
                    <div className="font-mono text-xs">
                      {order.shipment.trackingNo ?? "—"}
                    </div>
                  )}
                </div>
                <div>
                  <div className="text-muted-foreground">Status</div>
                  <Badge
                    variant={
                      order.shipment.status === "DELIVERED"
                        ? "secondary"
                        : order.shipment.status === "RETURNED"
                          ? "destructive"
                          : "outline"
                    }
                  >
                    {SHIPMENT_STATUS_LABELS[order.shipment.status]}
                  </Badge>
                </div>
                <div>
                  <div className="text-muted-foreground">Handover</div>
                  <div>{formatDate(order.shipment.handoverDate)}</div>
                </div>
                <div>
                  <div className="text-muted-foreground">Expected delivery</div>
                  <div>
                    {order.shipment.expectedDelivery
                      ? formatDate(order.shipment.expectedDelivery)
                      : "—"}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">COD with courier</div>
                  <div>
                    {money(order.shipment.codAmount)}{" "}
                    {order.shipment.codAmount > 0 &&
                      (order.shipment.codReceived ? (
                        <Badge variant="secondary" className="ml-1">
                          Received
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="ml-1">
                          Pending
                        </Badge>
                      ))}
                  </div>
                </div>
                {order.shipment.deliveredAt && (
                  <div>
                    <div className="text-muted-foreground">Delivered</div>
                    <div>{formatDateTime(order.shipment.deliveredAt)}</div>
                  </div>
                )}
                {/* §6m/§R2 — In Transit sub-state + rider (courier-side journey).
                    ASSIGNED only shows with a real rider on record. */}
                {order.shipment.status === "IN_TRANSIT" && (
                  <div>
                    <div className="text-muted-foreground">Courier status</div>
                    <Badge variant="outline">
                      {
                        COURIER_STATUS_LABELS[
                          displayedCourierStatus(
                            order.shipment.courierStatus,
                            !!order.shipment.riderName
                          )
                        ]
                      }
                    </Badge>
                  </div>
                )}
                {order.shipment.status === "IN_TRANSIT" && (
                  <div>
                    <div className="text-muted-foreground">Rider</div>
                    {order.shipment.riderName ? (
                      <div>
                        {order.shipment.riderName}
                        {order.shipment.riderPhone && (
                          <span className="ml-1 font-mono text-xs text-muted-foreground">
                            {order.shipment.riderPhone}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="text-muted-foreground">
                        —
                        {order.shipment.trackingUrl && (
                          <a
                            href={order.shipment.trackingUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-2 text-xs text-primary underline-offset-2 hover:underline"
                          >
                            view tracking page
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {/* §R6 — time in transit + time in the current sub-status, with
                    the same amber/red escalation as the In Transit tab. */}
                {order.shipment.status === "IN_TRANSIT" &&
                  order.shipment.inTransitAt && (
                    <div>
                      <div className="text-muted-foreground">Time in transit</div>
                      <TransitDuration
                        inTransitAt={order.shipment.inTransitAt}
                        courierStatusAt={order.shipment.courierStatusAt}
                        nowMs={nowMs}
                        amberDays={stuckAmberDays}
                        redDays={stuckRedDays}
                      />
                    </div>
                  )}
                {/* §R7 — our recorded weight vs Steadfast's counted weight (not
                    cost data → shown to every role). */}
                {(order.shipment.weightKg != null ||
                  order.shipment.steadfastWeightKg != null) && (
                  <CourierCompare
                    label="Weight (ours / SF)"
                    ours={order.shipment.weightKg}
                    sf={order.shipment.steadfastWeightKg}
                    tolerancePct={overchargeTolerancePct}
                    format={(n) => `${n} kg`}
                  />
                )}
                {/* §R7 — our zone+weight estimate vs Steadfast's counted charge.
                    A COST comparison → cost-visible roles only. */}
                {showCosts &&
                  (order.shipment.courierCostEstimated != null ||
                    order.shipment.courierCostActual != null) && (
                    <CourierCompare
                      label="Courier charge (ours / SF)"
                      ours={order.shipment.courierCostEstimated}
                      sf={order.shipment.courierCostActual}
                      tolerancePct={overchargeTolerancePct}
                      format={money}
                    />
                  )}
                {order.shipment.returnedAt && (
                  <div>
                    <div className="text-muted-foreground">Returned</div>
                    <div>
                      {formatDateTime(order.shipment.returnedAt)}
                      {/* §6n — the Packaging team's receive-inspection state */}
                      {order.shipment.returnReceivedAt ? (
                        <Badge variant="outline" className="ml-1 bg-green-100 text-green-800">
                          Received {formatDate(order.shipment.returnReceivedAt)}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="ml-1 bg-orange-100 text-orange-800">
                          Awaiting warehouse receive
                        </Badge>
                      )}
                    </div>
                  </div>
                )}
                </div>

                {/* Steadfast flags (STEADFAST_INTEGRATION.md §3B) */}
                {(order.shipment.steadfastStatus ||
                  order.shipment.onHold ||
                  order.shipment.needsAttention) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {order.shipment.steadfastStatus && (
                      <Badge variant="outline">
                        Steadfast: {order.shipment.steadfastStatus}
                      </Badge>
                    )}
                    {order.shipment.onHold && (
                      <Badge variant="outline" className="bg-amber-100 text-amber-800">
                        ⚠ On hold
                      </Badge>
                    )}
                    {order.shipment.needsAttention && (
                      <Badge variant="outline" className="bg-orange-100 text-orange-800">
                        ⚠ Needs attention
                      </Badge>
                    )}
                  </div>
                )}

                {/* Tracking timeline (§3A payload 2) */}
                {order.shipment.trackingEvents.length > 0 && (
                  <div>
                    <div className="mb-1 text-muted-foreground">Tracking timeline</div>
                    <ol className="space-y-1.5 border-l pl-4">
                      {order.shipment.trackingEvents.map((t) => (
                        <li key={t.id} className="relative">
                          <span className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-muted-foreground/50" />
                          <span>{t.message}</span>
                          <span className="ml-2 text-xs text-muted-foreground">
                            {formatDateTime(t.eventAt)} · {t.source}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted-foreground">
                  No shipment yet. It appears in the Courier module&apos;s pending-handover
                  queue.
                </p>
                {canHandDeliver && (
                  <Button
                    variant="outline"
                    onClick={() =>
                      setHandTarget({
                        id: order.id,
                        orderNo: order.orderNo,
                        recipientName: order.recipientName,
                        codAmount: null,
                      })
                    }
                  >
                    {HAND_DELIVERY_LABEL}
                  </Button>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Invoice (ইনভয়েস)</CardTitle>
            <CardDescription>
              {latestInvoice ? (
                <>
                  {order.orderNo} · v{latestInvoice.version} · generated{" "}
                  {formatDateTime(latestInvoice.generatedAt)}
                  {order.invoices.length > 1 &&
                    " · regenerated after an approved edit — old versions kept"}
                </>
              ) : invoiceAvailable ? (
                "Not generated yet — it will be created on first download."
              ) : (
                "Generated automatically when the order is confirmed."
              )}
            </CardDescription>
          </div>
          {invoiceAvailable && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" asChild>
                <a href={invoiceUrl}>
                  <Download className="mr-1 size-4" /> Download PDF
                </a>
              </Button>
              <Button variant="outline" onClick={printInvoice}>
                <Printer className="mr-1 size-4" /> Print
              </Button>
              {waApiEnabled ? (
                <>
                  <Button
                    onClick={sendWhatsApp}
                    disabled={waSending}
                    className="bg-green-600 text-white hover:bg-green-700"
                  >
                    <MessageCircle className="mr-1 size-4" />
                    {waSending ? "Sending…" : "Send via WhatsApp"}
                  </Button>
                  <Button variant="outline" asChild>
                    <a href={waHref} target="_blank" rel="noreferrer">
                      Open chat
                    </a>
                  </Button>
                </>
              ) : (
                <Button asChild className="bg-green-600 text-white hover:bg-green-700">
                  <a href={waHref} target="_blank" rel="noreferrer">
                    <MessageCircle className="mr-1 size-4" /> Send via WhatsApp
                  </a>
                </Button>
              )}
            </div>
          )}
        </CardHeader>
        {invoiceAvailable && (
          <CardContent className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {waApiEnabled ? (
              order.whatsappSend ? (
                order.whatsappSend.status === "SENT" ? (
                  <span className="text-green-700 dark:text-green-500">
                    ✓ Sent to +{order.whatsappSend.toPhone} ·{" "}
                    {order.whatsappSend.trigger === "MANUAL"
                      ? "manual"
                      : "automatic"}{" "}
                    · {formatDateTime(order.whatsappSend.createdAt)}
                  </span>
                ) : (
                  <span className="text-destructive">
                    ✗ Last WhatsApp send failed (
                    {formatDateTime(order.whatsappSend.createdAt)})
                    {order.whatsappSend.error ? ` — ${order.whatsappSend.error}` : ""}
                  </span>
                )
              ) : (
                <span>Not sent via WhatsApp yet.</span>
              )
            ) : (
              <span>
                WhatsApp opens the customer&apos;s chat with the message pre-filled —
                attach the downloaded PDF there.
              </span>
            )}
            {order.invoices.length > 1 && (
              <span className="ml-auto">
                Older versions:{" "}
                {order.invoices.slice(1).map((inv, i) => (
                  <span key={inv.id}>
                    {i > 0 && " · "}
                    <a
                      className="underline"
                      href={`${invoiceUrl}?version=${inv.version}`}
                    >
                      v{inv.version}
                    </a>
                  </span>
                ))}
              </span>
            )}
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Unit price</TableHead>
                <TableHead className="text-right">Line total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {order.items.map((it) => (
                <TableRow key={it.id}>
                  <TableCell>
                    <span className="font-medium">{it.name}</span>
                    {it.code && (
                      <span className="ml-2 font-mono text-xs text-muted-foreground">
                        {it.code}
                      </span>
                    )}
                    {(it.choiceSelections?.length ?? 0) > 0 && (
                      <span className="block text-xs text-muted-foreground">
                        {it.choiceSelections!
                          .map(
                            (s) =>
                              `${s.label}: ${s.name}` +
                              (s.extraPrice
                                ? ` (${signedMoney(s.extraPrice)}${(s.qty ?? 1) > 1 ? ` × ${s.qty}` : ""})`
                                : "")
                          )
                          .join(" · ")}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">
                      {it.itemType === "PACKAGE" ? "Package" : "Product"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">{it.qty}</TableCell>
                  <TableCell className="text-right">
                    {money(it.unitPrice)}
                  </TableCell>
                  <TableCell className="text-right">
                    {money(it.lineTotal)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="mt-3 ml-auto grid max-w-xs gap-1 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span>{money(order.subtotal)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Discount</span>
              <span>−{money(order.discount)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Courier charge</span>
              <span>{money(order.courierCharge)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Total</span>
              <span>{money(order.totalAmount)}</span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>Paid</span>
              <span>{money(paid)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Due</span>
              <span className={order.dueAmount > 0 ? "text-amber-700" : ""}>
                {money(order.dueAmount)}
              </span>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <span>COD to collect</span>
              <span>{money(order.codAmount)}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {printSection}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle>Payments</CardTitle>
            <CardDescription>
              Every payment recomputes the due amount. MFS transaction IDs are
              globally unique.
            </CardDescription>
          </div>
          {canAddPayment && (
            <Button onClick={() => setPayOpen(true)}>Add payment</Button>
          )}
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Wallet</TableHead>
                  <TableHead>Txn ID</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Verified</TableHead>
                  {canVerifyPayment && (
                    <TableHead className="text-right">Action</TableHead>
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {order.payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>{formatDateTime(p.paymentDate)}</TableCell>
                    <TableCell>{PAYMENT_TYPE_LABELS[p.type]}</TableCell>
                    <TableCell>{PAYMENT_METHOD_LABELS[p.method]}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {p.walletName ?? "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {p.transactionId ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      {p.type === "REFUND" ? (
                        <span className="text-red-600">−{money(p.amount)}</span>
                      ) : (
                        money(p.amount)
                      )}
                    </TableCell>
                    <TableCell>
                      {p.isRejected ? (
                        <Badge
                          variant="destructive"
                          title={p.rejectionReason ?? undefined}
                        >
                          Rejected
                        </Badge>
                      ) : p.isVerified ? (
                        <Badge variant="secondary">Verified</Badge>
                      ) : (
                        <Badge variant="outline">Unverified</Badge>
                      )}
                    </TableCell>
                    {canVerifyPayment && (
                      <TableCell className="text-right">
                        {p.isVerified || p.isRejected ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={verifying === p.id}
                            onClick={() => resolvePayment(p.id, "reopen")}
                          >
                            Reopen
                          </Button>
                        ) : (
                          <div className="flex justify-end gap-1">
                            <Button
                              size="sm"
                              disabled={verifying === p.id}
                              onClick={() => resolvePayment(p.id, "verify")}
                            >
                              Verify
                            </Button>
                            <Button
                              variant="destructive"
                              size="sm"
                              disabled={verifying === p.id}
                              onClick={() => {
                                setRejectId(p.id);
                                setRejectReason("");
                              }}
                            >
                              Reject
                            </Button>
                          </div>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
                {order.payments.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={canVerifyPayment ? 8 : 7}
                      className="text-center text-muted-foreground"
                    >
                      No payments recorded.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Status history</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {order.statusHistory.map((h) => (
              <div key={h.id} className="flex flex-wrap items-baseline gap-2">
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(h.at)}
                </span>
                <span>
                  {h.fromStatus
                    ? `${ORDER_STATUS_LABELS[h.fromStatus]} → `
                    : "Created as "}
                  <span className="font-medium">
                    {ORDER_STATUS_LABELS[h.toStatus]}
                  </span>
                </span>
                <span className="text-muted-foreground">by {h.byUser}</span>
                {h.note && (
                  <span className="w-full text-xs text-muted-foreground">
                    “{h.note}”
                  </span>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Notes & edit requests</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            {/* 3-note system (CORRECTIONS Orders §6d) */}
            <div>
              <div className="text-muted-foreground">Order note (internal)</div>
              <div>{order.notes ?? "—"}</div>
            </div>
            <div>
              <div className="text-muted-foreground">
                Invoice note (printed — customer sees it)
              </div>
              <div>{order.invoiceNote ?? "—"}</div>
            </div>
            <div>
              <div className="text-muted-foreground">
                Courier note (sent to Steadfast)
              </div>
              <div>{order.courierNote ?? "—"}</div>
            </div>
            {order.editRequests.length > 0 && (
              <div className="grid gap-2">
                <div className="text-muted-foreground">Edit requests</div>
                {order.editRequests.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        r.status === "PENDING"
                          ? "outline"
                          : r.status === "APPROVED"
                            ? "secondary"
                            : "destructive"
                      }
                    >
                      {r.status}
                    </Badge>
                    <span>{r.requestedBy}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(r.createdAt)}
                    </span>
                    {r.reason && (
                      <span className="w-full text-xs text-muted-foreground">
                        “{r.reason}”
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Add payment dialog */}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add payment — {order.orderNo}</DialogTitle>
            <DialogDescription>
              Current due: {money(order.dueAmount)}. Refunds are entered as
              positive amounts and add back to due.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label>Type</Label>
                <Select
                  value={payType}
                  onValueChange={(v) => setPayType(v as PaymentTypeValue)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {PAYMENT_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label>Method</Label>
                <Select
                  value={payMethod}
                  onValueChange={(v) => setPayMethod(v as PaymentMethodValue)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Pick method" />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {PAYMENT_METHOD_LABELS[m]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label>Amount (৳)</Label>
                <Input
                  type="number"
                  min="0"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label>
                  Transaction ID
                  {payMethod && MFS_METHODS.includes(payMethod)
                    ? ""
                    : " (optional)"}
                </Label>
                <Input
                  value={payTxn}
                  onChange={(e) => setPayTxn(e.target.value)}
                />
              </div>
            </div>
            <div className="grid gap-2">
              <Label>Received in wallet</Label>
              {wallets.length === 0 ? (
                <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                  No active wallets. Ask an admin to add a company account under
                  Money → Wallets before recording payments.
                </p>
              ) : (
                <Select value={payWallet} onValueChange={setPayWallet}>
                  <SelectTrigger>
                    <SelectValue placeholder="Pick receiving account" />
                  </SelectTrigger>
                  <SelectContent>
                    {wallets.map((w) => (
                      <SelectItem key={w.id} value={String(w.id)}>
                        {w.name} · {WALLET_TYPE_LABELS[w.type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
            <div className="grid gap-2">
              <Label>Sender wallet number (optional)</Label>
              <Input
                value={paySender}
                onChange={(e) => setPaySender(e.target.value)}
              />
            </div>
            <PhotoField value={payScreenshot} onChange={setPayScreenshot} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={addPayment}
              disabled={
                saving ||
                !payMethod ||
                !payWallet ||
                !(Number(payAmount) > 0) ||
                payMfsMissingTxn
              }
            >
              {saving ? "Saving…" : "Record payment"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject payment dialog — reason required (SPEC §8) */}
      <Dialog
        open={rejectId !== null}
        onOpenChange={(o) => !o && setRejectId(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reject payment</DialogTitle>
            <DialogDescription>
              Mark this payment as not received. It is removed from the order&apos;s
              paid amount (due goes back up) and from collections. Add a reason.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label>Reason</Label>
            <Textarea
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="e.g. No matching entry in the bKash statement / fake txn ID"
              rows={3}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectId(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={submitRejectPayment}
              disabled={rejectReason.trim().length < 3 || verifying === rejectId}
            >
              Reject payment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <HandDeliveryDialog target={handTarget} onClose={() => setHandTarget(null)} onDone={() => router.refresh()} />

      {/* Status change dialog */}
      <Dialog open={statusOpen} onOpenChange={setStatusOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {statusOverride ? "Admin override: " : ""}Move to{" "}
              {statusTo ? ORDER_STATUS_LABELS[statusTo] : ""}
            </DialogTitle>
            <DialogDescription>
              {statusOverride
                ? `${ORDER_STATUS_LABELS[order.status]} → ${statusTo ? ORDER_STATUS_LABELS[statusTo] : ""}, skipping the normal steps. Stock and the courier record follow the new status; the reason is saved in the status history as your override.`
                : statusTo === "CANCELLED"
                  ? "A cancel reason is required and will be stored on the order."
                  : "The change is timestamped and logged in the status history."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label>
              {statusOverride
                ? "Reason (required)"
                : statusTo === "CANCELLED"
                  ? "Cancel reason"
                  : "Note (optional)"}
            </Label>
            <Textarea
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatusOpen(false)}>
              Cancel
            </Button>
            <Button
              variant={statusTo === "CANCELLED" ? "destructive" : "default"}
              onClick={changeStatus}
              disabled={
                saving || (noteRequired && !statusNote.trim())
              }
            >
              {saving ? "Saving…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
