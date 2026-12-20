import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { apiError, requirePermission } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { dbDate } from "@/lib/orders";
import { purchaseDraftSchema } from "@/lib/purchase-drafts";

// 20 Dec 2026 (owner) — save the New purchase form (e.g. the Requirement
// Planner's pre-filled sheet) as a draft. Nothing moves: no stock, no money.
export async function POST(req: Request) {
  try {
    const session = await requirePermission("purchases.create");
    const data = purchaseDraftSchema.parse(await req.json());
    const draft = await prisma.purchaseDraft.create({
      data: {
        title: data.title,
        supplierName: data.supplierName,
        purchaseDate: data.purchaseDate ? dbDate(data.purchaseDate) : null,
        notes: data.notes,
        lines: data.lines,
        extras: data.extras,
        createdBy: session.user.id,
        updatedBy: session.user.id,
      },
      select: { id: true },
    });
    await logAudit({
      userId: session.user.id,
      action: "purchase_draft.create",
      entity: "purchase_drafts",
      entityId: draft.id,
      after: { title: data.title, lines: data.lines.length, extras: data.extras.length },
    });
    return NextResponse.json({ id: draft.id }, { status: 201 });
  } catch (e) {
    return apiError(e);
  }
}
