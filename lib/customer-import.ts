// Customer list import — the database half. Reads come from
// lib/customer-import-parse.ts; this file matches clients to existing
// customers, links sheet orders to Steadfast consignments and writes.
//
// Rules (CLAUDE.md): old orders never become `orders` rows (GV numbers are
// made by the CRM only) — they live in legacy_orders. An order-sheet import
// REPLACES the previous sheet import's legacy_orders (the sheet is the source
// of truth and is re-uploaded whole); customers are only ever added or
// refreshed, never deleted, so follow-up notes survive a re-import.

import { Prisma, type LegacyOrderStatus } from "@prisma/client";
import { prisma } from "./db";
import { logAuditTx } from "./audit";
import type { SheetData } from "./xlsx-read";
import { phoneKey, type ParsedPhone } from "./customer-phone";
import {
  linkOrders,
  parseCourierExport,
  parseOrderSheet,
  type ConsignmentLite,
  type CourierRow,
  type LinkResult,
  type SheetOrder,
  type TabReport,
} from "./customer-import-parse";

function keyOf(p: ParsedPhone): string {
  return p.e164 ?? `local:${p.local}`;
}

// What goes into customers.phone_foreign for a new imported client.
function storedPhone(p: ParsedPhone): string {
  return p.e164 ?? p.local ?? "";
}

async function loadConsignments(
  db: Prisma.TransactionClient | typeof prisma
): Promise<ConsignmentLite[]> {
  const rows = await db.courierConsignment.findMany({
    select: { consignmentId: true, recipientPhoneBd: true, createdOn: true, deliveryStatus: true },
  });
  return rows.map((r) => ({
    id: r.consignmentId,
    phone: r.recipientPhoneBd,
    created: r.createdOn ? r.createdOn.getTime() : null,
    status: r.deliveryStatus,
  }));
}

// ---------------------------------------------------------------- summary

export interface SheetImportSummary {
  kind: "ORDER_SHEET";
  fileName: string;
  tabs: TabReport[];
  orders: number;
  clients: number;
  probashiClients: number;
  localClients: number;
  needsCheckClients: number; // foreign number typed without country code
  newClients: number;
  existingClients: number;
  byStatus: Record<string, number>;
  byCountry: Record<string, number>;
  linkedById: number;
  linkedByPhone: number;
  sheetIdsNotInCourier: number; // Delivery ID typed but not in the courier data
  totalAmount: number; // confirmed + delivered orders
  dateFrom: string | null;
  dateTo: string | null;
  replacedOrders: number; // legacy orders of the previous sheet import
}

export interface CourierImportSummary {
  kind: "COURIER";
  fileName: string;
  consignments: number;
  newConsignments: number;
  skippedRows: number;
  byStatus: Record<string, number>;
  dateFrom: string | null;
  dateTo: string | null;
  linkedOrdersBefore: number;
  linkedOrdersAfter: number;
}

function bump(m: Record<string, number>, k: string, n = 1) {
  m[k] = (m[k] ?? 0) + n;
}

// ---------------------------------------------------------------- sheet import

interface ClientPlan {
  key: string;
  phone: ParsedPhone;
  local: boolean;
  name: string;
  country: string;
  existingId: number | null;
  existingSource: "STAFF" | "IMPORT" | null;
  orders: SheetOrder[];
}

function planClients(
  orders: SheetOrder[],
  existing: Map<string, { id: number; source: "STAFF" | "IMPORT" }>
): ClientPlan[] {
  const plans = new Map<string, ClientPlan>();
  for (const o of orders) {
    const key = keyOf(o.client);
    let p = plans.get(key);
    if (!p) {
      const ex = existing.get(key);
      p = {
        key,
        phone: o.client,
        local: o.local,
        name: "",
        country: o.local ? "Bangladesh" : o.client.country ?? "Other",
        existingId: ex?.id ?? null,
        existingSource: ex?.source ?? null,
        orders: [],
      };
      plans.set(key, p);
    }
    p.orders.push(o);
    // A client seen once with a foreign number is never "local".
    if (!o.local) p.local = false;
  }
  for (const p of plans.values()) {
    if (!p.local && p.country === "Bangladesh") p.country = p.phone.country ?? "Other";
    // The sheet's "Customer Name": the newest non-empty one.
    const named = p.orders
      .filter((o) => o.nameOnSheet && !/^\+?\d[\d\s-]*$/.test(o.nameOnSheet))
      .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    p.name = named[0]?.nameOnSheet?.slice(0, 120) ?? "";
  }
  return [...plans.values()];
}

