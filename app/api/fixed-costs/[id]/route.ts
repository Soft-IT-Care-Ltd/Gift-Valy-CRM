import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission, apiError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { FIXED_COST_REF, fixedCostSchema } from "@/lib/fixed-costs";

type Params = { params: Promise<{ id: string }> };

// 9 Dec 2026 — edit a fixed cost (changes only future months; posted expenses
// keep their amount), or delete one. A cost with posted months is never
// deleted — it is switched off instead, so the history keeps its link.
export async function PATCH(req: Request, { params }: Params) {
  try {
    const session = await requirePermission("expenses.create");
    const id = Number((await params).id);
    const data = fixedCostSchema.partial().parse(await req.json());
    const before = await prisma.fixedCost.findUnique({ where: { id } });
    if (!before) return NextResponse.json({ error: "Fixed cost not found" }, { status: 404 });
    if (data.categoryId != null) {
      const category = await prisma.expenseCategory.findUnique({ where: { id: data.categoryId }, select: { id: true } });
      if (!category) return NextResponse.json({ error: "Category not found" }, { status: 400 });
    }
    await prisma.fixedCost.update({
      where: { id },
      data: {
        name: data.name,
        categoryId: data.categoryId,
        amount: data.amount,
        walletId: data.walletId === undefined ? undefined : data.walletId,
        dayOfMonth: data.dayOfMonth,
        notes: data.notes === undefined ? undefined : data.notes,
        isActive: data.isActive,
        updatedBy: session.user.id,
      },
    });
    await logAudit({
      userId: session.user.id,
      action: "fixed_cost.update",
      entity: "fixed_costs",
      entityId: id,
      before: { ...before, amount: Number(before.amount) },
      after: { ...data },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const session = await requirePermission("expenses.create");
    const id = Number((await params).id);
    const before = await prisma.fixedCost.findUnique({ where: { id } });
    if (!before) return NextResponse.json({ error: "Fixed cost not found" }, { status: 404 });
    const posted = await prisma.expense.count({ where: { refTable: FIXED_COST_REF, refId: id } });
    if (posted > 0) {
      await prisma.fixedCost.update({ where: { id }, data: { isActive: false, updatedBy: session.user.id } });
    } else {
      await prisma.fixedCost.delete({ where: { id } });
    }
    await logAudit({
      userId: session.user.id,
      action: posted > 0 ? "fixed_cost.deactivate" : "fixed_cost.delete",
      entity: "fixed_costs",
      entityId: id,
      before: { ...before, amount: Number(before.amount) },
    });
    return NextResponse.json({ ok: true, deactivated: posted > 0 });
  } catch (e) {
    return apiError(e);
  }
}
