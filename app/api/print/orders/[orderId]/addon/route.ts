import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthzError, apiError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { canEditPrintAt, printReadableOrder, requirePrintCtx } from "@/lib/print-access";
import { orderPrintAddonSchema, setOrderAddonKit } from "@/lib/print-kits";
import { loadKitViews } from "@/lib/print-kit-ops";

type Params = { params: Promise<{ orderId: string }> };

// 20 Dec 2026 (owner) — the order's own Photo card / Wishing card, added or
// changed on the order page (also for an order saved without them, or one
// from the website). Same rule as every kit change: print.edit within the
// person's order scope until the order is closed; Admin/Manager any time.
// Turning a part off that already holds photos or a card is refused.
export async function PUT(req: Request, { params }: Params) {
  try {
    const ctx = await requirePrintCtx();
    const orderId = Number((await params).orderId);
    const order = Number.isInteger(orderId) ? await printReadableOrder(ctx, orderId) : null;
    if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });
    if (!canEditPrintAt(order.status, ctx.permissions)) {
      throw new AuthzError(
        403,
        ctx.permissions.includes("print.edit")
          ? "অর্ডারটি বন্ধ হয়ে গেছে — ছবি/কার্ড বদলাতে Manager লাগবে / The order is closed — only Admin/Manager can change photos and cards now"
          : "Missing permission: print.edit"
      );
    }
    const addon = orderPrintAddonSchema.parse(await req.json());
    const result = await prisma.$transaction((tx) => setOrderAddonKit(tx, orderId, addon));
    await logAudit({
      userId: ctx.session.user.id,
      action: "print.order_addon",
      entity: "orders",
      entityId: orderId,
      before: { addon: result.before },
      after: { addon: result.after },
    });
    return NextResponse.json({ kits: await loadKitViews(orderId) });
  } catch (e) {
    return apiError(e);
  }
}
