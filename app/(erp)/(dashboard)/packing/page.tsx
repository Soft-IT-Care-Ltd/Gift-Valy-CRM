import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requirePagePermission } from "@/lib/page-auth";
import {
  BomError,
  explodePackage,
  explodeProduct,
  packageContentsTree,
  productContentsTree,
  selectionsFromJson,
  type BomTreeNode,
  type Explosion,
  type StoredChoiceSelection,
} from "@/lib/bom";
import { loadBomCatalog } from "@/lib/bom-db";
import { dhakaTomorrow } from "@/lib/delivery-schedule";
import { getEffectivePermissions } from "@/lib/rbac";
import { getPrintSettings } from "@/lib/settings";
import { orderPrintStatus } from "@/lib/print-kit";
import { PRINT_LAYOUTS } from "@/lib/print-layouts";
import { orderViewScope } from "@/lib/orders";
import { courierShipAccess } from "@/lib/courier-ship";
import { getSteadfastIntegration } from "@/lib/steadfast-integration";
import { joinAddress } from "@/lib/order-constants";
import {
  PACKING_PRINT_STATUSES,
  canPrintInvoices,
  hasPackingPrintReach,
} from "@/lib/invoice-print";
import {
  PackingQueueClient,
  type BreakdownLine,
  type PackingOrder,
  type PackingTab,
  type PickLine,
  type ShippingOrder,
} from "@/components/packing/packing-queue-client";

// ROUND3 R3-3 — after "To pack", the rest of the Packing queue's statuses.
// 29 Nov 2026 — split into Packed (send to the courier), With courier
// (Handed to courier + In transit, oldest handover first) and Returns (back
// from the courier, not yet received). Each list is capped.
const COURIER_STATUSES = PACKING_PRINT_STATUSES.filter(
  (s) => s === "HANDED_TO_COURIER" || s === "IN_TRANSIT"
);
const SHIPPING_LIMIT = 200;
const PACKING_TABS: PackingTab[] = ["ready", "waiting", "packed", "courier", "returns"];

// The fields every after-packing row shows — names, picks, recipient, area,
// the courier's side of the parcel. The only money is the COD (what the
// courier collects, printed on the invoice too) — 20 Dec 2026: on every tab,
// per order and as a tab total.
const shippingSelect = {
  id: true,
  orderNo: true,
  status: true,
  recipientName: true,
  recipientPhoneBd: true,
  deliveryAddress: true,
  district: true,
  thana: true,
  deliveryDateMode: true,
  requestedDeliveryDate: true,
  codAmount: true,
  // 9 Dec 2026 — Packing sees which Sales Executive took the order.
  salesExecutive: { select: { name: true } },
  // 9 Dec 2026 — the SE may add photos/cards after packing; Packed rows show
  // the print state so a late or changed kit gets (re)printed before sending.
  printKits: {
    select: {
      status: true,
      photoCount: true,
      cardCount: true,
      spec: true,
      orphanedAt: true,
      printedAt: true,
      printCount: true,
      printedBy: true,
    },
  },
  items: {
    select: {
      qty: true,
      customName: true,
      choiceSelections: true,
      product: { select: { name: true } },
      package: { select: { name: true } },
    },
  },
  shipment: {
    select: {
      id: true,
      trackingNo: true,
      trackingUrl: true,
      consignmentId: true,
      courierStatus: true,
      riderName: true,
      riderPhone: true,
      handoverDate: true,
      returnReceivedAt: true,
      updatedAt: true,
      courier: { select: { name: true } },
    },
  },
} as const;

export const dynamic = "force-dynamic";