async function existingCustomers(): Promise<Map<string, { id: number; source: "STAFF" | "IMPORT" }>> {
  const rows = await prisma.customer.findMany({
    select: { id: true, phoneForeign: true, source: true },
  });
  const map = new Map<string, { id: number; source: "STAFF" | "IMPORT" }>();
  for (const r of rows) {
    const k = phoneKey(r.phoneForeign);
    if (k && !map.has(k)) map.set(k, { id: r.id, source: r.source });
  }
  return map;
}

export async function importOrderSheet(
  sheets: SheetData[],
  opts: { fileName: string; userId: number; dryRun: boolean }
): Promise<SheetImportSummary> {
  const parsed = parseOrderSheet(sheets);
  if (!parsed.orders.length) {
    throw new ImportError(
      "No order rows found. The file needs the order sheet's columns (Customer's Contact and Receiver's Contact)."
    );
  }
  const existing = await existingCustomers();
  const plans = planClients(parsed.orders, existing);
  const consignments = await loadConsignments(prisma);
  const consignmentIds = new Set(consignments.map((c) => c.id));

  // Flatten in plan order so customer ids line up after the insert.
  const flat = plans.flatMap((p) => p.orders.map((o) => ({ plan: p, o })));
  const links = linkOrders(
    flat.map(({ o }) => ({
      orderDate: o.date,
      recipientPhoneBd: o.recipient?.kind === "BD" ? o.recipient.e164 : null,
      sheetConsignment: o.consignment,
      sheetDerivedStatus: o.status,
    })),
    consignments
  );

  const summary: SheetImportSummary = {
    kind: "ORDER_SHEET",
    fileName: opts.fileName,
    tabs: parsed.tabs,
    orders: flat.length,
    clients: plans.length,
    probashiClients: plans.filter((p) => !p.local).length,
    localClients: plans.filter((p) => p.local).length,
    needsCheckClients: plans.filter((p) => !p.phone.e164).length,
    newClients: plans.filter((p) => !p.existingId).length,
    existingClients: plans.filter((p) => p.existingId).length,
    byStatus: {},
    byCountry: {},
    linkedById: links.filter((l) => l.how === "id").length,
    linkedByPhone: links.filter((l) => l.how === "phone").length,
    sheetIdsNotInCourier: flat.filter(({ o }) => o.consignment && !consignmentIds.has(o.consignment)).length,
    totalAmount: 0,
    dateFrom: null,
    dateTo: null,
    replacedOrders: await prisma.legacyOrder.count(),
  };
  for (const p of plans) bump(summary.byCountry, p.country);
  flat.forEach(({ o }, i) => {
    const st = links[i].status;
    bump(summary.byStatus, st);
    if (st !== "LEAD" && st !== "CANCELLED" && st !== "RETURNED") summary.totalAmount += o.amount;
    if (o.date) {
      if (!summary.dateFrom || o.date < summary.dateFrom) summary.dateFrom = o.date;
      if (!summary.dateTo || o.date > summary.dateTo) summary.dateTo = o.date;
    }
  });
  summary.totalAmount = Math.round(summary.totalAmount);

  if (opts.dryRun) return summary;

  await prisma.$transaction(
    async (tx) => {
      const imp = await tx.customerImport.create({
        data: {
          kind: "ORDER_SHEET",
          fileName: opts.fileName.slice(0, 200),
          summary: summary as unknown as Prisma.InputJsonValue,
          createdBy: opts.userId,
        },
      });

      // New clients.
      const toCreate = plans.filter((p) => !p.existingId);
      for (let i = 0; i < toCreate.length; i += 1000) {
        await tx.customer.createMany({
          data: toCreate.slice(i, i + 1000).map((p) => ({
            name: p.name,
            phoneForeign: storedPhone(p.phone),
            country: p.country,
            source: "IMPORT" as const,
            isLocal: p.local,
            phoneNeedsCheck: !p.phone.e164,
            createdBy: opts.userId,
          })),
          skipDuplicates: true,
        });
      }
      const created = await tx.customer.findMany({
        where: { phoneForeign: { in: toCreate.map((p) => storedPhone(p.phone)) } },
        select: { id: true, phoneForeign: true },
      });
      const idByPhone = new Map(created.map((c) => [c.phoneForeign, c.id]));
      for (const p of toCreate) p.existingId = idByPhone.get(storedPhone(p.phone)) ?? null;

      // Clients a previous import made: refresh what the sheet says about
      // them (staff-made customers keep their own name and country).
      for (const p of plans) {
        if (p.existingSource !== "IMPORT" || !p.existingId) continue;
        await tx.customer.update({
          where: { id: p.existingId },
          data: {
            ...(p.name ? { name: p.name } : {}),
            country: p.country,
            isLocal: p.local,
            updatedBy: opts.userId,
          },
        });
      }

      await tx.legacyOrder.deleteMany({});
      const rows: Prisma.LegacyOrderCreateManyInput[] = [];
      flat.forEach(({ plan, o }, i) => {
        if (!plan.existingId) return;
        rows.push({
          importId: imp.id,
          customerId: plan.existingId,
          sourceTab: o.tab.slice(0, 100),
          sourceRow: o.row,
          orderDate: o.date ? new Date(`${o.date}T00:00:00Z`) : null,
          nameOnSheet: o.nameOnSheet?.slice(0, 200) ?? null,
          recipientPhoneBd: o.recipient?.kind === "BD" ? o.recipient.e164 : null,
          otherPhones: o.otherPhones.slice(0, 5),
          productName: o.product?.slice(0, 300) ?? null,
          quantity: o.quantity,
          amount: new Prisma.Decimal(o.amount.toFixed(2)),
          advanceAmount: new Prisma.Decimal(o.advance.toFixed(2)),
          codAmount: new Prisma.Decimal(o.cod.toFixed(2)),
          executiveName: o.executive?.slice(0, 100) ?? null,
          occasion: o.occasion?.slice(0, 100) ?? null,
          sheetStatus: o.sheetStatusText?.slice(0, 200) ?? null,
          sheetConsignment: o.consignment,
          consignmentId: links[i].consignmentId,
          status: links[i].status,
          sheetDerivedStatus: o.status,
        });
      });
      for (let i = 0; i < rows.length; i += 1000) {
        await tx.legacyOrder.createMany({ data: rows.slice(i, i + 1000) });
      }

      await logAuditTx(tx, {
        userId: opts.userId,
        action: "customers.import_sheet",
        entity: "customer_imports",
        entityId: imp.id,
        after: {
          fileName: summary.fileName,
          orders: summary.orders,
          clients: summary.clients,
          newClients: summary.newClients,
          replacedOrders: summary.replacedOrders,
        },
      });
    },
    { timeout: 180000, maxWait: 20000 }
  );
  return summary;
}

