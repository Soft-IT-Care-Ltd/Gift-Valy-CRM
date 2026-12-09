import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requirePermission, apiError } from "@/lib/authz";
import { logAudit } from "@/lib/audit";
import { postFixedCostsForMonth } from "@/lib/fixed-costs";

// 9 Dec 2026 — "Add month": post the chosen fixed costs as that month's
// expenses in one go. A cost already posted for the month is skipped.
const bodySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Pick a valid month"),
  lines: z
    .array(
      z.object({
        fixedCostId: z.number().int().positive(),
        amount: z.number().positive("Amount must be greater than zero"),
        walletId: z.number().int().positive().nullable(),
      })
    )
    .min(1, "Pick at least one cost"),
});

export async function POST(req: Request) {
  try {
    const session = await requirePermission("expenses.create");
    const { month, lines } = bodySchema.parse(await req.json());
    const result = await prisma.$transaction((tx) => postFixedCostsForMonth(tx, month, lines, session.user.id));
    for (const e of result.created) {
      await logAudit({
        userId: session.user.id,
        action: "expense.create",
        entity: "expenses",
        entityId: e.id,
        after: { source: "fixed_costs", month, fixedCostId: e.fixedCostId, amount: e.amount },
      });
    }
    return NextResponse.json({
      created: result.created.length,
      skipped: result.skipped,
      total: result.created.reduce((s, e) => s + e.amount, 0),
    });
  } catch (e) {
    return apiError(e);
  }
}
