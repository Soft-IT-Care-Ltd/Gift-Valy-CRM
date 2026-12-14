// Customer list import — reading the old Google order sheet and a Steadfast
// consignment export into plain rows. Pure (no Prisma): the database half is
// lib/customer-import.ts, and tests/customer-import.test.ts drives this file.
//
// The order sheet has many tabs ("Manual Lead", "Lead 2026", "Lead Sheet",
// "Janabe Sheet", and formula views such as "Confirmed" or "Delay" that repeat
// rows from the others). Every tab whose header row has the two contact
// columns is read; the same order seen in two tabs counts once.

import type { Cell, SheetData } from "./xlsx-read";
import { decideParties, extractPhones, type ParsedPhone } from "./customer-phone";

// ---------------------------------------------------------------- helpers

const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";

function text(c: Cell | undefined): string {
  if (c == null) return "";
  let s = String(c);
  s = [...s].map((ch) => {
    const i = BANGLA_DIGITS.indexOf(ch);
    return i >= 0 ? String(i) : ch;
  }).join("");
  return s.replace(/\s+/g, " ").trim();
}

// "6,000" / "৳ 6000" / 6000 / "cash on" → number (0 when no number).
export function money(c: Cell | undefined): number {
  if (typeof c === "number") return Number.isFinite(c) ? Math.round(c * 100) / 100 : 0;
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(text(c));
  if (!m) return 0;
  const n = Number(m[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function validYmd(y: number, m: number, d: number): string | null {
  if (y < 2015 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

// The sheet's Date column: "2025-03-21" (most rows), "12/22/2025" and
// "2/7/2026" (US order, typed by hand), an Excel serial, or junk ("]").
export function sheetDate(c: Cell | undefined): string | null {
  if (typeof c === "number" && c > 30000 && c < 80000) {
    return new Date(Math.round((c - 25569) * 86400000)).toISOString().slice(0, 10);
  }
  const s = text(c);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return validYmd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s);
  if (m) return validYmd(+m[3], +m[1], +m[2]) ?? validYmd(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s-]([A-Za-z]{3})[a-z]*[\s-,]+(\d{4})/.exec(s);
  if (m && MONTHS[m[2].toLowerCase()]) return validYmd(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  return null;
}

// "2026-12-13 05:30:12 pm" (Steadfast, Dhaka time) → Date.
export function steadfastTime(c: Cell | undefined): Date | null {
  const s = text(c);
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?)?/i.exec(s);
  if (!m) return null;
  let h = m[4] ? Number(m[4]) : 0;
  const ap = m[7]?.toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${pad(h)}:${m[5] ?? "00"}:${m[6] ?? "00"}+06:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

// A Steadfast consignment id ("20888029"). The sheet's Delivery ID column
// sometimes holds a tracking code, a note or two ids — only a 7–10 digit
// number counts.
export function consignmentFrom(c: Cell | undefined): string | null {
  if (typeof c === "number" && Number.isInteger(c)) {
    const s = String(c);
    return /^\d{7,10}$/.test(s) ? s : null;
  }
  const m = /(?:^|\D)(\d{7,10})(?:\D|$)/.exec(text(c));
  return m ? m[1] : null;
}

function headerKey(c: Cell | undefined): string {
  return text(c).toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ");
}

// ---------------------------------------------------------------- order sheet

type Col =
  | "date"
  | "name"
  | "recipient"
  | "customer"
  | "address"
  | "product"
  | "price"
  | "qty"
  | "orderStatus"
  | "advance"
  | "cod"
  | "deliveryId"
  | "executive"
  | "occasion"
  | "submitDate"
  | "deliveryStatus";

const COLUMN_PATTERNS: [Col, RegExp][] = [
  ["date", /^date$/],
  ["name", /^customer name$/],
  ["recipient", /^re[cs]i?e?ve?r'?s? ?contact$|^recipient'?s? ?(contact|phone|number)$/],
  ["customer", /^customer'?s? ?contact$|^customer'?s? ?(phone|number)$/],
  ["address", /^address$/],
  ["product", /^product name$/],
  ["price", /^product price$/],
  ["qty", /^(product )?(quantity|qty)$/],
  ["orderStatus", /^order status$/],
  ["advance", /^advance$/],
  ["cod", /^cod amount$/],
  ["deliveryId", /^delivery id$/],
  ["executive", /^executive name$/],
  ["occasion", /^occas+ion$/],
  ["submitDate", /^submit date$/],
  ["deliveryStatus", /^delivery status$/],
];

type ColumnMap = Partial<Record<Col, number>>;

function findHeader(rows: Cell[][]): { row: number; cols: ColumnMap } | null {
  for (let r = 0; r < Math.min(rows.length, 8); r++) {
    const cols: ColumnMap = {};
    (rows[r] ?? []).forEach((cell, i) => {
      const k = headerKey(cell);
      for (const [col, re] of COLUMN_PATTERNS) {
        if (cols[col] === undefined && re.test(k)) cols[col] = i;
      }
    });
    // Some tabs leave the Date header blank ("Janabe Sheet"): take column A.
    if (cols.recipient !== undefined && cols.customer !== undefined) {
      if (cols.date === undefined && cols.recipient > 0) cols.date = 0;
      return { row: r, cols };
    }
  }
  return null;
}

export type LegacyStatus =
  | "CONFIRMED"
  | "DELIVERED"
  | "PARTLY_DELIVERED"
  | "CANCELLED"
  | "RETURNED"
  | "LEAD";

// The sheet's own words → a status. Courier data (when linked) overrides
// DELIVERED/CANCELLED later, in lib/customer-import.ts.
export function sheetStatus(
  orderStatus: string,
  deliveryStatus: string,
  submitDate: string
): LegacyStatus {
  const os = orderStatus.toLowerCase();
  const all = `${os} | ${deliveryStatus.toLowerCase()} | ${submitDate.toLowerCase()}`;
  if (/return|রিটার্ন|ফেরত/.test(all)) return "RETURNED";
  if (/cancel|ক্যান্সেল|ক্যানসেল|বাতিল|stock ?out/.test(all)) return "CANCELLED";
  if (/partial/.test(all)) return "PARTLY_DELIVERED";
  if (/deliver(ed|y done)|ডেলিভারি হয়েছে|ডেলিভারি সম্পন্ন|complete|হাতে পেয়েছে/.test(all)) {
    return "DELIVERED";
  }
  if (/confirm/.test(os)) return "CONFIRMED";
  if (/remind|follow|lead|interest|ask|pending|janabe|জানাবে/.test(os)) return "LEAD";
  return os ? "CONFIRMED" : "LEAD";
}

export interface SheetOrder {
  tab: string;
  row: number; // spreadsheet row number (1-based)
  date: string | null;
  client: ParsedPhone;
  local: boolean;
  recipient: ParsedPhone | null;
  otherPhones: string[];
  nameOnSheet: string | null;
  product: string | null;
  quantity: number | null;
  amount: number;
  advance: number;
  cod: number;
  executive: string | null;
  occasion: string | null;
  sheetStatusText: string | null;
  consignment: string | null;
  status: LegacyStatus;
}

export interface TabReport {
  tab: string;
  used: boolean; // has the contact columns
  rowsWithData: number;
  orders: number; // rows kept (after dropping duplicates)
  duplicates: number; // same order already read from another tab/row
  noNumber: number; // rows with no usable phone number
  // Rows with no number in the customer column and only a Bangladesh number
  // for the recipient: the buyer's number was never written down, and the
  // recipient is not the client (they're the gift's receiver), so these rows
  // add no one to the call list.
  recipientOnly: number;
}

export interface SheetParseResult {
  orders: SheetOrder[];
  tabs: TabReport[];
}

function clientKey(p: ParsedPhone): string {
  return p.e164 ?? `local:${p.local}`;
}

// Same order in two tabs: same consignment id, or same day + client +
// recipient + product + price.
function dedupeKey(o: SheetOrder): string {
  if (o.consignment) return `sf:${o.consignment}`;
  return [
    o.date ?? "",
    clientKey(o.client),
    o.recipient?.e164 ?? "",
    (o.product ?? "").toLowerCase().replace(/\s+/g, ""),
    o.amount,
  ].join("|");
}

export function parseOrderSheet(sheets: SheetData[]): SheetParseResult {
  const orders: SheetOrder[] = [];
  const tabs: TabReport[] = [];
  const seen = new Set<string>();

  for (const sheet of sheets) {
    const header = findHeader(sheet.rows);
    const report: TabReport = {
      tab: sheet.name,
      used: !!header,
      rowsWithData: 0,
      orders: 0,
      duplicates: 0,
      noNumber: 0,
      recipientOnly: 0,
    };
    tabs.push(report);
    if (!header) continue;
    const { cols } = header;
    const get = (r: Cell[], c: Col): Cell | undefined =>
      cols[c] === undefined ? undefined : r[cols[c]!];

    for (let i = header.row + 1; i < sheet.rows.length; i++) {
      const r = sheet.rows[i] ?? [];
      const customerCell = get(r, "customer");
      const recipientCell = get(r, "recipient");
      const productText = text(get(r, "product"));
      // A formula view's empty/error rows ("#VALUE!", "Click to Go!") and
      // the "Required" helper row are not data.
      const meaningful = [customerCell, recipientCell, get(r, "name"), get(r, "product")]
        .map((c) => text(c))
        .filter((s) => s && !/^#(value|n\/a|ref|error|div)/i.test(s) && !/^re?quired$/i.test(s));
      if (!meaningful.length) continue;
      report.rowsWithData++;

      const parties = decideParties(customerCell, recipientCell);
      if (!parties.client) {
        report.noNumber++;
        continue;
      }
      if (parties.local && !extractPhones(customerCell).length) {
        report.recipientOnly++;
        continue;
      }

      const orderStatus = text(get(r, "orderStatus"));
      const deliveryStatus = text(get(r, "deliveryStatus"));
      const submitDate = text(get(r, "submitDate"));
      const price = money(get(r, "price"));
      const advance = money(get(r, "advance"));
      const cod = money(get(r, "cod"));
      const qtyRaw = money(get(r, "qty"));
      const statusText = [orderStatus, deliveryStatus].filter(Boolean).join(" · ");

      const order: SheetOrder = {
        tab: sheet.name,
        row: i + 1,
        date: sheetDate(get(r, "date")),
        client: parties.client,
        local: parties.local,
        // The buyer's own number written in both columns isn't a recipient.
        recipient:
          parties.recipient && parties.recipient.e164 !== parties.client.e164
            ? parties.recipient
            : null,
        otherPhones: parties.extra
          .map((p) => p.e164 ?? p.local ?? "")
          .filter(Boolean),
        nameOnSheet: text(get(r, "name")) || null,
        product: productText || null,
        quantity: qtyRaw > 0 && qtyRaw < 1000 ? Math.round(qtyRaw) : null,
        amount: price > 0 ? price : advance + cod,
        advance,
        cod,
        executive: text(get(r, "executive")) || null,
        occasion: text(get(r, "occasion")) || null,
        sheetStatusText: statusText || null,
        consignment: consignmentFrom(get(r, "deliveryId")),
        status: sheetStatus(orderStatus, deliveryStatus, submitDate),
      };

      const key = dedupeKey(order);
      if (seen.has(key)) {
        report.duplicates++;
        continue;
      }
      seen.add(key);
      report.orders++;
      orders.push(order);
    }
  }
  return { orders, tabs };
}

// ---------------------------------------------------------------- courier

export interface CourierRow {
  consignmentId: string;
  createdOn: Date | null;
  invoice: string | null;
  recipientName: string | null;
  recipientPhoneBd: string | null;
  deliveryStatus: string;
  deliveredAt: Date | null;
  codAmount: number;
}

export interface CourierParseResult {
  rows: CourierRow[];
  skipped: number; // rows without a consignment id
}

// The Steadfast portal's "Export" of consignments. Returns null when the file
// doesn't look like one (no Order ID / Recipient Phone / Delivery Status).
export function parseCourierExport(sheets: SheetData[]): CourierParseResult | null {
  for (const sheet of sheets) {
    const head = (sheet.rows[0] ?? []).map(headerKey);
    const idx = (re: RegExp) => head.findIndex((h) => re.test(h));
    const cId = idx(/^(order id|consignment id)$/);
    const cPhone = idx(/^recipient phone$/);
    const cStatus = idx(/^delivery status$/);
    if (cId < 0 || cPhone < 0 || cStatus < 0) continue;
    const cCreated = idx(/^created at$/);
    const cInvoice = idx(/^invoice$/);
    const cName = idx(/^recipient name$/);
    const cDelivered = idx(/^delivery time$/);
    const cCod = idx(/^cod amount$/);

    const rows: CourierRow[] = [];
    let skipped = 0;
    const seen = new Set<string>();
    for (const r of sheet.rows.slice(1)) {
      const id = consignmentFrom(r[cId]);
      if (!id) {
        if (r.some((c) => c != null)) skipped++;
        continue;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      const phone = decideParties(null, r[cPhone]).recipient;
      const invoice = cInvoice >= 0 ? text(r[cInvoice]) : "";
      rows.push({
        consignmentId: id,
        createdOn: cCreated >= 0 ? steadfastTime(r[cCreated]) : null,
        invoice: invoice && !/^(null|n\/a)$/i.test(invoice) ? invoice : null,
        recipientName: cName >= 0 ? text(r[cName]) || null : null,
        recipientPhoneBd: phone?.kind === "BD" ? phone.e164 : null,
        deliveryStatus: text(r[cStatus]) || "Unknown",
        deliveredAt: cDelivered >= 0 ? steadfastTime(r[cDelivered]) : null,
        codAmount: cCod >= 0 ? money(r[cCod]) : 0,
      });
    }
    return { rows, skipped };
  }
  return null;
}

// Courier wording → status. Null = no news (pending / "No Defined").
export function courierStatus(deliveryStatus: string): LegacyStatus | null {
  const s = deliveryStatus.toLowerCase();
  if (/partial/.test(s)) return "PARTLY_DELIVERED";
  if (/delivered/.test(s)) return "DELIVERED";
  if (/cancel|return/.test(s)) return "CANCELLED";
  return null;
}

const DAY = 86400000;

// ---------------------------------------------------------------- linking

export interface LinkInput {
  orderDate: string | null; // YYYY-MM-DD
  recipientPhoneBd: string | null;
  sheetConsignment: string | null;
  sheetDerivedStatus: LegacyStatus;
}

export interface ConsignmentLite {
  id: string;
  phone: string | null;
  created: number | null; // ms
  status: string;
}

export interface LinkResult {
  consignmentId: string | null;
  status: LegacyStatus;
  how: "id" | "phone" | null;
}

// Link every order to at most one consignment, and every consignment to at
// most one order: first by the sheet's Delivery ID, then — for orders without
// one — by recipient number with the consignment made between 3 days before
// and 30 days after the order date (closest first).
export function linkOrders(
  orders: LinkInput[],
  consignments: ConsignmentLite[]
): LinkResult[] {
  const byId = new Map(consignments.map((c) => [c.id, c]));
  const byPhone = new Map<string, ConsignmentLite[]>();
  for (const c of consignments) {
    if (!c.phone) continue;
    const list = byPhone.get(c.phone) ?? [];
    list.push(c);
    byPhone.set(c.phone, list);
  }
  const used = new Set<string>();
  const out: LinkResult[] = orders.map((o) => ({
    consignmentId: null,
    status: o.sheetDerivedStatus,
    how: null,
  }));

  orders.forEach((o, i) => {
    if (o.sheetConsignment && byId.has(o.sheetConsignment) && !used.has(o.sheetConsignment)) {
      used.add(o.sheetConsignment);
      out[i].consignmentId = o.sheetConsignment;
      out[i].how = "id";
    }
  });

  // Phone matching, earliest orders first so a repeat recipient's orders
  // take consignments in date order.
  const pending = orders
    .map((o, i) => ({ o, i }))
    .filter(({ o, i }) => !out[i].consignmentId && o.recipientPhoneBd && o.orderDate)
    .sort((a, b) => a.o.orderDate!.localeCompare(b.o.orderDate!));
  for (const { o, i } of pending) {
    const day = Date.parse(`${o.orderDate}T00:00:00+06:00`);
    let best: ConsignmentLite | null = null;
    let bestGap = Infinity;
    for (const c of byPhone.get(o.recipientPhoneBd!) ?? []) {
      if (used.has(c.id) || c.created == null) continue;
      const gap = c.created - day;
      if (gap < -3 * DAY || gap > 31 * DAY) continue;
      const score = gap < 0 ? -gap * 2 : gap; // prefer "after the order"
      if (score < bestGap) {
        bestGap = score;
        best = c;
      }
    }
    if (best) {
      used.add(best.id);
      out[i].consignmentId = best.id;
      out[i].how = "phone";
    }
  }

  out.forEach((r, i) => {
    if (!r.consignmentId) return;
    const cs = courierStatus(byId.get(r.consignmentId)!.status);
    const sheet = orders[i].sheetDerivedStatus;
    if (!cs) {
      // Sent to the courier but no result yet: at least a confirmed order.
      if (sheet === "LEAD") r.status = "CONFIRMED";
      return;
    }
    // A sheet "return" is more specific than the courier's "cancelled".
    r.status = cs === "CANCELLED" && sheet === "RETURNED" ? "RETURNED" : cs;
  });
  return out;
}

