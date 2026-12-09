import { prisma } from "./db";
import { dhakaDateBound, dhakaDayStart, dhakaMonthStart } from "./orders";
import { dhakaYmd } from "./pnl";
import { PAYMENT_METHOD_LABELS, type PaymentMethodValue } from "./order-constants";

// 9 Dec 2026 — one screen: how much came in and how much went out in a date
// range (cash basis). IN = customer payments received (rejected ones and
// trashed orders excluded — same as the Collection report); OUT = refunds paid
// back + every expense in the range (manual, fixed costs, purchases, courier…).

const DAY_MS = 24 * 60 * 60 * 1000;
const round2 = (n: number) => Math.round(n * 100) / 100;

export interface CashFlowLine {
  key: string;
  label: string;
  amount: number;
  count: number;
}

export interface CashFlowDay {
  date: string; // YYYY-MM-DD (Dhaka)
  income: number;
  out: number;
  net: number;
}

export interface CashFlowReport {
  from: string;
  to: string;
  income: number;
  refunds: number;
  expenses: number;
  fixedExpenses: number;
  variableExpenses: number;
  totalOut: number;
  net: number;
  incomeByMethod: CashFlowLine[];
  incomeByWallet: CashFlowLine[];
  expenseByCategory: (CashFlowLine & { costType: "FIXED" | "VARIABLE" })[];
  days: CashFlowDay[];
}

function bump<T extends CashFlowLine>(map: Map<string, T>, key: string, make: () => T, amount: number) {
  const row = map.get(key) ?? make();
  row.amount = round2(row.amount + amount);
  row.count += 1;
  map.set(key, row);
}

export async function buildCashFlow(opts: { from?: Date; to?: Date }): Promise<CashFlowReport> {
  const from = opts.from ?? dhakaMonthStart();
  const to = opts.to ?? new Date(dhakaDayStart().getTime() + DAY_MS - 1);

  const [payments, expenses] = await Promise.all([
    prisma.payment.findMany({
      where: { paymentDate: { gte: from, lte: to }, isRejected: false, order: { deletedAt: null } },
      select: {
        amount: true,
        type: true,
        method: true,
        paymentDate: true,
        wallet: { select: { id: true, name: true } },
      },
    }),
    prisma.expense.findMany({
      // expenseDate is @db.Date — bound on the Dhaka calendar day.
      where: { expenseDate: { gte: dhakaDateBound(from), lte: dhakaDateBound(to) } },
      select: {
        amount: true,
        expenseDate: true,
        category: { select: { id: true, name: true, costType: true } },
      },
    }),
  ]);

  let income = 0;
  let refunds = 0;
  const byMethod = new Map<string, CashFlowLine>();
  const byWallet = new Map<string, CashFlowLine>();
  const days = new Map<string, CashFlowDay>();
  const day = (d: string) => {
    const row = days.get(d) ?? { date: d, income: 0, out: 0, net: 0 };
    days.set(d, row);
    return row;
  };

  for (const p of payments) {
    const amt = Number(p.amount);
    const d = day(dhakaYmd(p.paymentDate));
    if (p.type === "REFUND") {
      refunds = round2(refunds + amt);
      d.out = round2(d.out + amt);
      continue;
    }
    income = round2(income + amt);
    d.income = round2(d.income + amt);
    bump(byMethod, p.method, () => ({
      key: p.method,
      label: PAYMENT_METHOD_LABELS[p.method as PaymentMethodValue] ?? p.method,
      amount: 0,
      count: 0,
    }), amt);
    const wKey = p.wallet ? String(p.wallet.id) : "none";
    bump(byWallet, wKey, () => ({ key: wKey, label: p.wallet?.name ?? "No wallet", amount: 0, count: 0 }), amt);
  }

  let expenseTotal = 0;
  let fixed = 0;
  const byCategory = new Map<string, CashFlowLine & { costType: "FIXED" | "VARIABLE" }>();
  for (const e of expenses) {
    const amt = Number(e.amount);
    expenseTotal = round2(expenseTotal + amt);
    if (e.category.costType === "FIXED") fixed = round2(fixed + amt);
    // expenseDate is a UTC-midnight DATE — its ISO day IS the Dhaka day.
    const d = day(e.expenseDate.toISOString().slice(0, 10));
    d.out = round2(d.out + amt);
    const key = String(e.category.id);
    bump(byCategory, key, () => ({ key, label: e.category.name, costType: e.category.costType, amount: 0, count: 0 }), amt);
  }

  const totalOut = round2(refunds + expenseTotal);
  const sortDesc = <T extends CashFlowLine>(rows: T[]) => rows.sort((a, b) => b.amount - a.amount);
  return {
    from: dhakaYmd(from),
    to: dhakaYmd(to),
    income,
    refunds,
    expenses: expenseTotal,
    fixedExpenses: fixed,
    variableExpenses: round2(expenseTotal - fixed),
    totalOut,
    net: round2(income - totalOut),
    incomeByMethod: sortDesc([...byMethod.values()]),
    incomeByWallet: sortDesc([...byWallet.values()]),
    expenseByCategory: sortDesc([...byCategory.values()]),
    days: [...days.values()]
      .map((d) => ({ ...d, net: round2(d.income - d.out) }))
      .sort((a, b) => b.date.localeCompare(a.date)),
  };
}
