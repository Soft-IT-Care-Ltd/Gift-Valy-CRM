import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { apiError, requirePermission } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { dbDate } from "@/lib/orders";
import { purchaseDraftSchema } from "@/lib/purchase-drafts";

type Params = { params: Promise<{ id: string }> };

async function draftId(params: Params["params"]) {
  const id = Number((await params).id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// 20 Dec 2026 — update a saved draft (same body as creating one).
export async function PUT(req: Request, { params }: Params) {
  try {
    const session = await requirePermission("purchases.create");
    const id = await draftId(params);
    const data = purchaseDraftSchema.parse(await req.json());
    const found = id ? await prisma.purchaseDraft.findUnique({ where: { id }, select: { id: true } }) : null;
    if (!found) return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    await prisma.purchaseDraft.update({
      where: { id: found.id },
      data: {
        title: data.title,
        supplierName: data.supplierName,
        purchaseDate: data.purchaseDate ? dbDate(data.purchaseDate) : null,
        notes: data.notes,
        lines: data.lines,
        extras: data.extras,
        updatedBy: session.user.id,
      },
    });
    await logAudit({
      userId: session.user.id,
      action: "purchase_draft.update",
      entity: "purchase_drafts",
      entityId: found.id,
      after: { title: data.title, lines: data.lines.length, extras: data.extras.length },
    });
    return NextResponse.json({ id: found.id });
  } catch (e) {
    return apiError(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const session = await requirePermission("purchases.create");
    const id = await draftId(params);
    const found = id ? await prisma.purchaseDraft.findUnique({ where: { id } }) : null;
    if (!found) return NextResponse.json({ error: "Draft not found" }, { status: 404 });
    await prisma.purchaseDraft.delete({ where: { id: found.id } });
    await logAudit({
      userId: session.user.id,
      action: "purchase_draft.delete",
      entity: "purchase_drafts",
      entityId: found.id,
      before: { title: found.title, supplierName: found.supplierName, lines: found.lines, extras: found.extras },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
