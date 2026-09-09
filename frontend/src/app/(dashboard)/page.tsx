"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { AnalyticsOverview } from "@/lib/types";
import { cn, formatMoney } from "@/lib/utils";

interface AmountRow {
  id: string;
  name: string;
  amount: number;
}

const toNumber = (value: string): number => Number.parseFloat(value) || 0;

const SMALL_BALANCE_THRESHOLD = 0.1;

function AmountList({ entries, showSmall }: { entries: AmountRow[]; showSmall: boolean }): JSX.Element {
  if (entries.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">Nothing tracked yet.</p>;
  }
  const visible = showSmall ? entries : entries.filter((entry) => Math.abs(entry.amount) >= SMALL_BALANCE_THRESHOLD);
  if (visible.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">
        Every balance is under 0.10 — toggle “Show small balances” to display them.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {visible.map((entry) => (
        <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5">
          <span className="truncate font-medium text-slate-800 dark:text-slate-200">{entry.name}</span>
          <span
            className={cn(
              "shrink-0 tabular-nums font-semibold",
              entry.amount < 0
                ? "text-rose-600 dark:text-rose-400"
                : "text-slate-900 dark:text-slate-100",
            )}
          >
            {formatMoney(entry.amount)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function OverviewPage(): JSX.Element {
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showSmall, setShowSmall] = useState(false);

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

  const { locationRows, budgetRows } = useMemo(() => {
    const locationMap = new Map<string, AmountRow>();
    for (const cell of overview?.cells ?? []) {
      if (!cell.tracked) continue;
      const current = locationMap.get(cell.location_id) ?? {
        id: cell.location_id,
        name: cell.location_name,
        amount: 0,
      };
      current.amount += toNumber(cell.amount);
      locationMap.set(cell.location_id, current);
    }
    const locationRows = [...locationMap.values()].sort((a, b) => b.amount - a.amount);

    const budgetRows: AmountRow[] = (overview?.budgets ?? []).map((budget) => ({
      id: budget.id,
      name: budget.name,
      amount: toNumber(budget.total),
    }));
    return { locationRows, budgetRows };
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

  const empty = overview.transaction_count === 0 && locationRows.length === 0;

  const statCards = [
    { label: "Net-Worth", value: overview.tracked_total, tone: "text-slate-900 dark:text-slate-100" },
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
                overview.books_balanced ? "bg-emerald-500" : "bg-rose-500",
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

      {!empty ? (
        <Card>
          <CardHeader
            title="Balances"
            action={
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setShowSmall((current) => !current)}
                  aria-pressed={showSmall}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs font-medium transition",
                    showSmall
                      ? "border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/40 dark:bg-indigo-500/10 dark:text-indigo-300"
                      : "border-slate-200 text-slate-500 hover:border-slate-300 hover:text-slate-700 dark:border-slate-700 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-slate-200",
                  )}
                >
                  {showSmall ? "Hide small balances" : "Show small balances"}
                </button>
                <span className="text-xs text-slate-400 dark:text-slate-500">
                  {formatMoney(overview.tracked_total)}
                </span>
              </div>
            }
          />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Amount per location
              </h3>
              <AmountList entries={locationRows} showSmall={showSmall} />
            </section>
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Amount per budget
              </h3>
              <AmountList entries={budgetRows} showSmall={showSmall} />
            </section>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
