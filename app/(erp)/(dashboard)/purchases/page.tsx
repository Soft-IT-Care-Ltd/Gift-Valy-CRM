import { prisma } from "@/lib/db";
import { requirePagePermission } from "@/lib/page-auth";
import { buildPurchaseDues } from "@/lib/purchases";
import { dhakaYmd } from "@/lib/pnl";
import type { WalletOption } from "@/lib/wallet";
import {
  PurchasesClient,
  type ProductOption,
  type PurchaseRow,
} from "@/components/purchases/purchases-client";

export const dynamic = "force-dynamic";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LIST_LIMIT = 500;

// Purchase entry (SPEC §6.3, Accounts/Admin/Manager). purchases.create is a
// cost-privileged permission by role design, so unit costs render freely here.
export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requirePagePermission("purchases.create");
  // 9 Dec 2026 — date filter (default this month) so the list's total means
  // something. purchaseDate is @db.Date: bound on UTC-midnight calendar days.
  const sp = await searchParams;
  const today = dhakaYmd(new Date());
  const from = sp.from && DATE_RE.test(sp.from) ? sp.from : `${today.slice(0, 7)}-01`;
  const to = sp.to && DATE_RE.test(sp.to) ? sp.to : today;

  const [purchases, products, wallets, dues, vendors] = await Promise.all([
    prisma.purchase.findMany({
      where: {
        purchaseDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) },
      },
      orderBy: [{ purchaseDate: "desc" }, { createdAt: "desc" }],
      take: LIST_LIMIT + 1,
      include: {
        items: { include: { product: { select: { name: true, sku: true, unit: true } } } },
      },
    }),
    prisma.product.findMany({
      where: { isActive: true, isStockTracked: true },
      orderBy: { name: "asc" },
      select: { id: true, sku: true, name: true, unit: true, avgCost: true, stockQty: true },
    }),
    prisma.wallet.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, type: true },
    }),
    buildPurchaseDues(),
    prisma.vendor.findMany({ orderBy: { name: "asc" }, select: { name: true } }),
  ]);

  // Cash paid per purchase = Σ linked "Product Purchase" expenses (SPEC §6.3).
  const paidAgg = await prisma.expense.groupBy({
    by: ["refId"],
    where: { refTable: "purchases", refId: { in: purchases.map((p) => p.id) } },
    _sum: { amount: true },
  });
  const paidById = new Map(
    paidAgg.map((r) => [r.refId!, Math.round(Number(r._sum.amount ?? 0) * 100) / 100])
  );

  const rows: PurchaseRow[] = purchases.slice(0, LIST_LIMIT).map((p) => {
    const total = Number(p.totalAmount);
    const paid = paidById.get(p.id) ?? 0;
    return {
      id: p.id,
      supplierName: p.supplierName,
      purchaseDate: p.purchaseDate.toISOString().slice(0, 10),
      dueDate: p.dueDate ? p.dueDate.toISOString().slice(0, 10) : null,
      totalAmount: total,
      paidAmount: paid,
      dueAmount: Math.round((total - paid) * 100) / 100,
      paymentStatus: p.paymentStatus,
      transportCost: Number(p.transportCost),
      notes: p.notes,
      items: p.items.map((it) => ({
        sku: it.product.sku,
        name: it.product.name,
        unit: it.product.unit,
        qty: it.qty,
        unitCost: Number(it.unitCost),
        lineTotal: Number(it.lineTotal),
      })),
    };
  });

  const options: ProductOption[] = products.map((p) => ({
    id: p.id,
    sku: p.sku,
    name: p.name,
    unit: p.unit,
    avgCost: Number(p.avgCost),
    stockQty: p.stockQty,
  }));

  const walletOptions: WalletOption[] = wallets.map((w) => ({
    id: w.id,
    name: w.name,
    type: w.type,
  }));

  return (
    <PurchasesClient
      purchases={rows}
      capped={purchases.length > LIST_LIMIT}
      from={sp.from && DATE_RE.test(sp.from) ? sp.from : ""}
      to={sp.to && DATE_RE.test(sp.to) ? sp.to : ""}
      products={options}
      wallets={walletOptions}
      dues={dues}
      vendorNames={vendors.map((v) => v.name)}
    />
  );
}