// Packing Queue (SPEC §2.1 Packing role / §6.2): CONFIRMED orders oldest-first,
// plus (ROUND3 R3-3) a "Packed & with courier" tab; both print invoices —
// single and bulk half-A4 — for invoice.print holders (lib/invoice-print.ts).
//
// each with its BOM-expanded pick list — the FULL recursive explosion
// (CORRECTIONS Products §2/§5): nested sub-packages, the chosen variant of
// every choice group, and each product's own packing materials. Marking PACKED
// deducts stock and freezes cost snapshots via the status API. No cost fields
// are exposed here.
export default async function PackingQueuePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePagePermission("orders.pack");
  const params = await searchParams;
  // "pack" = the old single "To pack" tab (old links land on Ready to pack).
  const initialTab = PACKING_TABS.includes(params.tab as PackingTab)
    ? (params.tab as PackingTab)
    : "ready";

  const [orders, catalog, productMeta, permissions, printSettings, packedRows, courierRows, returnRows, integration] = await Promise.all([
    prisma.order.findMany({
      where: { status: "CONFIRMED" },
      orderBy: { createdAt: "asc" },
      include: {
        salesExecutive: { select: { name: true } },
        items: {
          include: {
            product: { select: { name: true } },
            package: { select: { name: true } },
          },
        },
        // PHOTO_PRINT PP-7 — the "Photos & cards" state of every live kit.
        printKits: {
          select: {
            status: true,
            photoCount: true,
            cardCount: true,
            spec: true,
            orphanedAt: true,
            printedAt: true,
            printCount: true,
            printedBy: true,
          },
        },
      },
    }),
    loadBomCatalog(prisma),
    prisma.product
      .findMany({ select: { id: true, sku: true, unit: true } })
      .then((rows) => new Map(rows.map((r) => [r.id, r]))),
    getEffectivePermissions(session.user.id),
    getPrintSettings(),
    // Packed — waiting for the courier, oldest first (sorted below like the queue).
    prisma.order.findMany({
      where: { status: "PACKED" },
      orderBy: { createdAt: "asc" },
      take: SHIPPING_LIMIT + 1,
      select: shippingSelect,
    }),
    // With courier — oldest handover first, so a parcel sitting long is on top.
    prisma.order.findMany({
      where: { status: { in: COURIER_STATUSES } },
      orderBy: [{ shipment: { handoverDate: "asc" } }, { createdAt: "asc" }],
      take: SHIPPING_LIMIT + 1,
      select: shippingSelect,
    }),
    // Returns — back from the courier and not yet received (§6n inspection).
    prisma.order.findMany({
      where: {
        status: "RETURNED",
        OR: [{ shipment: { is: null } }, { shipment: { is: { returnReceivedAt: null } } }],
      },
      orderBy: { updatedAt: "desc" },
      take: SHIPPING_LIMIT + 1,
      select: shippingSelect,
    }),
    getSteadfastIntegration(),
  ]);

  // 20 Dec 2026 — the COD total of each after-packing tab, counted in the
  // database so a capped list (200 rows) still shows the whole tab's total.
  const codSum = (where: Prisma.OrderWhereInput) =>
    prisma.order
      .aggregate({ where, _sum: { codAmount: true } })
      .then((r) => Number(r._sum.codAmount ?? 0));
  const [packedCod, courierCod, returnsCod] = await Promise.all([
    codSum({ status: "PACKED" }),
    codSum({ status: { in: COURIER_STATUSES } }),
    codSum({
      status: "RETURNED",
      OR: [{ shipment: { is: null } }, { shipment: { is: { returnReceivedAt: null } } }],
    }),
  ]);

  // Who printed — one lookup for the whole queue.
  const printerIds = [
    ...new Set(
      [...orders, ...packedRows].flatMap((o) =>
        o.printKits.map((k) => k.printedBy).filter((v): v is number => v != null)
      )
    ),
  ];
  const printers = new Map(
    (printerIds.length
      ? await prisma.user.findMany({ where: { id: { in: printerIds } }, select: { id: true, name: true } })
      : []
    ).map((u) => [u.id, u.name])
  );

  // §3 — a fixed-date order due today/tomorrow, still in the packing queue
  // (CONFIRMED), is at risk of missing its promised date.
  const tomorrow = dhakaTomorrow();

  const queue: PackingOrder[] = orders.map((o) => {
    // Aggregate the pick list per leaf product across all lines.
    const pick = new Map<number, PickLine>();
    const perOrder = new Map<number, PickLine>(); // non-stock-tracked (cake/flowers) — procure per order
    const addLeaves = (leaves: Explosion) => {
      for (const [productId, qty] of leaves) {
        const p = catalog.products.get(productId);
        if (!p) continue;
        const meta = productMeta.get(productId);
        const bucket = p.isStockTracked ? pick : perOrder;
        const line = bucket.get(productId);
        if (line) {
          line.qty += qty;
        } else {
          bucket.set(productId, {
            productId,
            short: 0,
            sku: meta?.sku ?? "",
            name: p.name,
            unit: meta?.unit ?? "pcs",
            qty,
            onHand: p.isStockTracked ? p.stockQty : null,
          });
        }
      }
    };
    for (const it of o.items) {
      try {
        if (it.itemType === "PRODUCT" && it.productId != null) {
          addLeaves(explodeProduct(catalog, it.productId, it.qty));
        } else if (it.itemType === "PACKAGE" && it.packageId != null) {
          addLeaves(
            explodePackage(
              catalog,
              it.packageId,
              it.qty,
              selectionsFromJson(it.choiceSelections)
            )
          );
        }
      } catch (e) {
        if (!(e instanceof BomError)) throw e; // broken BOM — skip its pick lines
      }
    }

    // §2.2 — per-item structured breakdown: the SAME walk as the pick list but
    // with nesting kept, so the packer sees what goes INSIDE each package
    // (components + qty, the chosen variant of every choice group, packing
    // materials) instead of only the aggregated leaf totals.
    const flattenTree = (
      node: BomTreeNode,
      depth: number,
      out: BreakdownLine[]
    ) => {
      for (const child of node.children) {
        const meta =
          child.productId != null ? productMeta.get(child.productId) : undefined;
        out.push({
          depth,
          kind: child.kind,
          name: child.name,
          sku: meta?.sku ?? null,
          qty: child.qty,
          unit: meta?.unit ?? "pcs",
          choiceLabel: child.choiceLabel,
        });
        flattenTree(child, depth + 1, out);
      }
    };
    const breakdownFor = (it: (typeof o.items)[number]): BreakdownLine[] => {
      const out: BreakdownLine[] = [];
      try {
        if (it.itemType === "PRODUCT" && it.productId != null) {
          flattenTree(productContentsTree(catalog, it.productId, it.qty), 0, out);
        } else if (it.itemType === "PACKAGE" && it.packageId != null) {
          flattenTree(
            packageContentsTree(
              catalog,
              it.packageId,
              it.qty,
              selectionsFromJson(it.choiceSelections)
            ),
            0,
            out
          );
        }
      } catch (e) {
        if (!(e instanceof BomError)) throw e; // broken BOM — item shows plain
        return [];
      }
      return out;
    };
    return {
      id: o.id,
      orderNo: o.orderNo,
      salesExecutiveName: o.salesExecutive.name,
      createdAt: o.createdAt.toISOString(),
      recipientName: o.recipientName,
      recipientPhoneBd: o.recipientPhoneBd,
      district: o.district,
      thana: o.thana,
      occasion: o.occasion,
      deliveryDateMode: o.deliveryDateMode,
      requestedDeliveryDate: o.requestedDeliveryDate
        ? o.requestedDeliveryDate.toISOString().slice(0, 10)
        : null,
      lateRisk:
        o.deliveryDateMode === "FIXED" &&
        o.requestedDeliveryDate != null &&
        o.requestedDeliveryDate.toISOString().slice(0, 10) <= tomorrow,
      notes: o.notes,
      courierNote: o.courierNote,
      codAmount: Number(o.codAmount),
      items: o.items.map((it) => {
        const picks =
          (it.choiceSelections as StoredChoiceSelection[] | null) ?? [];
        const name =
          it.product?.name ?? it.package?.name ?? it.customName ?? "(custom)";
        return {
          name:
            picks.length > 0
              ? `${name} (${picks.map((p) => p.name).join(", ")})`
              : name,
          isPackage: it.itemType === "PACKAGE",
          qty: it.qty,
          breakdown: breakdownFor(it),
        };
      }),
      pickList: [...pick.values()].sort((a, b) => a.name.localeCompare(b.name)),
      perOrderItems: [...perOrder.values()].sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
      print: orderPrintStatus(o.printKits, (id) => printers.get(id) ?? null),
      stockReady: true, // set by the allocation below
    };
  });

  // Pack in delivery priority (CORRECTIONS Orders §1): ASAP first, then fixed
  // dates earliest-first, then flexible any-day — oldest first within a group.
  // (The full date-grouped Delivery Schedule view arrives with C7.)
  const modeRank = { ASAP: 0, FIXED: 1, ANY_DAY: 2 } as const;
  queue.sort(
    (a, b) =>
      modeRank[a.deliveryDateMode] - modeRank[b.deliveryDateMode] ||
      (a.requestedDeliveryDate ?? "").localeCompare(
        b.requestedDeliveryDate ?? ""
      ) ||
      a.createdAt.localeCompare(b.createdAt)
  );

  // 9 Dec 2026 — Ready to pack vs Waiting for stock (like Antu Boutique).
  // On-hand stock is handed out in packing priority (the order above): an
  // order is READY when every stock-tracked piece still fits what is left;
  // it then takes its share. An order that does not fit waits and takes
  // nothing, so a later smaller order that fits can still be packed.
  // Per-order items (cake, flowers — not stock-tracked) never block.
  const remaining = new Map<number, number>();
  for (const [id, p] of catalog.products) {
    if (p.isStockTracked) remaining.set(id, Math.max(p.stockQty, 0));
  }
  for (const o of queue) {
    for (const l of o.pickList) {
      const left = remaining.get(l.productId) ?? 0;
      l.short = Math.max(l.qty - left, 0);
    }
    o.stockReady = o.pickList.every((l) => l.short === 0);
    if (o.stockReady) {
      for (const l of o.pickList) {
        remaining.set(l.productId, (remaining.get(l.productId) ?? 0) - l.qty);
      }
    }
  }

  const toShipping = (
    o: (typeof packedRows)[number],
    withPrint: boolean
  ): ShippingOrder => ({
    id: o.id,
    orderNo: o.orderNo,
    salesExecutiveName: o.salesExecutive.name,
    status: o.status,
    recipientName: o.recipientName,
    recipientPhoneBd: o.recipientPhoneBd,
    area: [o.thana, o.district].filter(Boolean).join(", "),
    address: joinAddress(o.deliveryAddress, o.thana, o.district),
    deliveryDateMode: o.deliveryDateMode,
    requestedDeliveryDate: o.requestedDeliveryDate
      ? o.requestedDeliveryDate.toISOString().slice(0, 10)
      : null,
    items: o.items.map((it) => {
      const picks = (it.choiceSelections as StoredChoiceSelection[] | null) ?? [];
      const name = it.product?.name ?? it.package?.name ?? it.customName ?? "(custom)";
      return `${it.qty} × ${name}${picks.length > 0 ? ` (${picks.map((p) => p.name).join(", ")})` : ""}`;
    }),
    codAmount: Number(o.codAmount),
    print: withPrint ? orderPrintStatus(o.printKits, (id) => printers.get(id) ?? null) : null,
    shipment: o.shipment
      ? {
          id: o.shipment.id,
          courier: o.shipment.courier.name,
          trackingNo: o.shipment.trackingNo,
          trackingUrl: o.shipment.trackingUrl,
          viaSteadfast: o.shipment.consignmentId != null,
          courierStatus: o.shipment.courierStatus,
          riderName: o.shipment.riderName,
          riderPhone: o.shipment.riderPhone,
          handoverDate: o.shipment.handoverDate.toISOString().slice(0, 10),
          returnReceivedAt: o.shipment.returnReceivedAt?.toISOString() ?? null,
          updatedAt: o.shipment.updatedAt.toISOString(),
        }
      : null,
  });

  const packed = packedRows.slice(0, SHIPPING_LIMIT).map((o) => toShipping(o, true));
  // Same delivery priority as the queue: ASAP, fixed dates earliest, any day.
  packed.sort(
    (a, b) =>
      modeRank[a.deliveryDateMode] - modeRank[b.deliveryDateMode] ||
      (a.requestedDeliveryDate ?? "").localeCompare(b.requestedDeliveryDate ?? "")
  );
  const withCourier = courierRows.slice(0, SHIPPING_LIMIT).map((o) => toShipping(o, false));
  const returns = returnRows.slice(0, SHIPPING_LIMIT).map((o) => toShipping(o, false));

  // 29 Nov 2026 — the courier steps (send, sync) for courier.ship / courier.manage.
  const courierAccess = courierShipAccess(permissions);
  const steadfastEnabled = integration?.isEnabled ?? false;

  // R3-3 — invoice printing here: the Packing queue's reach (invoice.print +
  // orders.pack), or someone who already prints every order (Admin/Manager).
  const canPrintInvoiceHere =
    hasPackingPrintReach(permissions) ||
    (orderViewScope(permissions) === "all" && canPrintInvoices(permissions));

  return (
    <PackingQueueClient
      queue={queue}
      packed={packed}
      withCourier={withCourier}
      returns={returns}
      capped={{
        packed: packedRows.length > SHIPPING_LIMIT,
        courier: courierRows.length > SHIPPING_LIMIT,
        returns: returnRows.length > SHIPPING_LIMIT,
      }}
      codTotals={{ packed: packedCod, courier: courierCod, returns: returnsCod }}
      initialTab={initialTab}
      canShip={courierAccess != null}
      steadfastEnabled={steadfastEnabled}
      lastSyncAt={integration?.lastSyncAt ? integration.lastSyncAt.toISOString() : null}
      canPrint={permissions.includes("print.print")}
      canPrintInvoices={canPrintInvoiceHere}
      borderless={PRINT_LAYOUTS[printSettings.layout].borderless}
    />
  );
}
