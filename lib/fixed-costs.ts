import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "./db";
import { AuthzError } from "./authz";
import { dbDate } from "./order-constants";

// 9 Dec 2026 — monthly fixed costs (rent, salaries, internet…). Each active
// cost is posted as ONE expense per month (ref_table "fixed_costs") from the
// "Add month" screen, so the month's fixed costs go in with one click instead
// of one entry each.

export const FIXED_COST_REF = "fixed_costs";
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isMonth(v: string): boolean {
  return MONTH_RE.test(v);
}

/** "2026-12" → first/last calendar day as @db.Date values. */
export function monthBounds(month: string): { first: Date; last: Date; days: number } {
  const [y, m] = month.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    first: dbDate(`${month}-01`),
    last: dbDate(`${month}-${String(days).padStart(2, "0")}`),
    days,
  };
}

/** The expense date for a cost in a month — its day, clamped to the month (31 → 28 in Feb). */
export function postingDate(month: string, dayOfMonth: number): Date {
  const { days } = monthBounds(month);
  const d = Math.min(Math.max(dayOfMonth, 1), days);
  return dbDate(`${month}-${String(d).padStart(2, "0")}`);
}

export interface FixedCostRow {
  id: number;
  name: string;
  categoryId: number;
  categoryName: string;
  amount: number;
  walletId: number | null;
  walletName: string | null;
  dayOfMonth: number;
  notes: string | null;
  isActive: boolean;
  /** The expense already posted for the viewed month, if any. */
  posted: { expenseId: number; amount: number; date: string } | null;
}

export async function loadFixedCosts(month: string): Promise<FixedCostRow[]> {
  const { first, last } = monthBounds(month);
  const [costs, posted] = await Promise.all([
    prisma.fixedCost.findMany({
      orderBy: [{ isActive: "desc" }, { dayOfMonth: "asc" }, { name: "asc" }],
      include: {
        category: { select: { name: true } },
        wallet: { select: { name: true } },
      },
    }),
    prisma.expense.findMany({
      where: { refTable: FIXED_COST_REF, expenseDate: { gte: first, lte: last } },
      select: { id: true, refId: true, amount: true, expenseDate: true },
    }),
  ]);
  const byCost = new Map(posted.map((e) => [e.refId, e]));
  return costs.map((c) => {
    const p = byCost.get(c.id);
    return {
      id: c.id,
      name: c.name,
      categoryId: c.categoryId,
      categoryName: c.category.name,
      amount: Number(c.amount),
      walletId: c.walletId,
      walletName: c.wallet?.name ?? null,
      dayOfMonth: c.dayOfMonth,
      notes: c.notes,
      isActive: c.isActive,
      posted: p
        ? { expenseId: p.id, amount: Number(p.amount), date: p.expenseDate.toISOString().slice(0, 10) }
        : null,
    };
  });
}

export interface PostMonthLine {
  fixedCostId: number;
  amount: number;
  walletId: number | null;
}

/** Posts the chosen costs for a month; a cost already posted that month is skipped. */
export async function postFixedCostsForMonth(
  tx: Prisma.TransactionClient,
  month: string,
  lines: PostMonthLine[],
  userId: number
): Promise<{ created: { id: number; fixedCostId: number; amount: number }[]; skipped: number }> {
  if (!isMonth(month)) throw new AuthzError(400, "Pick a valid month");
  const { first, last } = monthBounds(month);
  const ids = [...new Set(lines.map((l) => l.fixedCostId))];
  const costs = await tx.fixedCost.findMany({ where: { id: { in: ids } } });
  const costById = new Map(costs.map((c) => [c.id, c]));
  const already = new Set(
    (
      await tx.expense.findMany({
        where: { refTable: FIXED_COST_REF, refId: { in: ids }, expenseDate: { gte: first, lte: last } },
        select: { refId: true },
      })
    ).map((e) => e.refId)
  );
  const created: { id: number; fixedCostId: number; amount: number }[] = [];
  let skipped = 0;
  const seen = new Set<number>();
  for (const line of lines) {
    const cost = costById.get(line.fixedCostId);
    if (!cost) throw new AuthzError(400, `Fixed cost #${line.fixedCostId} not found`);
    if (already.has(cost.id) || seen.has(cost.id)) {
      skipped += 1;
      continue;
    }
    seen.add(cost.id);
    if (!(line.amount > 0)) throw new AuthzError(400, `${cost.name}: amount must be greater than zero`);
    const expense = await tx.expense.create({
      data: {
        expenseDate: postingDate(month, cost.dayOfMonth),
        categoryId: cost.categoryId,
        amount: Math.round(line.amount * 100) / 100,
        walletId: line.walletId,
        notes: `${cost.name} — ${month}${cost.notes ? ` · ${cost.notes}` : ""}`,
        refTable: FIXED_COST_REF,
        refId: cost.id,
        createdBy: userId,
        updatedBy: userId,
      },
    });
    created.push({ id: expense.id, fixedCostId: cost.id, amount: Number(expense.amount) });
  }
  return { created, skipped };
}

/** Create/edit body for a fixed cost. */
export const fixedCostSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  categoryId: z.number().int().positive(),
  amount: z.number().positive("Amount must be greater than zero"),
  walletId: z.number().int().positive().nullable().optional(),
  dayOfMonth: z.number().int().min(1).max(31).default(1),
  notes: z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  isActive: z.boolean().optional(),
});
