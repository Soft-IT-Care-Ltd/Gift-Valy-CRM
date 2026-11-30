import { prisma } from "./db";
import { BomError, explodeProduct, packageRequirementParts } from "./bom";
import { loadBomCatalog } from "./bom-db";
import type {
  HoldingOrder,
  PlannerPackage,
  PlannerProduct,
} from "./purchase-planner-calc";

export interface PurchasePlannerData {
  packages: PlannerPackage[];
  products: PlannerProduct[];
  vendors: { id: number; name: string; phone: string | null }[];
}

// Everything the Package Purchase Planner computes over. Cost-bearing
// (avgCost) — only for pages gated on purchases.create.
export async function buildPurchasePlannerData(): Promise<PurchasePlannerData> {
  const [catalog, packageRows, productRows, vendors, held, openItems] =
    await Promise.all([
      loadBomCatalog(prisma),
      prisma.package.findMany({
        where: { isActive: true },
        orderBy: { name: "asc" },
        select: { id: true, code: true, name: true },
      }),
      prisma.product.findMany({
        select: { id: true, sku: true, unit: true, vendorId: true },
      }),
      prisma.vendor.findMany({
        orderBy: { name: "asc" },
        select: { id: true, name: true, phone: true },
      }),
      // The ledger is the truth for who holds stock: −Σ(RESERVE + RELEASE).
      prisma.stockMovement.groupBy({
        by: ["productId", "refId"],
        where: { refTable: "orders", type: { in: ["RESERVE", "RELEASE_RESERVE"] } },
        _sum: { qty: true },
      }),
      prisma.orderItem.findMany({
        where: {
          itemType: "PACKAGE",
          order: { status: "CONFIRMED", deletedAt: null },
        },
        select: { orderId: true, packageId: true, qty: true },
      }),
    ]);

  const holds = held
    .map((r) => ({ productId: r.productId, orderId: r.refId!, qty: -(r._sum.qty ?? 0) }))
    .filter((r) => r.qty > 0);
  const orderRows = await prisma.order.findMany({
    where: { id: { in: [...new Set(holds.map((h) => h.orderId))] } },
    select: { id: true, orderNo: true },
  });
  const orderNo = new Map(orderRows.map((o) => [o.id, o.orderNo]));
  const ordersByProduct = new Map<number, HoldingOrder[]>();
  for (const h of holds) {
    const no = orderNo.get(h.orderId);
    if (!no) continue; // trashed order
    const list = ordersByProduct.get(h.productId) ?? [];
    list.push({ id: h.orderId, orderNo: no, qty: h.qty });
    ordersByProduct.set(h.productId, list);
  }

  const packages: PlannerPackage[] = [];
  for (const row of packageRows) {
    try {
      const { fixed, groups } = packageRequirementParts(catalog, row.id);
      const mine = openItems.filter((i) => i.packageId === row.id);
      packages.push({
        ...row,
        fixed: [...fixed],
        groups: groups.map((g) => ({
          groupId: g.groupId,
          label: [...g.path, g.label].join(" › "),
          qty: g.qty,
          options: g.options.map((o) => ({
            productId: o.productId,
            name: catalog.products.get(o.productId)?.name ?? `#${o.productId}`,
            isDefault: o.isDefault,
            leaves: [...explodeProduct(catalog, o.productId)],
          })),
        })),
        openOrders: new Set(mine.map((i) => i.orderId)).size,
        openQty: mine.reduce((s, i) => s + i.qty, 0),
      });
    } catch (e) {
      if (!(e instanceof BomError)) throw e; // broken BOM — not plannable
    }
  }

  const products: PlannerProduct[] = productRows.flatMap((m) => {
    const p = catalog.products.get(m.id);
    if (!p) return [];
    const orders = (ordersByProduct.get(m.id) ?? []).sort((a, b) =>
      a.orderNo.localeCompare(b.orderNo)
    );
    return [
      {
        id: m.id,
        sku: m.sku,
        name: p.name,
        unit: m.unit,
        isComponent: p.productType === "COMPONENT",
        isStockTracked: p.isStockTracked,
        stockQty: p.stockQty,
        avgCost: p.avgCost,
        vendorId: m.vendorId,
        orders,
        orderedQty: orders.reduce((s, o) => s + o.qty, 0),
      },
    ];
  });

  return { packages, products, vendors };
}
