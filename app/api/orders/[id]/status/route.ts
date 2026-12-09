import { NextResponse } from "next/server";
import { z } from "zod";
import { PACKED_UNPRINTED_WARNING } from "@/lib/print-kit";
import { prisma } from "@/lib/db";
import { requireUser, apiError, AuthzError } from "@/lib/authz";
import { getEffectivePermissions } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { generateInvoiceSafe } from "@/lib/invoice";
import {
  confirmDraftTx,
  orderScopeWhere,
  overrideOrderStatusTx,
  orderViewScope,
  statusChangePermitted,
} from "@/lib/orders";
import { syncStockForStatus } from "@/lib/stock";
import { ALLOWED_TRANSITIONS, ORDER_STATUSES } from "@/lib/order-constants";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  to: z.enum(ORDER_STATUSES),
  note: z
    .string()
    .nullable()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : null)),
  // 9 Dec 2026 — Admin override: any status → any (orders.status_override).
  override: z.boolean().optional(),
});

// Status lifecycle per SPEC §1.3, every change logged to order_status_history
// (§4.2). Stock follows the status in the same transaction (SPEC §6.3):
// RESERVE at CONFIRMED, RELEASE+OUT_SALE at PACKED (+ cost snapshot freeze),
// RELEASE on hold/cancel, IN_RETURN restore on RETURNED / post-pack cancel.
export async function POST(req: Request, { params }: Params) {
  try {
    // Base auth only — Packing has orders.pack but no view permission, so the
    // scope check below is per-case rather than requirePermission("orders.view_own").
    const session = await requireUser();
    const permissions = await getEffectivePermissions(session.user.id);
    const id = Number((await params).id);
    const { to, note, override } = bodySchema.parse(await req.json());

    const order = await prisma.order.findUnique({
      where: { id },
      include: { payments: { select: { type: true, amount: true, isRejected: true } } },
    });
    // findUnique bypasses the trash auto-filter — a trashed order (§6f) is
    // frozen until restored.
    if (!order || order.deletedAt) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    // Scope: normal view scope, or packing staff acting on the packing queue.
    const packingMove =
      to === "PACKED" &&
      order.status === "CONFIRMED" &&
      permissions.includes("orders.pack");
    if (!packingMove) {
      if (!orderViewScope(permissions)) {
        throw new AuthzError(403, "No order view permission");
      }
      const scope = await orderScopeWhere(session, permissions);
      const inScope = await prisma.order.findFirst({
        where: { AND: [{ id }, scope] },
        select: { id: true },
      });
      if (!inScope) {
        return NextResponse.json({ error: "Order not found" }, { status: 404 });
      }
    }

    // 9 Dec 2026 — Admin override: skips the lifecycle map, never the reason,
    // the COMPLETED due rule or the order scope above.
    if (override) {
      if (!permissions.includes("orders.status_override")) {
        throw new AuthzError(403, "Missing permission: orders.status_override");
      }
      if (!note) throw new AuthzError(400, "An override needs a reason");
      if (to === "COMPLETED" && Number(order.dueAmount) !== 0) {
        throw new AuthzError(
          400,
          `Cannot complete: due amount is ৳${Number(order.dueAmount)} (must be 0)`
        );
      }
      await prisma.$transaction((tx) => overrideOrderStatusTx(tx, order, to, session.user.id, note));
      await logAudit({
        userId: session.user.id,
        action: "order.status_override",
        entity: "orders",
        entityId: id,
        before: { status: order.status },
        after: { status: to, note },
      });
      if (to === "CONFIRMED") {
        const existing = await prisma.invoice.findFirst({ where: { orderId: id }, select: { id: true } });
        if (!existing) await generateInvoiceSafe(id, session.user.id);
      }
      return NextResponse.json({ ok: true });
    }

    if (!statusChangePermitted(to, permissions)) {
      throw new AuthzError(403, `Not allowed to move an order to ${to}`);
    }
    if (!ALLOWED_TRANSITIONS[order.status].includes(to)) {
      throw new AuthzError(
        400,
        `Cannot move from ${order.status} to ${to}`
      );
    }
    // ROUND3 W-6 — a website order waiting for confirmation is cancelled from
    // its Website panel, with one of the reasons: that also moves its lead to
    // LOST (lib/website-orders.ts). The generic control would leave the lead
    // COMMITTED for ever.
    if (to === "CANCELLED" && order.status === "DRAFT" && order.source === "WEBSITE") {
      throw new AuthzError(
        400,
        "Cancel a website order from its Website panel (Cancel…), choosing the reason."
      );
    }
    if (to === "CANCELLED" && !note) {
      throw new AuthzError(400, "Cancel requires a reason");
    }
    // SPEC §1.3: COMPLETED requires due_amount = 0.
    if (to === "COMPLETED" && Number(order.dueAmount) !== 0) {
      throw new AuthzError(
        400,
        `Cannot complete: due amount is ৳${Number(order.dueAmount)} (must be 0)`
      );
    }
    // SPEC §1.3: no CONFIRMED without an advance — override needs approve_edit + note.
    if (to === "CONFIRMED") {
      // Rejected payments (money never received, SPEC §8) don't count as an advance.
      const paid = order.payments.reduce(
        (s, p) =>
          p.isRejected
            ? s
            : s + (p.type === "REFUND" ? -Number(p.amount) : Number(p.amount)),
        0
      );
      if (paid <= 0) {
        if (!permissions.includes("orders.approve_edit") || !note) {
          throw new AuthzError(
            400,
            "Cannot confirm without an advance payment — TL/Admin override with a reason required"
          );
        }
      }
    }

    // DRAFT → CONFIRMED runs the full confirm-from-draft path (real GV number
    // from the order counter, reserve, lead → Converted; CORRECTIONS Leads §10).
    if (order.status === "DRAFT" && to === "CONFIRMED") {
      await prisma.$transaction(async (tx) => {
        await confirmDraftTx(tx, id, session.user.id, note);
      });
    } else {
      await prisma.$transaction(async (tx) => {
        await tx.order.update({
          where: { id },
          data: {
            status: to,
            cancelReason: to === "CANCELLED" ? note : order.cancelReason,
            updatedBy: session.user.id,
          },
        });
        await tx.orderStatusHistory.create({
          data: {
            orderId: id,
            fromStatus: order.status,
            toStatus: to,
            byUser: session.user.id,
            note,
          },
        });
        await syncStockForStatus(tx, id, to, session.user.id, note);
      });
    }
    await logAudit({
      userId: session.user.id,
      action: "order.status_change",
      entity: "orders",
      entityId: id,
      before: { status: order.status },
      after: { status: to, note },
    });
    // SPEC §5: first confirmation (e.g. ON_HOLD → CONFIRMED once the advance
    // lands) generates invoice v1 if none exists yet.
    if (to === "CONFIRMED") {
      const existing = await prisma.invoice.findFirst({
        where: { orderId: id },
        select: { id: true },
      });
      if (!existing) await generateInvoiceSafe(id, session.user.id);
    }
    // PHOTO_PRINT PP-7 — packed with photos/cards not printed: a warning, never a block.
    if (to === "PACKED") {
      const notPrinted = await prisma.orderPrintKit.count({
        where: { orderId: id, orphanedAt: null, status: { not: "PRINTED" } },
      });
      if (notPrinted > 0) return NextResponse.json({ ok: true, warning: PACKED_UNPRINTED_WARNING });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
