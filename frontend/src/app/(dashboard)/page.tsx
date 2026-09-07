"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner } from "@/components/ui/field";
import { BudgetBars } from "@/components/charts/BudgetBars";
import { api } from "@/lib/api";
import type { AnalyticsOverview, LocationType } from "@/lib/types";
import { cn, formatMoney } from "@/lib/utils";

const typeStyles: Record<LocationType, string> = {
  internal: "bg-slate-100 text-slate-600",
  income: "bg-emerald-50 text-emerald-700",
  expense: "bg-rose-50 text-rose-700",
};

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

  const statCards = overview
    ? [
        { label: "Net worth", value: overview.net_worth, tone: "text-slate-900" },
        { label: "Income", value: overview.total_income, tone: "text-emerald-600" },
        { label: "Expenses", value: overview.total_expense, tone: "text-rose-600" },
        { label: "Movements", value: String(overview.transaction_count), tone: "text-slate-900" },
      ]
    : [];

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-slate-400">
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

  const empty = overview.transaction_count === 0 && overview.location_balances.length === 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-slate-900">Overview</h1>
        <Button variant="secondary" size="sm" onClick={() => void load()}>
          Refresh
        </Button>
      </div>

      {empty ? (
        <Card>
          <p className="text-sm text-slate-500">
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
            <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{card.label}</p>
            <p className={cn("mt-2 text-2xl font-bold tabular-nums", card.tone)}>
              {formatMoney(card.value)}
            </p>
          </Card>
        ))}
      </div>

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

      <Card>
        <CardHeader title="Account balances" action={<span className="text-xs text-slate-400">Real-time</span>} />
        {overview.location_balances.length === 0 ? (
          <p className="py-4 text-center text-sm text-slate-400">Create an internal location to start tracking balances.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {overview.location_balances.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between py-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-800">{entry.name}</span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-medium capitalize",
                      typeStyles[entry.type],
                    )}
                  >
                    {entry.type}
                  </span>
                </div>
                <span
                  className={cn(
                    "tabular-nums font-semibold",
                    Number.parseFloat(entry.balance) >= 0 ? "text-slate-900" : "text-rose-600",
                  )}
                >
                  {formatMoney(entry.balance)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