// ---------------------------------------------------------------- courier

export async function importCourierExport(
  sheets: SheetData[],
  opts: { fileName: string; userId: number; dryRun: boolean }
): Promise<CourierImportSummary> {
  const parsed = parseCourierExport(sheets);
  if (!parsed || !parsed.rows.length) {
    throw new ImportError(
      "This doesn't look like a Steadfast consignment export (needs Order ID, Recipient Phone and Delivery Status columns)."
    );
  }
  const known = new Set(
    (await prisma.courierConsignment.findMany({ select: { consignmentId: true } })).map(
      (c) => c.consignmentId
    )
  );
  const summary: CourierImportSummary = {
    kind: "COURIER",
    fileName: opts.fileName,
    consignments: parsed.rows.length,
    newConsignments: parsed.rows.filter((r) => !known.has(r.consignmentId)).length,
    skippedRows: parsed.skipped,
    byStatus: {},
    dateFrom: null,
    dateTo: null,
    linkedOrdersBefore: await prisma.legacyOrder.count({ where: { consignmentId: { not: null } } }),
    linkedOrdersAfter: 0,
  };
  for (const r of parsed.rows) {
    bump(summary.byStatus, r.deliveryStatus);
    const d = r.createdOn ? r.createdOn.toISOString().slice(0, 10) : null;
    if (d) {
      if (!summary.dateFrom || d < summary.dateFrom) summary.dateFrom = d;
      if (!summary.dateTo || d > summary.dateTo) summary.dateTo = d;
    }
  }

  // What linking would give, so the dry run can show it too.
  const merged = new Map((await loadConsignments(prisma)).map((c) => [c.id, c]));
  for (const r of parsed.rows) merged.set(r.consignmentId, toLite(r));
  const legacy = await prisma.legacyOrder.findMany({
    select: {
      id: true,
      orderDate: true,
      recipientPhoneBd: true,
      sheetConsignment: true,
      sheetDerivedStatus: true,
      consignmentId: true,
      status: true,
    },
    orderBy: { id: "asc" },
  });
  const links = linkOrders(
    legacy.map((l) => ({
      orderDate: l.orderDate ? l.orderDate.toISOString().slice(0, 10) : null,
      recipientPhoneBd: l.recipientPhoneBd,
      sheetConsignment: l.sheetConsignment,
      sheetDerivedStatus: l.sheetDerivedStatus,
    })),
    [...merged.values()]
  );
  summary.linkedOrdersAfter = links.filter((l) => l.consignmentId).length;
  if (opts.dryRun) return summary;

  await prisma.$transaction(
    async (tx) => {
      const imp = await tx.customerImport.create({
        data: {
          kind: "COURIER",
          fileName: opts.fileName.slice(0, 200),
          summary: summary as unknown as Prisma.InputJsonValue,
          createdBy: opts.userId,
        },
      });
      for (let i = 0; i < parsed.rows.length; i += 500) {
        const chunk = parsed.rows.slice(i, i + 500);
        await tx.$executeRaw`
          INSERT INTO "courier_consignments"
            ("consignment_id", "import_id", "created_on", "invoice", "recipient_name",
             "recipient_phone_bd", "delivery_status", "delivered_at", "cod_amount", "updated_at")
          SELECT u.id, ${imp.id},
                 (u.created_on::timestamptz AT TIME ZONE 'UTC'), u.invoice, u.recipient_name,
                 u.phone, u.status, (u.delivered_at::timestamptz AT TIME ZONE 'UTC'), u.cod, NOW()
            FROM unnest(
              ${chunk.map((r) => r.consignmentId)}::text[],
              ${chunk.map((r) => r.createdOn?.toISOString() ?? null)}::text[],
              ${chunk.map((r) => r.invoice?.slice(0, 200) ?? null)}::text[],
              ${chunk.map((r) => r.recipientName?.slice(0, 200) ?? null)}::text[],
              ${chunk.map((r) => r.recipientPhoneBd)}::text[],
              ${chunk.map((r) => r.deliveryStatus.slice(0, 100))}::text[],
              ${chunk.map((r) => r.deliveredAt?.toISOString() ?? null)}::text[],
              ${chunk.map((r) => r.codAmount.toFixed(2))}::numeric[]
            ) AS u(id, created_on, invoice, recipient_name, phone, status, delivered_at, cod)
          ON CONFLICT ("consignment_id") DO UPDATE SET
            "import_id" = EXCLUDED."import_id",
            "created_on" = EXCLUDED."created_on",
            "invoice" = EXCLUDED."invoice",
            "recipient_name" = EXCLUDED."recipient_name",
            "recipient_phone_bd" = EXCLUDED."recipient_phone_bd",
            "delivery_status" = EXCLUDED."delivery_status",
            "delivered_at" = EXCLUDED."delivered_at",
            "cod_amount" = EXCLUDED."cod_amount",
            "updated_at" = NOW()`;
      }
      await applyLinks(tx, legacy, links);
      await logAuditTx(tx, {
        userId: opts.userId,
        action: "customers.import_courier",
        entity: "customer_imports",
        entityId: imp.id,
        after: {
          fileName: summary.fileName,
          consignments: summary.consignments,
          newConsignments: summary.newConsignments,
          linkedOrdersAfter: summary.linkedOrdersAfter,
        },
      });
    },
    { timeout: 180000, maxWait: 20000 }
  );
  return summary;
}

