import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermission, apiError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { fixedCostSchema } from "@/lib/fixed-costs";

// 9 Dec 2026 — create a monthly fixed cost (template). Posting a month is
// /api/fixed-costs/post-month.

export async function POST(req: Request) {
  try {
    const session = await requirePermission("expenses.create");
    const data = fixedCostSchema.parse(await req.json());
    const category = await prisma.expenseCategory.findUnique({ where: { id: data.categoryId }, select: { id: true } });
    if (!category) return NextResponse.json({ error: "Category not found" }, { status: 400 });
    const cost = await prisma.fixedCost.create({
      data: {
        name: data.name,
        categoryId: data.categoryId,
        amount: data.amount,
        walletId: data.walletId ?? null,
        dayOfMonth: data.dayOfMonth,
        notes: data.notes,
        isActive: data.isActive ?? true,
        createdBy: session.user.id,
        updatedBy: session.user.id,
      },
    });
    await logAudit({
      userId: session.user.id,
      action: "fixed_cost.create",
      entity: "fixed_costs",
      entityId: cost.id,
      after: { ...data },
    });
    return NextResponse.json({ id: cost.id }, { status: 201 });
  } catch (e) {
    return apiError(e);
  }
}
