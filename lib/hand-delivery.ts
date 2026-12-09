import type { Prisma } from "@prisma/client";
import { AuthzError } from "./authz";
import { dhakaDateBound } from "./order-constants";
import { HAND_DELIVERY_COURIER } from "./courier-constants";

// 9 Dec 2026 — Hand Delivery: a PACKED order handed to the recipient from the
// warehouse by our own person. One step PACKED → DELIVERED:
//   - a shipment of the system courier "Hand Delivery" (made on first use, COD
//     fee 0) — status DELIVERED, delivered_at now, courier cost 0, COD = the
//     order's COD, so it shows in the COD list until the cash is marked received;
//   - order → DELIVERED + status history. Stock is untouched (already out at PACKED).
export async function handDeliverTx(
  tx: Prisma.TransactionClient,
  orderId: number,
  userId: number,
  opts: { deliveredBy: string | null; note: string | null }
) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    select: { id: true, status: true, codAmount: true, deletedAt: true, shipment: { select: { id: true } } },
  });
  if (!order || order.deletedAt) throw new AuthzError(404, "Order not found");
  if (order.status !== "PACKED") {
    throw new AuthzError(400, "Only a PACKED order can be hand delivered");
  }
  if (order.shipment) {
    throw new AuthzError(400, "This order already has a courier shipment");
  }

  const courier = await tx.courier.upsert({
    where: { name: HAND_DELIVERY_COURIER },
    update: {},
    create: {
      name: HAND_DELIVERY_COURIER,
      codFeePercent: 0,
      notes: "System — delivered by hand from the warehouse (no courier).",
      createdBy: userId,
      updatedBy: userId,
    },
  });

  const now = new Date();
  const shipment = await tx.shipment.create({
    data: {
      orderId,
      courierId: courier.id,
      handoverDate: dhakaDateBound(now),
      codAmount: Math.max(0, Number(order.codAmount)),
      status: "DELIVERED",
      deliveredAt: now,
      courierCostEstimated: 0,
      courierCostActual: 0,
      riderName: opts.deliveredBy,
      createdBy: userId,
      updatedBy: userId,
    },
  });

  await tx.order.update({ where: { id: orderId }, data: { status: "DELIVERED", updatedBy: userId } });
  const parts = ["Hand delivered from the warehouse"];
  if (opts.deliveredBy) parts.push(`by ${opts.deliveredBy}`);
  await tx.orderStatusHistory.create({
    data: {
      orderId,
      fromStatus: "PACKED",
      toStatus: "DELIVERED",
      byUser: userId,
      note: `${parts.join(" ")}${opts.note ? ` — ${opts.note}` : ""}`,
    },
  });
  return { shipmentId: shipment.id };
}
