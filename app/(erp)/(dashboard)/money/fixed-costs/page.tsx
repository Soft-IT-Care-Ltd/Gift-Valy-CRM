import { prisma } from "@/lib/db";
import { requirePagePermission } from "@/lib/page-auth";
import { isMonth, loadFixedCosts } from "@/lib/fixed-costs";
import { dhakaYmd } from "@/lib/pnl";
import type { CategoryOption } from "@/lib/expense-constants";
import type { WalletOption } from "@/lib/wallet";
import { FixedCostsClient } from "@/components/money/fixed-costs-client";

export const dynamic = "force-dynamic";

// 9 Dec 2026 — monthly fixed costs: keep the list once (rent, salaries,
// internet…), then "Add month" posts them all as that month's expenses.
export default async function FixedCostsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  await requirePagePermission("expenses.create");
  const sp = await searchParams;
  const thisMonth = dhakaYmd(new Date()).slice(0, 7);
  const month = sp.month && isMonth(sp.month) ? sp.month : thisMonth;

  const [costs, categories, wallets] = await Promise.all([
    loadFixedCosts(month),
    prisma.expenseCategory.findMany({ orderBy: [{ costType: "asc" }, { name: "asc" }] }),
    prisma.wallet.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
  ]);
  const categoryOptions: CategoryOption[] = categories.map((c) => ({ id: c.id, name: c.name, costType: c.costType }));
  const walletOptions: WalletOption[] = wallets.map((w) => ({ id: w.id, name: w.name, type: w.type }));

  return (
    <FixedCostsClient
      key={month}
      month={month}
      thisMonth={thisMonth}
      costs={costs}
      categories={categoryOptions}
      wallets={walletOptions}
    />
  );
}
