import { requirePagePermission } from "@/lib/page-auth";
import { buildCashFlow } from "@/lib/cash-flow";
import { CashFlowClient } from "@/components/money/cash-flow-client";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// 9 Dec 2026 — Income vs expense: money in and money out for a date range on
// one screen (default this month). Gated like the expense screens.
export default async function CashFlowPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requirePagePermission("expenses.create");
  const sp = await searchParams;
  const from = sp.from && DATE_RE.test(sp.from) ? new Date(`${sp.from}T00:00:00+06:00`) : undefined;
  const to = sp.to && DATE_RE.test(sp.to) ? new Date(`${sp.to}T23:59:59.999+06:00`) : undefined;
  const report = await buildCashFlow({ from, to });
  return <CashFlowClient report={report} from={sp.from ?? ""} to={sp.to ?? ""} />;
}
