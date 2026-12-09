import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission, apiError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { FIXED_COST_REF } from "@/lib/fixed-costs";

type Params = { params: Promise<{ expenseId: string }> };

// 9 Dec 2026 — undo one posted month of a fixed cost (wrong amount, posted by
// mistake). Only fixed-cost expenses; other auto-expenses stay with their module.
export async function DELETE(_req: Request, { params }: Params) {
  try {
    const session = await requirePermission("expenses.create");
    const id = Number((await params).expenseId);
    const expense = await prisma.expense.findUnique({ where: { id } });
    if (!expense || expense.refTable !== FIXED_COST_REF) {
      return NextResponse.json({ error: "Posted fixed cost not found" }, { status: 404 });
    }
    await prisma.expense.delete({ where: { id } });
    await logAudit({
      userId: session.user.id,
      action: "expense.delete",
      entity: "expenses",
      entityId: id,
      before: { ...expense, amount: Number(expense.amount) },
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return apiError(e);
  }
}