function toLite(r: CourierRow): ConsignmentLite {
  return {
    id: r.consignmentId,
    phone: r.recipientPhoneBd,
    created: r.createdOn ? r.createdOn.getTime() : null,
    status: r.deliveryStatus,
  };
}

// Write only the orders whose link or status changed.
async function applyLinks(
  tx: Prisma.TransactionClient,
  legacy: { id: number; consignmentId: string | null; status: LegacyOrderStatus }[],
  links: LinkResult[]
) {
  const changed = legacy
    .map((l, i) => ({ l, r: links[i] }))
    .filter(({ l, r }) => l.consignmentId !== r.consignmentId || l.status !== r.status);
  for (let i = 0; i < changed.length; i += 500) {
    const chunk = changed.slice(i, i + 500);
    await tx.$executeRaw`
      UPDATE "legacy_orders" AS lo
         SET "consignment_id" = u.cid, "status" = u.st::"LegacyOrderStatus"
        FROM unnest(
          ${chunk.map((c) => c.l.id)}::int[],
          ${chunk.map((c) => c.r.consignmentId)}::text[],
          ${chunk.map((c) => c.r.status)}::text[]
        ) AS u(id, cid, st)
       WHERE lo."id" = u.id`;
  }
}

export class ImportError extends Error {}
