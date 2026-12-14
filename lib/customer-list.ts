import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import {
  CUSTOMER_PAGE_SIZE,
  type CustomerListFilters,
  type CustomerListResult,
  type CustomerListRow,
} from "./customer-list-constants";
import { phoneKey } from "./customer-phone";

// Customer list (Dec 2026) — one row per customer (the person who orders),
// adding up their CRM orders AND their orders from the old Google order sheet
// (legacy_orders), so the team can find the biggest and most frequent buyers
// and call them back. Plain SQL: the sums, filters and sort run in Postgres.
//
// Orders here never include costs (CLAUDE.md rule 1) — "spent" is the order
// value the customer paid (total_amount / the sheet's price).
// Trashed CRM orders are left out by hand (raw SQL skips lib/db.ts's filter).

function dhakaToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function daysAgo(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

// A sheet row for a parcel the CRM itself shipped (same Steadfast consignment)
// is the same order typed twice during the switch-over: count the CRM one.
const LEGACY_NOT_IN_CRM = Prisma.sql`NOT EXISTS (
  SELECT 1 FROM shipments s WHERE l.consignment_id IS NOT NULL
     AND s.consignment_id::text = l.consignment_id)`;

// The per-customer totals, as a CTE body every query below reuses.
const TOTALS = Prisma.sql`
  live AS (
    SELECT o.customer_id,
           COUNT(*) FILTER (WHERE o.status <> 'DRAFT')                                   AS orders,
           COUNT(*) FILTER (WHERE o.status IN ('DELIVERED','COMPLETED'))                 AS delivered,
           COUNT(*) FILTER (WHERE o.status IN ('CANCELLED','RETURNED','REFUNDED'))       AS cancelled,
           COALESCE(SUM(o.total_amount) FILTER (
             WHERE o.status NOT IN ('DRAFT','CANCELLED','RETURNED','REFUNDED')), 0)     AS spent,
           MIN((o.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Dhaka')::date)
             FILTER (WHERE o.status <> 'DRAFT')                                          AS first_at,
           MAX((o.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Dhaka')::date)
             FILTER (WHERE o.status <> 'DRAFT')                                          AS last_at
      FROM orders o
     WHERE o.deleted_at IS NULL
     GROUP BY o.customer_id
  ),
  legacy AS (
    SELECT l.customer_id,
           COUNT(*) FILTER (WHERE l.status <> 'LEAD')                                    AS orders,
           COUNT(*) FILTER (WHERE l.status IN ('DELIVERED','PARTLY_DELIVERED'))          AS delivered,
           COUNT(*) FILTER (WHERE l.status IN ('CANCELLED','RETURNED'))                  AS cancelled,
           COALESCE(SUM(l.amount) FILTER (
             WHERE l.status IN ('CONFIRMED','DELIVERED','PARTLY_DELIVERED')), 0)         AS spent,
           MIN(l.order_date) FILTER (WHERE l.status <> 'LEAD')                           AS first_at,
           MAX(l.order_date) FILTER (WHERE l.status <> 'LEAD')                           AS last_at
      FROM legacy_orders l
     WHERE ${LEGACY_NOT_IN_CRM}
     GROUP BY l.customer_id
  ),
  recips AS (
    SELECT customer_id, COUNT(DISTINCT phone) AS recipients FROM (
      SELECT o.customer_id, o.recipient_phone_bd AS phone
        FROM orders o WHERE o.deleted_at IS NULL AND o.status <> 'DRAFT'
      UNION
      SELECT l.customer_id, l.recipient_phone_bd
        FROM legacy_orders l WHERE l.recipient_phone_bd IS NOT NULL AND l.status <> 'LEAD'
         AND ${LEGACY_NOT_IN_CRM}
    ) x GROUP BY customer_id
  ),
  t AS (
    SELECT c.id, c.name, c.phone_foreign, c.country, c.is_local, c.phone_needs_check,
           c.source::text AS source, c.last_contacted_at, c.next_follow_up_at,
           (COALESCE(live.orders,0) + COALESCE(legacy.orders,0))::int          AS orders,
           (COALESCE(live.delivered,0) + COALESCE(legacy.delivered,0))::int    AS delivered,
           (COALESCE(live.cancelled,0) + COALESCE(legacy.cancelled,0))::int    AS cancelled,
           (COALESCE(live.spent,0) + COALESCE(legacy.spent,0))::numeric(14,2)  AS spent,
           COALESCE(recips.recipients,0)::int                                  AS recipients,
           LEAST(live.first_at, legacy.first_at)                               AS first_at,
           GREATEST(live.last_at, legacy.last_at)                              AS last_at
      FROM customers c
      LEFT JOIN live   ON live.customer_id = c.id
      LEFT JOIN legacy ON legacy.customer_id = c.id
      LEFT JOIN recips ON recips.customer_id = c.id
  )`;

function whereClause(f: CustomerListFilters): Prisma.Sql {
  const conds: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (f.kind === "probashi") conds.push(Prisma.sql`NOT t.is_local`);
  if (f.kind === "local") conds.push(Prisma.sql`t.is_local`);
  if (f.country) conds.push(Prisma.sql`t.country = ${f.country}`);
  if (f.minOrders > 0) conds.push(Prisma.sql`t.orders >= ${f.minOrders}`);
  if (f.minSpent > 0) conds.push(Prisma.sql`t.spent >= ${f.minSpent}`);
  if (f.quietDays > 0) {
    const cutoff = daysAgo(dhakaToday(), f.quietDays);
    conds.push(Prisma.sql`t.last_at IS NOT NULL AND t.last_at <= ${cutoff}::date`);
  }
  if (f.due) {
    conds.push(Prisma.sql`t.next_follow_up_at IS NOT NULL AND t.next_follow_up_at <= ${dhakaToday()}::date`);
  }
  if (f.needsCheck) conds.push(Prisma.sql`t.phone_needs_check`);
  if (f.q) {
    const like = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const digits = f.q.replace(/\D/g, "");
    const key = phoneKey(f.q);
    const phoneConds: Prisma.Sql[] = [];
    if (digits.length >= 4) {
      const dlike = `%${digits}%`;
      phoneConds.push(
        Prisma.sql`regexp_replace(t.phone_foreign, '\\D', '', 'g') LIKE ${dlike}`,
        Prisma.sql`EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = t.id AND o.deleted_at IS NULL
                     AND regexp_replace(o.recipient_phone_bd, '\\D', '', 'g') LIKE ${dlike})`,
        Prisma.sql`EXISTS (SELECT 1 FROM legacy_orders l WHERE l.customer_id = t.id
                     AND (regexp_replace(l.recipient_phone_bd, '\\D', '', 'g') LIKE ${dlike}
                          OR array_to_string(l.other_phones, ' ') LIKE ${dlike}))`
      );
    }
    if (key && key.startsWith("+")) {
      phoneConds.push(Prisma.sql`t.phone_foreign = ${key}`);
    }
    // Recipient names too: the old sheet only has the recipient's name.
    phoneConds.push(
      Prisma.sql`EXISTS (SELECT 1 FROM legacy_orders l WHERE l.customer_id = t.id
                   AND l.name_on_sheet ILIKE ${like})`,
      Prisma.sql`EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = t.id AND o.deleted_at IS NULL
                   AND o.recipient_name ILIKE ${like})`
    );
    conds.push(
      Prisma.sql`(t.name ILIKE ${like} ${
        phoneConds.length ? Prisma.sql`OR ${Prisma.join(phoneConds, " OR ")}` : Prisma.empty
      })`
    );
  }
  return Prisma.join(conds, " AND ");
}

function orderBy(f: CustomerListFilters): Prisma.Sql {
  switch (f.sort) {
    case "orders":
      return Prisma.sql`t.orders DESC, t.spent DESC, t.id`;
    case "last":
      return Prisma.sql`t.last_at DESC NULLS LAST, t.id`;
    case "first":
      return Prisma.sql`t.first_at ASC NULLS LAST, t.id`;
    case "followup":
      return Prisma.sql`t.next_follow_up_at ASC NULLS LAST, t.spent DESC, t.id`;
    default:
      return Prisma.sql`t.spent DESC, t.orders DESC, t.id`;
  }
}

interface RawRow {
  id: number;
  name: string;
  phone_foreign: string;
  country: string;
  is_local: boolean;
  phone_needs_check: boolean;
  source: "STAFF" | "IMPORT";
  orders: number;
  delivered: number;
  cancelled: number;
  spent: Prisma.Decimal;
  recipients: number;
  first_at: Date | null;
  last_at: Date | null;
  last_contacted_at: Date | null;
  next_follow_up_at: Date | null;
}

const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export async function listCustomers(
  f: CustomerListFilters,
  opts: { pageSize?: number } = {}
): Promise<CustomerListResult> {
  const pageSize = opts.pageSize ?? CUSTOMER_PAGE_SIZE;
  const where = whereClause(f);
  const offset = (f.page - 1) * pageSize;

  const [rows, agg, countries] = await Promise.all([
    prisma.$queryRaw<RawRow[]>(Prisma.sql`
      WITH ${TOTALS}
      SELECT * FROM t WHERE ${where}
      ORDER BY ${orderBy(f)}
      LIMIT ${pageSize} OFFSET ${offset}`),
    prisma.$queryRaw<{ total: bigint; spent: Prisma.Decimal | null; orders: bigint | null }[]>(
      Prisma.sql`
      WITH ${TOTALS}
      SELECT COUNT(*) AS total, SUM(t.spent) AS spent, SUM(t.orders) AS orders
        FROM t WHERE ${where}`
    ),
    prisma.customer.findMany({
      distinct: ["country"],
      select: { country: true },
      orderBy: { country: "asc" },
    }),
  ]);

  return {
    rows: rows.map(
      (r): CustomerListRow => ({
        id: r.id,
        name: r.name,
        phone: r.phone_foreign,
        country: r.country,
        isLocal: r.is_local,
        phoneNeedsCheck: r.phone_needs_check,
        source: r.source,
        orders: r.orders,
        delivered: r.delivered,
        cancelled: r.cancelled,
        spent: Number(r.spent),
        recipients: r.recipients,
        firstOrderAt: ymd(r.first_at),
        lastOrderAt: ymd(r.last_at),
        lastContactedAt: r.last_contacted_at ? r.last_contacted_at.toISOString() : null,
        nextFollowUpAt: ymd(r.next_follow_up_at),
      })
    ),
    total: Number(agg[0]?.total ?? 0),
    totalSpent: Number(agg[0]?.spent ?? 0),
    totalOrders: Number(agg[0]?.orders ?? 0),
    countries: countries.map((c) => c.country),
  };
}

// Every matching row (no paging) — for the CSV download.
export async function listAllCustomers(f: CustomerListFilters): Promise<CustomerListRow[]> {
  const res = await listCustomers({ ...f, page: 1 }, { pageSize: 50_000 });
  return res.rows;
}

// ---------------------------------------------------------------- detail

export interface CustomerHistoryOrder {
  kind: "crm" | "sheet";
  id: number;
  ref: string; // GV number, or "<tab> row <n>"
  date: string | null; // YYYY-MM-DD
  recipientName: string | null;
  recipientPhone: string | null;
  product: string | null;
  amount: number;
  status: string;
  executive: string | null;
  occasion: string | null;
  consignmentId: string | null;
  courierStatus: string | null;
}

export interface CustomerDetail {
  id: number;
  name: string;
  phone: string;
  country: string;
  fbLink: string | null;
  notes: string | null;
  isLocal: boolean;
  phoneNeedsCheck: boolean;
  source: "STAFF" | "IMPORT";
  nextFollowUpAt: string | null;
  lastContactedAt: string | null;
  orders: CustomerHistoryOrder[];
  recipients: { phone: string; name: string | null; orders: number; lastAt: string | null }[];
  followUps: {
    id: number;
    outcome: string;
    note: string | null;
    nextFollowUpAt: string | null;
    at: string;
    by: string;
  }[];
}

export async function getCustomerDetail(id: number): Promise<CustomerDetail | null> {
  const c = await prisma.customer.findUnique({
    where: { id },
    include: {
      orders: {
        where: { deletedAt: null, status: { not: "DRAFT" } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          orderNo: true,
          createdAt: true,
          recipientName: true,
          recipientPhoneBd: true,
          totalAmount: true,
          status: true,
          occasion: true,
          salesExecutive: { select: { name: true } },
          shipment: { select: { consignmentId: true, courierStatus: true } },
          items: {
            select: {
              customName: true,
              product: { select: { name: true } },
              package: { select: { name: true } },
            },
            take: 3,
          },
        },
      },
      legacyOrders: { orderBy: [{ orderDate: "desc" }, { id: "desc" }] },
      followUps: {
        orderBy: { createdAt: "desc" },
        include: { user: { select: { name: true } } },
      },
    },
  });
  if (!c) return null;

  const consignmentIds = c.legacyOrders
    .map((l) => l.consignmentId)
    .filter((x): x is string => !!x);
  const consignments = consignmentIds.length
    ? await prisma.courierConsignment.findMany({
        where: { consignmentId: { in: consignmentIds } },
        select: { consignmentId: true, deliveryStatus: true },
      })
    : [];
  const courierById = new Map(consignments.map((x) => [x.consignmentId, x.deliveryStatus]));
  const crmConsignments = new Set(
    c.orders.map((o) => o.shipment?.consignmentId?.toString()).filter(Boolean)
  );

  const orders: CustomerHistoryOrder[] = [
    ...c.orders.map(
      (o): CustomerHistoryOrder => ({
        kind: "crm",
        id: o.id,
        ref: o.orderNo,
        date: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(o.createdAt),
        recipientName: o.recipientName,
        recipientPhone: o.recipientPhoneBd,
        product:
          o.items
            .map((i) => i.customName ?? i.package?.name ?? i.product?.name ?? "")
            .filter(Boolean)
            .join(", ") || null,
        amount: Number(o.totalAmount),
        status: o.status,
        executive: o.salesExecutive.name,
        occasion: o.occasion,
        consignmentId: o.shipment?.consignmentId?.toString() ?? null,
        courierStatus: o.shipment?.courierStatus ?? null,
      })
    ),
    ...c.legacyOrders
      .filter((l) => !l.consignmentId || !crmConsignments.has(l.consignmentId))
      .map(
      (l): CustomerHistoryOrder => ({
        kind: "sheet",
        id: l.id,
        ref: `${l.sourceTab} · row ${l.sourceRow}`,
        date: ymd(l.orderDate),
        recipientName: l.nameOnSheet,
        recipientPhone: l.recipientPhoneBd,
        product: l.productName,
        amount: Number(l.amount),
        status: l.status,
        executive: l.executiveName,
        occasion: l.occasion,
        consignmentId: l.consignmentId,
        courierStatus: l.consignmentId ? courierById.get(l.consignmentId) ?? null : null,
      })
    ),
  ].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));

  const recipientMap = new Map<
    string,
    { phone: string; name: string | null; orders: number; lastAt: string | null }
  >();
  for (const o of orders) {
    if (!o.recipientPhone || o.status === "LEAD") continue;
    const r = recipientMap.get(o.recipientPhone) ?? {
      phone: o.recipientPhone,
      name: o.recipientName,
      orders: 0,
      lastAt: o.date,
    };
    r.orders += 1;
    if (o.date && (!r.lastAt || o.date > r.lastAt)) {
      r.lastAt = o.date;
      if (o.recipientName) r.name = o.recipientName;
    }
    recipientMap.set(o.recipientPhone, r);
  }

  return {
    id: c.id,
    name: c.name,
    phone: c.phoneForeign,
    country: c.country,
    fbLink: c.fbLink,
    notes: c.notes,
    isLocal: c.isLocal,
    phoneNeedsCheck: c.phoneNeedsCheck,
    source: c.source,
    nextFollowUpAt: ymd(c.nextFollowUpAt),
    lastContactedAt: c.lastContactedAt ? c.lastContactedAt.toISOString() : null,
    orders,
    recipients: [...recipientMap.values()].sort((a, b) => b.orders - a.orders),
    followUps: c.followUps.map((f) => ({
      id: f.id,
      outcome: f.outcome,
      note: f.note,
      nextFollowUpAt: ymd(f.nextFollowUpAt),
      at: f.createdAt.toISOString(),
      by: f.user.name,
    })),
  };
}
