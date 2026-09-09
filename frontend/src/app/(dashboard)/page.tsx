"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner } from "@/components/ui/field";
import { BudgetBars } from "@/components/charts/BudgetBars";
import { api } from "@/lib/api";
import type { AnalyticsOverview, LedgerCell, LocationType } from "@/lib/types";
import { cn, formatMoney } from "@/lib/utils";

const typeStyles: Record<LocationType, string> = {
  internal: "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400",
  income: "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  expense: "bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300",
};

interface RowCell {
  cells: Record<string, string>;
  total: number;
}

const toNumber = (value: string): number => Number.parseFloat(value) || 0;

export default function OverviewPage(): JSX.Element {
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOverview(await api.overview());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const { mainRows, offRows } = useMemo(() => {
    const cells = overview?.cells ?? [];
    const tracked = cells.filter((cell) => cell.tracked);
    const off = cells.filter((cell) => !cell.tracked);

    const rowMap = new Map<string, RowCell>();
    for (const cell of tracked) {
      const row = rowMap.get(cell.location_id) ?? { cells: {}, total: 0 };
      row.cells[cell.budget_id] = cell.amount;
      row.total += toNumber(cell.amount);
      rowMap.set(cell.location_id, row);
    }
    const mainRows = tracked
      .filter((cell, index, all) => all.findIndex((entry) => entry.location_id === cell.location_id) === index)
      .map((cell) => ({ location: cell, row: rowMap.get(cell.location_id) as RowCell }))
      .sort((a, b) => b.row.total - a.row.total);

    const offMap = new Map<string, { location: LedgerCell; total: number }>();
    for (const cell of off) {
      const entry = offMap.get(cell.location_id) ?? { location: cell, total: 0 };
      entry.total += toNumber(cell.amount);
      offMap.set(cell.location_id, entry);
    }
    const offRows = [...offMap.values()].sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
    return { mainRows, offRows };
  }, [overview]);

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-slate-400 dark:text-slate-500">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-lg space-y-3 py-12">
        <ErrorBanner message={error} />
        <Button variant="secondary" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }

  if (!overview) return <></>;

  const budgets = overview.budgets;
  const empty = overview.transaction_count === 0 && mainRows.length === 0;

  const statCards = [
    { label: "Tracked", value: overview.tracked_total, tone: "text-slate-900 dark:text-slate-100" },
    { label: "Income", value: overview.total_income, tone: "text-emerald-600 dark:text-emerald-400" },
    { label: "Expenses", value: overview.total_expense, tone: "text-rose-600 dark:text-rose-400" },
    { label: "Movements", value: String(overview.transaction_count), tone: "text-slate-900 dark:text-slate-100" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Overview</h1>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span
              className={cn(
                "inline-flex h-2 w-2 rounded-full",
                overview.books_balanced ? "bg-emerald-50 dark:bg-emerald-500/100" : "bg-rose-50 dark:bg-rose-500/100",
              )}
            />
            Books {overview.books_balanced ? "balanced" : "out of balance"}
          </span>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </div>

      {empty ? (
        <Card>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Your ledger is empty. Start by creating an account, then record a first movement.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link href="/transactions">
              <Button size="sm">Record a movement</Button>
            </Link>
            <Link href="/locations">
              <Button variant="secondary" size="sm">
                Manage locations
              </Button>
            </Link>
            <Link href="/budgets">
              <Button variant="secondary" size="sm">
                Manage budgets
              </Button>
            </Link>
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {statCards.map((card) => (
          <Card key={card.label} className="py-4">
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{card.label}</p>
            <p className={cn("mt-2 text-2xl font-bold tabular-nums", card.tone)}>{formatMoney(card.value)}</p>
          </Card>
        ))}
      </div>

      {mainRows.length > 0 ? (
        <Card>
          <CardHeader
            title="Slot view"
            action={
              <span className="text-xs text-slate-400 dark:text-slate-500">
                tracked {formatMoney(overview.tracked_total)} · off-books {formatMoney(overview.hidden_total)}
              </span>
            }
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">
                  <th className="py-2 pr-4 font-medium">Location</th>
                  {budgets.map((budget) => (
                    <th key={budget.id} className="px-3 py-2 text-right font-medium">
                      {budget.name}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {mainRows.map(({ location, row }) => (
                  <tr key={location.location_id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                    <td className="whitespace-nowrap py-2 pr-4 font-medium text-slate-800 dark:text-slate-200">
                      {location.location_name}
                    </td>
                    {budgets.map((budget) => (
                      <td key={budget.id} className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                        {row.cells[budget.id] ?? ""}
                      </td>
                    ))}
                    <td
                      className={cn(
                        "whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums",
                        row.total >= 0 ? "text-slate-900 dark:text-slate-100" : "text-rose-600 dark:text-rose-400",
                      )}
                    >
                      {formatMoney(row.total)}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 dark:border-slate-800 font-semibold text-slate-900 dark:text-slate-100">
                  <td className="py-2 pr-4">Total</td>
                  {budgets.map((budget) => (
                    <td key={budget.id} className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                      {formatMoney(budget.total)}
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                    {formatMoney(overview.tracked_total)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card>
          <CardHeader title="Slot view" />
          <p className="text-sm text-slate-400 dark:text-slate-500">No tracked money yet. Park value under an active internal account and active budget.</p>
        </Card>
      )}

      {offRows.length > 0 ? (
        <Card>
          <CardHeader
            title="Off-books (excluded from summary)"
            action={<span className="text-xs text-slate-400 dark:text-slate-500">{formatMoney(overview.hidden_total)}</span>}
          />
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {offRows.map(({ location, total }) => (
              <li key={location.location_id} className="flex items-center justify-between py-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-600 dark:text-slate-400">{location.location_name}</span>
                  <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium capitalize", typeStyles[location.location_type])}>
                    {location.location_type}
                    {!location.location_active ? " · hidden" : ""}
                  </span>
                </div>
                <span className="tabular-nums font-medium text-slate-500 dark:text-slate-400">{formatMoney(total)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Income by budget" />
          <BudgetBars data={overview.income_by_budget} color="emerald" emptyLabel="No income recorded" />
        </Card>
        <Card>
          <CardHeader title="Expenses by budget" />
          <BudgetBars data={overview.expense_by_budget} color="rose" emptyLabel="No expenses recorded" />
        </Card>
      </div>
    </div>
  );
}
