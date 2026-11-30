"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PurchasePlannerData } from "@/lib/purchase-planner";
import {
  mergedGroups,
  planDemand,
  resolveSplit,
  shortageOf,
  wholeNumber,
  type PlanLine,
  type PlannerPackage,
  type PlannerProduct,
} from "@/lib/purchase-planner-calc";

const STORAGE_KEY = "gv_purchase_plan";
const round2 = (n: number) => Math.round(n * 100) / 100;
const selectClass =
  "h-9 rounded-md border border-input bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

interface SavedPlan {
  lines: PlanLine[];
  buy: Record<number, string>;
  costs: Record<number, string>;
  coverOrders: boolean;
}

const EMPTY_PLAN: SavedPlan = { lines: [], buy: {}, costs: {}, coverOrders: true };

export function PurchasePlannerClient({
  packages,
  products,
  vendors,
  showCosts,
}: PurchasePlannerData & { showCosts: boolean }) {
  const router = useRouter();
  const [plan, setPlan] = useState<SavedPlan>(EMPTY_PLAN);
  const [loaded, setLoaded] = useState(false);

  // The plan survives a trip to Purchases/Vendors and back (this browser only).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read after mount to keep the server render identical
      if (raw) setPlan({ ...EMPTY_PLAN, ...(JSON.parse(raw) as SavedPlan) });
    } catch {
      /* unreadable saved plan — start blank */
    }
    setLoaded(true);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(plan));
    } catch {
      /* storage unavailable — the plan just isn't remembered */
    }
  }, [plan, loaded]);

  const packageById = useMemo(() => new Map(packages.map((p) => [p.id, p])), [packages]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const lines = plan.lines.filter((l) => packageById.has(l.packageId));

  const setLine = (packageId: number, change: (l: PlanLine) => PlanLine) =>
    setPlan((prev) => ({
      ...prev,
      lines: prev.lines.map((l) => (l.packageId === packageId ? change(l) : l)),
    }));

  function addPackage(id: number) {
    setPlan((prev) => ({
      ...prev,
      lines: [...prev.lines, { packageId: id, qty: "1", splits: {} }],
    }));
  }

  // Choice groups whose typed counts don't add up to what the packages need.
  const unbalanced = lines.reduce((n, line) => {
    const pkg = packageById.get(line.packageId)!;
    return (
      n +
      mergedGroups(pkg).filter(
        (g) =>
          resolveSplit(g, line.splits[g.groupId], g.qty * wholeNumber(line.qty))
            .unassigned !== 0
      ).length
    );
  }, 0);

  const demand = planDemand(packageById, lines);
  const rows = [...demand]
    .flatMap(([productId, need]) => {
      const product = productById.get(productId);
      if (!product) return [];
      const short = shortageOf(product, need, plan.coverOrders);
      const typed = plan.buy[productId];
      const buy = typed === undefined ? short : wholeNumber(typed);
      const typedCost = plan.costs[productId];
      const unitCost = Math.max(Number(typedCost ?? product.avgCost) || 0, 0);
      return [{ product, need, short, typed, buy, unitCost, amount: round2(buy * unitCost) }];
    })
    .sort(
      (a, b) =>
        Number(b.short > 0) - Number(a.short > 0) ||
        a.product.name.localeCompare(b.product.name)
    );
  type Row = (typeof rows)[number];

  // Vendor by vendor, "no vendor" last.
  const sections = [...vendors, { id: null, name: "No vendor yet", phone: null }]
    .map((v) => {
      const mine = rows.filter((r) => r.product.vendorId === v.id);
      return {
        ...v,
        rows: mine,
        total: round2(mine.reduce((s, r) => s + r.amount, 0)),
        buying: mine.filter((r) => r.buy > 0),
      };
    })
    .filter((s) => s.rows.length > 0);

  const budget = round2(rows.reduce((s, r) => s + r.amount, 0));
  const shortCount = rows.filter((r) => r.short > 0).length;
  const buyCount = rows.filter((r) => r.buy > 0).length;
  const noCost = showCosts ? rows.filter((r) => r.buy > 0 && r.unitCost === 0).length : 0;
  const colCount = showCosts ? 9 : 7;

  async function setVendor(productId: number, value: string) {
    const res = await fetch("/api/vendors/assign", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productIds: [productId], vendorId: value ? Number(value) : null }),
    }).catch(() => null);
    if (!res?.ok) return toast.error("Couldn't change the vendor");
    router.refresh();
  }

  // Text to send the vendor — quantities only, never our costs.
  async function copyList(name: string, buying: Row[]) {
    const text = [
      `Gift Valy — order for ${name}`,
      ...buying.map((r, i) => `${i + 1}. ${r.product.name} — ${r.buy} ${r.product.unit}`),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success("List copied — paste it in WhatsApp");
    } catch {
      toast.error("Couldn't copy the list");
    }
  }

  // One vendor's buying list → the New Purchase form. Per-order products are
  // not received into stock, so they are left out.
  function toPurchase(supplierName: string | null, buying: Row[]) {
    const stockable = buying.filter((r) => r.product.isStockTracked);
    if (stockable.length === 0) {
      return toast.error("These are per-order items — their cost is entered on the order");
    }
    try {
      sessionStorage.setItem(
        "gv_purchase_prefill",
        JSON.stringify({
          supplierName: supplierName ?? "",
          lines: stockable.map((r) => ({
            productId: r.product.id,
            qty: r.buy,
            unitCost: r.unitCost,
          })),
          notes: `Purchase plan: ${lines
            .map((l) => `${wholeNumber(l.qty)} × ${packageById.get(l.packageId)!.name}`)
            .join(", ")}`,
        })
      );
      router.push("/purchases");
    } catch {
      toast.error("Couldn't hand the list to the purchase form");
    }
  }

  const available = packages.filter((p) => !lines.some((l) => l.packageId === p.id));

  return (
    <div className="grid grid-cols-1 gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Package Purchase Planner</CardTitle>
          <CardDescription>
            Choose a package and how many you want to make ready. See what each
            product needs, what is in stock, what is short, and the budget.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Add a package"
              className={cn(selectClass, "w-full sm:w-80")}
              value=""
              onChange={(e) => e.target.value && addPackage(Number(e.target.value))}
            >
              <option value="">+ Add a package…</option>
              {available.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                  {p.openOrders > 0 ? ` — ${p.openOrders} order(s) waiting` : ""}
                </option>
              ))}
            </select>
            {lines.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setPlan(EMPTY_PLAN)}>
                Clear plan
              </Button>
            )}
          </div>

          {lines.map((line) => (
            <PackageBlock
              key={line.packageId}
              pkg={packageById.get(line.packageId)!}
              line={line}
              productById={productById}
              onChange={(change) => setLine(line.packageId, change)}
              onRemove={() =>
                setPlan((prev) => ({
                  ...prev,
                  lines: prev.lines.filter((l) => l.packageId !== line.packageId),
                }))
              }
            />
          ))}
        </CardContent>
      </Card>

      {rows.length > 0 && (
        <Card>
          <CardHeader className="gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>Buying list</CardTitle>
                <CardDescription>
                  {shortCount === 0
                    ? "Nothing is short."
                    : `${shortCount} product(s) short.`}{" "}
                  “Buy” fills itself with the shortage — type over it to change.
                </CardDescription>
              </div>
              {showCosts && (
                <div className="text-right">
                  <div className="text-xs text-muted-foreground">Total budget</div>
                  <div className="text-2xl font-semibold tabular-nums">{money(budget)}</div>
                </div>
              )}
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4"
                checked={plan.coverOrders}
                onChange={(e) => setPlan((prev) => ({ ...prev, coverOrders: e.target.checked }))}
              />
              <span>
                Keep stock aside for orders already confirmed (shortage = this plan +
                those orders − stock)
              </span>
            </label>
            {unbalanced > 0 && (
              <p role="alert" className="text-sm font-medium text-destructive">
                ⚠ {unbalanced} choice(s) above don&apos;t add up — this list is wrong
                until they do.
              </p>
            )}
            {noCost > 0 && (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                {noCost} product(s) to buy have no unit price, so the budget is
                incomplete. Type their price.
              </p>
            )}
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead className="text-right">Need</TableHead>
                  <TableHead className="text-right">In stock</TableHead>
                  <TableHead>Already ordered</TableHead>
                  <TableHead className="text-right">Short</TableHead>
                  <TableHead className="text-right">Buy</TableHead>
                  {showCosts && <TableHead className="text-right">Unit price</TableHead>}
                  {showCosts && <TableHead className="text-right">Amount</TableHead>}
                  <TableHead>Vendor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sections.map((section) => (
                  <Fragment key={section.id ?? "none"}>
                    <TableRow className="bg-muted/60 hover:bg-muted/60">
                      <TableCell colSpan={colCount}>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className="font-semibold">{section.name}</span>
                          {section.phone && (
                            <span className="text-muted-foreground">{section.phone}</span>
                          )}
                          {showCosts && (
                            <span className="font-medium tabular-nums">{money(section.total)}</span>
                          )}
                          {section.buying.length > 0 && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => copyList(section.name, section.buying)}
                              >
                                Copy list
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={unbalanced > 0}
                                onClick={() =>
                                  toPurchase(section.id === null ? null : section.name, section.buying)
                                }
                              >
                                Purchase entry
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                    {section.rows.map((r) => (
                      <TableRow
                        key={r.product.id}
                        className={cn(r.short > 0 && "bg-red-50/50 dark:bg-red-950/20")}
                      >
                        <TableCell className="min-w-44 whitespace-normal">
                          <div className="font-medium">
                            {r.product.name}
                            {r.product.isComponent && (
                              <Badge variant="outline" className="ml-1.5 text-[10px] text-muted-foreground">
                                Packing material
                              </Badge>
                            )}
                          </div>
                          <div className="font-mono text-xs text-muted-foreground">{r.product.sku}</div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {r.need} {r.product.unit}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {r.product.isStockTracked ? (
                            r.product.stockQty
                          ) : (
                            <span className="text-xs text-muted-foreground">per order</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <OrderMarks product={r.product} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {r.short > 0 ? (
                            <span className="font-semibold text-red-600 dark:text-red-400">{r.short}</span>
                          ) : (
                            <span className="text-green-700 dark:text-green-400">✓ enough</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            min={0}
                            step={1}
                            aria-label={`Buy quantity of ${r.product.name}`}
                            className="ml-auto h-8 w-20 text-right"
                            value={r.typed ?? String(r.short)}
                            onChange={(e) =>
                              setPlan((prev) => ({
                                ...prev,
                                buy: { ...prev.buy, [r.product.id]: e.target.value },
                              }))
                            }
                          />
                          {r.typed !== undefined && (
                            <button
                              type="button"
                              className="mt-0.5 text-xs text-primary underline"
                              onClick={() =>
                                setPlan((prev) => {
                                  const buy = { ...prev.buy };
                                  delete buy[r.product.id];
                                  return { ...prev, buy };
                                })
                              }
                            >
                              reset to {r.short}
                            </button>
                          )}
                        </TableCell>
                        {showCosts && (
                          <TableCell className="text-right">
                            <Input
                              type="number"
                              min={0}
                              step="0.01"
                              aria-label={`Unit price of ${r.product.name}`}
                              className="ml-auto h-8 w-24 text-right"
                              value={plan.costs[r.product.id] ?? String(r.product.avgCost)}
                              onChange={(e) =>
                                setPlan((prev) => ({
                                  ...prev,
                                  costs: { ...prev.costs, [r.product.id]: e.target.value },
                                }))
                              }
                            />
                          </TableCell>
                        )}
                        {showCosts && (
                          <TableCell className="text-right tabular-nums">
                            {r.buy > 0 ? money(r.amount) : "—"}
                          </TableCell>
                        )}
                        <TableCell>
                          <select
                            aria-label={`Vendor of ${r.product.name}`}
                            className={cn(selectClass, "h-8 w-36")}
                            value={r.product.vendorId ?? ""}
                            onChange={(e) => setVendor(r.product.id, e.target.value)}
                          >
                            <option value="">— none —</option>
                            {vendors.map((v) => (
                              <option key={v.id} value={v.id}>{v.name}</option>
                            ))}
                          </select>
                        </TableCell>
                      </TableRow>
                    ))}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
              <Link href="/stock/vendors" className="text-primary underline">
                Manage vendors
              </Link>
              <span>
                {buyCount} product(s) to buy
                {showCosts && (
                  <span className="ml-3 text-base font-semibold tabular-nums">
                    Total {money(budget)}
                  </span>
                )}
              </span>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** How many confirmed orders already hold this product — opens to the list. */
function OrderMarks({ product }: { product: PlannerProduct }) {
  if (product.orders.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <details>
      <summary className="cursor-pointer">
        <Badge variant="secondary">
          {product.orders.length} order{product.orders.length === 1 ? "" : "s"} ·{" "}
          {product.orderedQty} {product.unit}
        </Badge>
      </summary>
      <ul className="mt-1 grid gap-0.5 text-xs">
        {product.orders.map((o) => (
          <li key={o.id}>
            <Link href={`/orders/${o.id}`} className="text-primary underline">
              {o.orderNo}
            </Link>{" "}
            × {o.qty}
          </li>
        ))}
      </ul>
    </details>
  );
}

function PackageBlock({
  pkg,
  line,
  productById,
  onChange,
  onRemove,
}: {
  pkg: PlannerPackage;
  line: PlanLine;
  productById: Map<number, PlannerProduct>;
  onChange: (change: (l: PlanLine) => PlanLine) => void;
  onRemove: () => void;
}) {
  const pkgQty = wholeNumber(line.qty);
  return (
    <div className="grid grid-cols-1 gap-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-40 flex-1">
          <div className="font-medium">{pkg.name}</div>
          <div className="text-xs text-muted-foreground">
            {pkg.openOrders > 0
              ? `${pkg.openOrders} confirmed order(s) waiting · ${pkg.openQty} package(s)`
              : "No confirmed order waiting"}
          </div>
        </div>
        <label className="flex items-center gap-2">
          How many?
          <Input
            type="number"
            min={0}
            step={1}
            className="w-24 text-right"
            value={line.qty}
            onChange={(e) => onChange((l) => ({ ...l, qty: e.target.value }))}
          />
        </label>
        <Button variant="ghost" size="sm" aria-label={`Remove ${pkg.name}`} onClick={onRemove}>
          ✕
        </Button>
      </div>

      {mergedGroups(pkg).map((group) => {
        const total = group.qty * pkgQty;
        const typed = line.splits[group.groupId];
        const { counts, unassigned } = resolveSplit(group, typed, total);
        return (
          <fieldset key={group.groupId} className="grid min-w-0 grid-cols-1 gap-2 rounded-md bg-muted/40 p-3">
            <legend className="sr-only">{group.label}</legend>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium">
                {group.label} — choose {total} piece{total === 1 ? "" : "s"}
              </span>
              <span className="flex items-center gap-2">
                {unassigned === 0 ? (
                  <span className="text-green-700 dark:text-green-400">✓ adds up</span>
                ) : (
                  <span className="font-medium text-destructive">
                    {unassigned > 0 ? `${unassigned} left to choose` : `${-unassigned} too many`}
                  </span>
                )}
                {typed && (
                  <button
                    type="button"
                    className="text-xs text-primary underline"
                    onClick={() =>
                      onChange((l) => {
                        const splits = { ...l.splits };
                        delete splits[group.groupId];
                        return { ...l, splits };
                      })
                    }
                  >
                    reset
                  </button>
                )}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {group.options.map((option) => {
                const product = productById.get(option.productId);
                return (
                  <label
                    key={option.productId}
                    className="flex items-center gap-2 rounded-md border bg-background p-2"
                  >
                    <span className="flex-1">
                      {option.name}
                      <span className="block text-xs text-muted-foreground">
                        {product?.isStockTracked
                          ? `${product.stockQty} in stock`
                          : "bought per order"}
                        {product && product.orders.length > 0 &&
                          ` · ${product.orders.length} order(s) hold ${product.orderedQty}`}
                      </span>
                    </span>
                    <Input
                      type="number"
                      min={0}
                      step={1}
                      className="h-8 w-20 text-right"
                      value={typed?.[option.productId] ?? String(counts.get(option.productId) ?? 0)}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) =>
                        onChange((l) => ({
                          ...l,
                          splits: {
                            ...l.splits,
                            [group.groupId]: {
                              ...l.splits[group.groupId],
                              [option.productId]: e.target.value,
                            },
                          },
                        }))
                      }
                    />
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
