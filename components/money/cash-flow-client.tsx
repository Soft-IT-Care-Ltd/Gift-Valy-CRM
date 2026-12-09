"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateFilter } from "@/components/ui/date-filter";
import { detectPreset } from "@/lib/date-filter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CashFlowLine, CashFlowReport } from "@/lib/cash-flow";

function Tile({
  label,
  sub,
  value,
  tone,
}: {
  label: string;
  sub: string;
  value: number;
  tone: "in" | "out" | "net";
}) {
  return (
    <Card>
      <CardContent className="space-y-1 p-4">
        <div className="text-sm text-muted-foreground">{label}</div>
        <div
          className={cn(
            "text-2xl font-semibold tabular-nums",
            tone === "in" && "text-emerald-700 dark:text-emerald-400",
            tone === "out" && "text-rose-700 dark:text-rose-400",
            tone === "net" && (value < 0 ? "text-rose-700 dark:text-rose-400" : "text-foreground")
          )}
        >
          {money(value)}
        </div>
        <div className="text-xs text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  );
}

function Breakdown({ title, rows, total, empty }: { title: string; rows: (CashFlowLine & { costType?: string })[]; total: number; empty: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{empty}</p>
        ) : (
          <div className="space-y-2">
            {rows.map((r) => {
              const pct = total > 0 ? Math.round((r.amount / total) * 100) : 0;
              return (
                <div key={r.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="flex items-center gap-2">
                      {r.label}
                      {r.costType === "FIXED" && (
                        <Badge variant="outline" className="text-[10px]">
                          Fixed
                        </Badge>
                      )}
                    </span>
                    <span className="tabular-nums">
                      {money(r.amount)} <span className="text-xs text-muted-foreground">· {pct}%</span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted">
                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function CashFlowClient({ report, from, to }: { report: CashFlowReport; from: string; to: string }) {
  const router = useRouter();

  function applyRange(f: string, t: string) {
    const params = new URLSearchParams();
    if (f) params.set("from", f);
    if (t) params.set("to", t);
    router.push(`/money/cash-flow${params.toString() ? `?${params}` : ""}`);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Income vs expense</h1>
          <p className="text-sm text-muted-foreground">
            কত টাকা ঢুকল আর কত খরচ হলো — এক স্ক্রিনে। ঢুকেছে = কাস্টমারের পেমেন্ট (reject বাদে); খরচ = সব expense + refund।
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DateFilter value={detectPreset(from, to, "month")} from={from} to={to} onApply={(_p, f, t) => applyRange(f, t)} />
          <Button variant="outline" asChild>
            <Link href="/money/fixed-costs">Fixed costs</Link>
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {formatDate(report.from)} – {formatDate(report.to)}
      </p>

      <div className="grid gap-3 sm:grid-cols-3">
        <Tile label="ঢুকেছে / Money in" value={report.income} tone="in" sub={`${report.incomeByMethod.reduce((s, r) => s + r.count, 0)} payments`} />
        <Tile
          label="খরচ / Money out"
          value={report.totalOut}
          tone="out"
          sub={`Expenses ${money(report.expenses)}${report.refunds > 0 ? ` · Refunds ${money(report.refunds)}` : ""}`}
        />
        <Tile label="বাকি / Net" value={report.net} tone="net" sub={report.net >= 0 ? "In minus out" : "More went out than came in"} />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card>
          <CardContent className="flex items-center justify-between p-4 text-sm">
            <span className="text-muted-foreground">Fixed costs</span>
            <span className="font-medium tabular-nums">{money(report.fixedExpenses)}</span>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4 text-sm">
            <span className="text-muted-foreground">Variable costs (incl. purchases, courier, ads)</span>
            <span className="font-medium tabular-nums">{money(report.variableExpenses)}</span>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Breakdown title="Money in — by method" rows={report.incomeByMethod} total={report.income} empty="No payments in this range" />
        <Breakdown title="Money in — by wallet" rows={report.incomeByWallet} total={report.income} empty="No payments in this range" />
        <Breakdown title="Expenses — by category" rows={report.expenseByCategory} total={report.expenses} empty="No expenses in this range" />
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Day by day</CardTitle>
          <CardDescription>Only days with money in or out.</CardDescription>
        </CardHeader>
        <CardContent>
          {report.days.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">Nothing in this range</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead className="text-right">In</TableHead>
                    <TableHead className="text-right">Out</TableHead>
                    <TableHead className="text-right">Net</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.days.map((d) => (
                    <TableRow key={d.date}>
                      <TableCell className="whitespace-nowrap">{formatDate(d.date)}</TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-700 dark:text-emerald-400">
                        {d.income ? money(d.income) : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-rose-700 dark:text-rose-400">
                        {d.out ? money(d.out) : "—"}
                      </TableCell>
                      <TableCell className={cn("text-right font-medium tabular-nums", d.net < 0 && "text-rose-700 dark:text-rose-400")}>
                        {money(d.net)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
