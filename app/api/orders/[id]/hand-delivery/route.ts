import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireUser, apiError, AuthzError } from "@/lib/authz";
import { getEffectivePermissions } from "@/lib/rbac";
import { logAudit } from "@/lib/audit";
import { courierShipAccess } from "@/lib/courier-ship";
import { handDeliverTx } from "@/lib/hand-delivery";

type Params = { params: Promise<{ id: string }> };

const optText = z
  .string()
  .trim()
  .max(200)
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));

const bodySchema = z.object({ deliveredBy: optText, note: optText });

// 9 Dec 2026 — mark a PACKED order "Hand Delivered" (from the warehouse, no
// courier). Same people as the courier steps: courier.ship (Packing) or
// courier.manage (Admin/Manager/Accounts).
export async function POST(req: Request, { params }: Params) {
  try {
    const session = await requireUser();
    const permissions = await getEffectivePermissions(session.user.id);
    if (!courierShipAccess(permissions)) {
      throw new AuthzError(403, "Missing permission: courier.ship");
    }
    const id = Number((await params).id);
    const body = bodySchema.parse(await req.json().catch(() => ({})));
    const { shipmentId } = await prisma.$transaction((tx) => handDeliverTx(tx, id, session.user.id, body));
    await logAudit({
      userId: session.user.id,
      action: "order.hand_delivered",
      entity: "orders",
      entityId: id,
      before: { status: "PACKED" },
      after: { status: "DELIVERED", shipmentId, ...body },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
