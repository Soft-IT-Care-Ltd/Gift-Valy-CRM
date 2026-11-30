// Package Purchase Planner — the arithmetic. Client-safe (no Prisma/server
// imports): the page recomputes live as quantities and choice splits are typed.
// The per-package parts come from lib/bom.ts on the server.

export type Leaf = [productId: number, qty: number];

export interface PlannerOption {
  productId: number;
  name: string;
  isDefault: boolean;
  /** Leaf requirement of ONE piece (the product + its packing materials). */
  leaves: Leaf[];
}

export interface PlannerGroup {
  groupId: number;
  label: string;
  /** Pieces of this group per ONE package. */
  qty: number;
  options: PlannerOption[];
}

export interface PlannerPackage {
  id: number;
  code: string;
  name: string;
  /** Leaves outside the choice groups, per ONE package. */
  fixed: Leaf[];
  groups: PlannerGroup[];
  /** Confirmed (not yet packed) orders that contain this package directly. */
  openOrders: number;
  openQty: number;
}

export interface HoldingOrder {
  id: number;
  orderNo: string;
  qty: number;
}

export interface PlannerProduct {
  id: number;
  sku: string;
  name: string;
  unit: string;
  isComponent: boolean;
  isStockTracked: boolean;
  stockQty: number;
  avgCost: number;
  vendorId: number | null;
  /** Orders currently holding (reserving) this product, from the stock ledger. */
  orders: HoldingOrder[];
  orderedQty: number;
}

/** What was typed per option; an absent key means "not typed". */
export type Split = Record<number, string>;

export interface PlanLine {
  packageId: number;
  qty: string;
  /** groupId → typed counts. */
  splits: Record<number, Split>;
}

export const wholeNumber = (v: string | number | undefined) =>
  Math.max(Math.floor(Number(v) || 0), 0);

/** A sub-package used twice lists its group twice — one input row, summed. */
export function mergedGroups(pkg: PlannerPackage): PlannerGroup[] {
  const out = new Map<number, PlannerGroup>();
  for (const g of pkg.groups) {
    const prev = out.get(g.groupId);
    if (prev) out.set(g.groupId, { ...prev, qty: prev.qty + g.qty });
    else out.set(g.groupId, g);
  }
  return [...out.values()];
}

/** Pieces per option for `total` pieces of a group. Until the default option is
 *  typed into, it takes whatever the others leave. `unassigned` ≠ 0 means the
 *  typed counts don't add up (positive = still to pick, negative = too many). */
export function resolveSplit(
  group: PlannerGroup,
  typed: Split | undefined,
  total: number
): { counts: Map<number, number>; unassigned: number } {
  const def = group.options.find((o) => o.isDefault) ?? group.options[0];
  const counts = new Map<number, number>();
  let others = 0;
  for (const o of group.options) {
    if (o === def) continue;
    const n = wholeNumber(typed?.[o.productId]);
    counts.set(o.productId, n);
    others += n;
  }
  if (def) {
    const t = typed?.[def.productId];
    counts.set(
      def.productId,
      t === undefined ? Math.max(total - others, 0) : wholeNumber(t)
    );
  }
  let assigned = 0;
  for (const n of counts.values()) assigned += n;
  return { counts, unassigned: total - assigned };
}

/** productId → pieces needed by the planned packages. */
export function planDemand(
  packages: ReadonlyMap<number, PlannerPackage>,
  lines: readonly PlanLine[]
): Map<number, number> {
  const need = new Map<number, number>();
  const add = (leaves: Leaf[], times: number) => {
    if (times <= 0) return;
    for (const [id, qty] of leaves) need.set(id, (need.get(id) ?? 0) + qty * times);
  };
  for (const line of lines) {
    const pkg = packages.get(line.packageId);
    if (!pkg) continue;
    const pkgQty = wholeNumber(line.qty);
    add(pkg.fixed, pkgQty);
    for (const group of mergedGroups(pkg)) {
      const { counts } = resolveSplit(group, line.splits[group.groupId], group.qty * pkgQty);
      for (const option of group.options) add(option.leaves, counts.get(option.productId) ?? 0);
    }
  }
  return need;
}

/** Pieces to buy. With `coverOrders`, stock first serves the orders already
 *  holding it. A per-order product (not stock-tracked) has no shelf stock. */
export function shortageOf(
  product: Pick<PlannerProduct, "isStockTracked" | "stockQty" | "orderedQty">,
  planNeed: number,
  coverOrders: boolean
): number {
  if (!product.isStockTracked) return planNeed;
  const wanted = planNeed + (coverOrders ? product.orderedQty : 0);
  return Math.max(wanted - Math.max(product.stockQty, 0), 0);
}
