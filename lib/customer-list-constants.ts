// Customer list (Dec 2026) — client-safe types, filter parsing and labels.
// The server half (SQL) is lib/customer-list.ts.

export const CUSTOMER_SORTS = ["spent", "orders", "last", "first", "followup"] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

export const CUSTOMER_KINDS = ["probashi", "local", "all"] as const;
export type CustomerKind = (typeof CUSTOMER_KINDS)[number];

// "Not ordered for" — a follow-up list of quiet customers.
export const QUIET_PRESETS = [0, 30, 60, 90, 180, 365] as const;

export const CUSTOMER_PAGE_SIZE = 50;

export interface CustomerListFilters {
  q: string; // name, client number or recipient number
  country: string; // "" = any
  kind: CustomerKind;
  minOrders: number;
  minSpent: number;
  quietDays: number; // last order at least this many days ago; 0 = any
  due: boolean; // follow-up date is today or earlier
  needsCheck: boolean; // number typed without country code
  sort: CustomerSort;
  page: number;
}

export const DEFAULT_CUSTOMER_FILTERS: CustomerListFilters = {
  q: "",
  country: "",
  kind: "probashi",
  minOrders: 0,
  minSpent: 0,
  quietDays: 0,
  due: false,
  needsCheck: false,
  sort: "spent",
  page: 1,
};

function int(v: string | undefined, min: number, max: number, dflt: number): number {
  const n = Number(v);
  if (!v || !Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export function parseCustomerFilters(
  sp: Record<string, string | undefined>
): CustomerListFilters {
  const d = DEFAULT_CUSTOMER_FILTERS;
  return {
    q: (sp.q ?? "").trim().slice(0, 100),
    country: (sp.country ?? "").slice(0, 40),
    kind: (CUSTOMER_KINDS as readonly string[]).includes(sp.kind ?? "")
      ? (sp.kind as CustomerKind)
      : d.kind,
    minOrders: int(sp.minOrders, 0, 1000, 0),
    minSpent: int(sp.minSpent, 0, 100_000_000, 0),
    quietDays: int(sp.quiet, 0, 3650, 0),
    due: sp.due === "1",
    needsCheck: sp.check === "1",
    sort: (CUSTOMER_SORTS as readonly string[]).includes(sp.sort ?? "")
      ? (sp.sort as CustomerSort)
      : d.sort,
    page: int(sp.page, 1, 100_000, 1),
  };
}

// Back to a query string (only the non-default values).
export function customerFiltersQuery(
  f: CustomerListFilters,
  patch: Partial<CustomerListFilters> = {}
): string {
  const v = { ...f, ...patch };
  const p = new URLSearchParams();
  if (v.q) p.set("q", v.q);
  if (v.country) p.set("country", v.country);
  if (v.kind !== "probashi") p.set("kind", v.kind);
  if (v.minOrders) p.set("minOrders", String(v.minOrders));
  if (v.minSpent) p.set("minSpent", String(v.minSpent));
  if (v.quietDays) p.set("quiet", String(v.quietDays));
  if (v.due) p.set("due", "1");
  if (v.needsCheck) p.set("check", "1");
  if (v.sort !== "spent") p.set("sort", v.sort);
  if (v.page > 1) p.set("page", String(v.page));
  return p.toString();
}

export interface CustomerListRow {
  id: number;
  name: string;
  phone: string; // phone_foreign as stored
  country: string;
  isLocal: boolean;
  phoneNeedsCheck: boolean;
  source: "STAFF" | "IMPORT";
  orders: number; // orders that went ahead (not leads)
  delivered: number;
  cancelled: number; // cancelled + returned
  spent: number; // BDT value of orders that weren't cancelled/returned
  recipients: number;
  firstOrderAt: string | null; // YYYY-MM-DD
  lastOrderAt: string | null;
  lastContactedAt: string | null; // ISO
  nextFollowUpAt: string | null; // YYYY-MM-DD
}

export interface CustomerListResult {
  rows: CustomerListRow[];
  total: number; // rows matching the filters
  totalSpent: number;
  totalOrders: number;
  countries: string[]; // for the filter dropdown
}

export const FOLLOW_UP_OUTCOMES = [
  "NO_ANSWER",
  "CALL_BACK",
  "INTERESTED",
  "ORDERED",
  "NOT_INTERESTED",
  "WRONG_NUMBER",
] as const;
export type FollowUpOutcomeValue = (typeof FOLLOW_UP_OUTCOMES)[number];

export const FOLLOW_UP_LABELS: Record<FollowUpOutcomeValue, string> = {
  NO_ANSWER: "ফোন ধরেনি",
  CALL_BACK: "পরে কল করতে বলেছে",
  INTERESTED: "আগ্রহী",
  ORDERED: "অর্ডার করেছে",
  NOT_INTERESTED: "আগ্রহী না",
  WRONG_NUMBER: "ভুল নাম্বার",
};

export const LEGACY_STATUS_LABELS: Record<string, string> = {
  CONFIRMED: "Confirmed",
  DELIVERED: "Delivered",
  PARTLY_DELIVERED: "Partly delivered",
  CANCELLED: "Cancelled",
  RETURNED: "Returned",
  LEAD: "Lead / reminder",
};

// wa.me wants digits only, with the country code.
export function waLink(phone: string): string | null {
  if (!phone.startsWith("+")) return null;
  return `https://wa.me/${phone.replace(/\D/g, "")}`;
}
