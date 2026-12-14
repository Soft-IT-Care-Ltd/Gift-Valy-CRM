"use client";

// Customers (Dec 2026) — the follow-up call list. Filters live in the URL so a
// filtered list can be shared and reloaded; CSV downloads the same filter.

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { money, formatDate } from "@/lib/format";
import {
  CUSTOMER_PAGE_SIZE,
  QUIET_PRESETS,
  customerFiltersQuery,
  waLink,
  type CustomerKind,
  type CustomerListFilters,
  type CustomerListResult,
  type CustomerSort,
} from "@/lib/customer-list-constants";

const SORT_LABELS: Record<CustomerSort, string> = {
  spent: "Spent most",
  orders: "Most orders",
  last: "Ordered recently",
  first: "Oldest customers",
  followup: "Follow-up date",
};

const KIND_LABELS: Record<CustomerKind, string> = {
  probashi: "Probashi (foreign number)",
  local: "Local (BD number)",
  all: "All",
};

const ANY = "__any";

export function CustomersClient({
  filters,
  result,
  canImport,
}: {
  filters: CustomerListFilters;
  result: CustomerListResult;
  canImport: boolean;
}) {
  const router = useRouter();
  const [q, setQ] = useState(filters.q);
  const [minOrders, setMinOrders] = useState(filters.minOrders ? String(filters.minOrders) : "");
  const [minSpent, setMinSpent] = useState(filters.minSpent ? String(filters.minSpent) : "");

  function go(patch: Partial<CustomerListFilters>) {
    const qs = customerFiltersQuery(filters, { page: 1, ...patch });
    router.push(qs ? `/customers?${qs}` : "/customers");
  }

  function applyText() {
    go({
      q: q.trim(),
      minOrders: Math.max(0, Math.floor(Number(minOrders) || 0)),
      minSpent: Math.max(0, Math.floor(Number(minSpent) || 0)),
    });
  }

  const pages = Math.max(1, Math.ceil(result.total / CUSTOMER_PAGE_SIZE));
  const exportQs = customerFiltersQuery(filters, { page: 1 });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Customers</h1>
          <p className="text-sm text-muted-foreground">
            Everyone who has ordered — CRM orders and the old order sheet — for follow-up calls.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" asChild>
            <a href={`/api/customers/export${exportQs ? `?${exportQs}` : ""}`}>Download CSV</a>
          </Button>
          {canImport && (
            <Button variant="outline" asChild>
              <Link href="/customers/import">Import sheet / courier</Link>
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Customers" value={result.total.toLocaleString("en-IN")} />
        <Stat label="Orders" value={result.totalOrders.toLocaleString("en-IN")} />
        <Stat label="Spent" value={money(Math.round(result.totalSpent))} />
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Filter</CardTitle>
          <CardDescription>
            Probashi = orders from a foreign number. Spent counts orders that were not cancelled or
            returned.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-3 md:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              applyText();
            }}
          >
            <div className="grid gap-1 md:col-span-2">
              <Label>Search</Label>
              <Input
                placeholder="Client or recipient: name or number"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label>Minimum orders</Label>
              <Input
                inputMode="numeric"
                placeholder="e.g. 3"
                value={minOrders}
                onChange={(e) => setMinOrders(e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label>Minimum spent (৳)</Label>
              <Input
                inputMode="numeric"
                placeholder="e.g. 10000"
                value={minSpent}
                onChange={(e) => setMinSpent(e.target.value)}
              />
            </div>

            <div className="grid gap-1">
              <Label>Type</Label>
              <Select value={filters.kind} onValueChange={(v) => go({ kind: v as CustomerKind })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(KIND_LABELS) as CustomerKind[]).map((k) => (
                    <SelectItem key={k} value={k}>
                      {KIND_LABELS[k]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label>Country</Label>
              <Select
                value={filters.country || ANY}
                onValueChange={(v) => go({ country: v === ANY ? "" : v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ANY}>Any country</SelectItem>
                  {result.countries.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label>Not ordered for</Label>
              <Select
                value={String(filters.quietDays)}
                onValueChange={(v) => go({ quietDays: Number(v) })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {QUIET_PRESETS.map((d) => (
                    <SelectItem key={d} value={String(d)}>
                      {d === 0 ? "Any time" : `${d}+ days`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1">
              <Label>Sort by</Label>
              <Select value={filters.sort} onValueChange={(v) => go({ sort: v as CustomerSort })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SORT_LABELS) as CustomerSort[]).map((s) => (
                    <SelectItem key={s} value={s}>
                      {SORT_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-wrap items-center gap-4 md:col-span-4">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={filters.due} onCheckedChange={(v) => go({ due: v === true })} />
                Follow-up due today or earlier
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={filters.needsCheck}
                  onCheckedChange={(v) => go({ needsCheck: v === true })}
                />
                Number needs a country code
              </label>
              <div className="ml-auto flex gap-2">
                <Button type="button" variant="ghost" onClick={() => router.push("/customers")}>
                  Reset
                </Button>
                <Button type="submit">Apply</Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Number</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead className="text-right">Spent</TableHead>
                <TableHead>Last order</TableHead>
                <TableHead>Follow-up</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    No customers match these filters.
                  </TableCell>
                </TableRow>
              )}
              {result.rows.map((r, i) => {
                const wa = waLink(r.phone);
                const due = r.nextFollowUpAt && r.nextFollowUpAt <= today;
                return (
                  <TableRow key={r.id}>
                    <TableCell className="text-muted-foreground">
                      {(filters.page - 1) * CUSTOMER_PAGE_SIZE + i + 1}
                    </TableCell>
                    <TableCell>
                      <Link href={`/customers/${r.id}`} className="font-medium hover:underline">
                        {r.name || "(name not known)"}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {r.country}
                        {r.recipients > 0 && ` · ${r.recipients} recipient${r.recipients > 1 ? "s" : ""}`}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-sm">
                      {r.phone}
                      {r.phoneNeedsCheck && (
                        <Badge variant="outline" className="ml-2 text-amber-700">
                          no country code
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {r.orders}
                      {r.cancelled > 0 && (
                        <div className="text-xs text-muted-foreground">{r.cancelled} cancelled</div>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-medium">{money(Math.round(r.spent))}</TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {r.lastOrderAt ? formatDate(r.lastOrderAt) : "—"}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {r.nextFollowUpAt ? (
                        <span className={due ? "font-medium text-red-600" : ""}>
                          {formatDate(r.nextFollowUpAt)}
                        </span>
                      ) : r.lastContactedAt ? (
                        <span className="text-muted-foreground">
                          called {formatDate(r.lastContactedAt)}
                        </span>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {wa && (
                        <Button size="sm" variant="outline" asChild className="mr-1">
                          <a href={wa} target="_blank" rel="noreferrer">
                            WhatsApp
                          </a>
                        </Button>
                      )}
                      <Button size="sm" asChild>
                        <Link href={`/customers/${r.id}`}>Open</Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button
            variant="outline"
            size="sm"
            disabled={filters.page <= 1}
            onClick={() => go({ page: filters.page - 1 })}
          >
            Previous
          </Button>
          <span>
            Page {filters.page} of {pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={filters.page >= pages}
            onClick={() => go({ page: filters.page + 1 })}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="py-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div className="text-xl font-semibold">{value}</div>
      </CardContent>
    </Card>
  );
}
