"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CashFlowChart } from "@/components/charts/CashFlowChart";
import { CategoryDonut } from "@/components/charts/CategoryDonut";
import { ChartCard } from "@/components/charts/ChartCard";
import { NetWorthChart } from "@/components/charts/NetWorthChart";
import { RankedBars, type RankedBarEntry } from "@/components/charts/RankedBars";
import { MetricCard } from "@/components/dashboard/MetricCard";
import { RangeSelector } from "@/components/dashboard/RangeSelector";
import { SmallBalanceToggle } from "@/components/dashboard/SmallBalanceToggle";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner } from "@/components/ui/field";
import { api } from "@/lib/api";
import {
  netWorthSummary,
  percentChange,
  periodBounds,
  previousWindow,
  rangeCaption,
  sliceByRange,
  totalsFor,
  type DashboardRange,
} from "@/lib/dashboard";
import { buildCategoryTree, expenseTransactions, incomeTransactions } from "@/lib/expenseReport";
import type {
  AnalyticsOverview,
  BudgetRecord,
  CashFlowBucket,
  LocationRecord,
  NetWorthPoint,
  TransactionRecord,
} from "@/lib/types";
import { cn, formatDate, formatMoney, formatPercent, formatSignedMoney } from "@/lib/utils";

const SMALL_BALANCE_THRESHOLD = 0.1;

const signedPercent = (value: number): string => `${value >= 0 ? "+" : "-"}${formatPercent(Math.abs(value))}`;

export default function OverviewPage(): JSX.Element {
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [cashflow, setCashflow] = useState<CashFlowBucket[]>([]);
  const [networth, setNetworth] = useState<NetWorthPoint[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [range, setRange] = useState<DashboardRange>("12m");
  const [showSmallAccounts, setShowSmallAccounts] = useState(false);
  const [showSmallBudgets, setShowSmallBudgets] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [overviewData, cashflowData, networthData, transactionData, locationData, budgetData] =
        await Promise.all([
          api.overview(),
          api.cashflowSeries(),
          api.networthSeries(),
          api.listTransactions(),
          api.listLocations(),
          api.listBudgets(),
        ]);
      setOverview(overviewData);
      setCashflow(cashflowData.buckets);
      setNetworth(networthData.points);
      setTransactions(transactionData);
      setLocations(locationData);
      setBudgets(budgetData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load analytics");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const locationMap = useMemo(
    () => new Map(locations.map((location) => [location.id, location])),
    [locations],
  );

  const { locationRows, budgetRows } = useMemo(() => {
    const byLocation = new Map<string, RankedBarEntry>();
    for (const cell of overview?.cells ?? []) {
      if (!cell.tracked) continue;
      const current = byLocation.get(cell.location_id) ?? {
        id: cell.location_id,
        name: cell.location_name,
        amount: 0,
      };
      current.amount += Number(cell.amount) || 0;
      byLocation.set(cell.location_id, current);
    }
    const locationRows = [...byLocation.values()].sort((a, b) => b.amount - a.amount);

    const budgetRows: RankedBarEntry[] = (overview?.budgets ?? []).map((budget) => ({
      id: budget.id,
      name: budget.name,
      amount: Number(budget.total) || 0,
    }));
    return { locationRows, budgetRows };
  }, [overview]);

  const windowBuckets = useMemo(() => sliceByRange(cashflow, range), [cashflow, range]);
  const previousBuckets = useMemo(() => previousWindow(cashflow, range), [cashflow, range]);
  const currentTotals = useMemo(() => totalsFor(windowBuckets), [windowBuckets]);
  const previousTotals = useMemo(() => totalsFor(previousBuckets), [previousBuckets]);
  const hasComparison = previousBuckets.length > 0;
  const netWorth = useMemo(() => netWorthSummary(networth, range), [networth, range]);

  const budgetMap = useMemo(() => new Map(budgets.map((budget) => [budget.id, budget])), [budgets]);
  const windowBounds = periodBounds(windowBuckets);
  const windowStart = windowBounds?.start;
  const windowEnd = windowBounds?.end;

  const rangeExpenseTransactions = useMemo(
    () => expenseTransactions(transactions, locationMap, windowStart, windowEnd),
    [transactions, locationMap, windowStart, windowEnd],
  );
  const rangeIncomeTransactions = useMemo(
    () => incomeTransactions(transactions, locationMap, windowStart, windowEnd),
    [transactions, locationMap, windowStart, windowEnd],
  );
  const expenseCategories = useMemo(
    () =>
      buildCategoryTree(rangeExpenseTransactions, budgetMap, "source_budget").map((node) => ({
        id: node.budgetId,
        name: node.name,
        total: String(node.amount),
      })),
    [rangeExpenseTransactions, budgetMap],
  );
  const incomeCategories = useMemo(
    () =>
      buildCategoryTree(rangeIncomeTransactions, budgetMap, "destination_budget").map((node) => ({
        id: node.budgetId,
        name: node.name,
        total: String(node.amount),
      })),
    [rangeIncomeTransactions, budgetMap],
  );

  if (loading && !overview) {
    return (
      <div className="flex justify-center py-24 text-slate-400 dark:text-slate-500">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  if (error && !overview) {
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
  const comparisonHint = hasComparison ? "vs previous period" : null;

  const incomeDelta = percentChange(currentTotals.income, previousTotals.income);
  const expenseDelta = percentChange(currentTotals.expense, previousTotals.expense);
  const netDelta = hasComparison ? currentTotals.net - previousTotals.net : null;
  const rateDelta = hasComparison ? currentTotals.savingsRate - previousTotals.savingsRate : null;

  const recent = transactions.slice(0, 6);

  const available = Number(overview.available) || 0;
  const illiquidAmount = Number(overview.illiquid) || 0;
  const hasIlliquid = Math.abs(illiquidAmount) >= 0.005;

  const isSmall = (entry: RankedBarEntry) => Math.abs(entry.amount) < SMALL_BALANCE_THRESHOLD;
  const visibleLocationRows = showSmallAccounts ? locationRows : locationRows.filter((entry) => !isSmall(entry));
  const visibleBudgetRows = showSmallBudgets ? budgetRows : budgetRows.filter((entry) => !isSmall(entry));
  const locationEmptyLabel =
    !showSmallAccounts && locationRows.length > 0 && visibleLocationRows.length === 0
      ? "All balances are under 0.10 — show small balances to display them."
      : "No tracked balances yet.";
  const budgetEmptyLabel =
    !showSmallBudgets && budgetRows.length > 0 && visibleBudgetRows.length === 0
      ? "All balances are under 0.10 — show small balances to display them."
      : "No budgets yet.";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Overview</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Personal finance insights</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
            <span
              className={cn(
                "inline-flex h-2 w-2 rounded-full",
                overview.books_balanced ? "bg-emerald-500" : "bg-rose-500",
              )}
            />
            Books {overview.books_balanced ? "balanced" : "out of balance"}
          </span>
          <RangeSelector value={range} onChange={setRange} />
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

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
      ) : (
        <>
          <div className={cn("grid grid-cols-2 gap-4 md:grid-cols-3", hasIlliquid ? "xl:grid-cols-6" : "xl:grid-cols-5")}>
            <MetricCard
              label="Net worth"
              value={formatMoney(netWorth.latest)}
              delta={netWorth.change !== 0 ? formatSignedMoney(netWorth.change) : null}
              deltaTone={netWorth.change >= 0 ? "positive" : "negative"}
              hint={rangeCaption(range).toLowerCase()}
            />
            {hasIlliquid ? (
              <MetricCard
                label="Available"
                value={formatMoney(available)}
                tone={available >= 0 ? "default" : "negative"}
                hint={`${formatMoney(Math.abs(illiquidAmount))} not liquid`}
              />
            ) : null}
            <MetricCard
              label="Income"
              value={formatMoney(currentTotals.income)}
              tone="positive"
              delta={incomeDelta !== null ? signedPercent(incomeDelta) : null}
              deltaTone={(incomeDelta ?? 0) >= 0 ? "positive" : "negative"}
              hint={comparisonHint}
            />
            <MetricCard
              label="Expenses"
              value={formatMoney(currentTotals.expense)}
              tone="negative"
              delta={expenseDelta !== null ? signedPercent(expenseDelta) : null}
              deltaTone={(expenseDelta ?? 0) <= 0 ? "positive" : "negative"}
              hint={comparisonHint}
            />
            <MetricCard
              label="Net savings"
              value={formatMoney(currentTotals.net)}
              tone={currentTotals.net >= 0 ? "positive" : "negative"}
              delta={netDelta !== null ? formatSignedMoney(netDelta) : null}
              deltaTone={(netDelta ?? 0) >= 0 ? "positive" : "negative"}
              hint={comparisonHint}
            />
            <MetricCard
              label="Savings rate"
              value={formatPercent(currentTotals.savingsRate)}
              tone={currentTotals.savingsRate >= 0 ? "positive" : "negative"}
              delta={rateDelta !== null ? `${rateDelta >= 0 ? "+" : "-"}${formatPercent(Math.abs(rateDelta))}` : null}
              deltaTone={(rateDelta ?? 0) >= 0 ? "positive" : "negative"}
              hint={comparisonHint}
            />
          </div>

          <ChartCard title="Cash flow" subtitle={`${rangeCaption(range)} · income, expenses and net`}>
            <CashFlowChart buckets={windowBuckets} />
          </ChartCard>

          <ChartCard title="Net worth trend" subtitle="Internal accounts, month end">
            <NetWorthChart points={netWorth.points} />
          </ChartCard>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <ChartCard
              title="Expenses by budget"
              subtitle={rangeCaption(range)}
              action={
                <Link
                  href="/reports/expenses"
                  className="shrink-0 text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
                >
                  Full report
                </Link>
              }
            >
              <CategoryDonut data={expenseCategories} emptyLabel="No expenses recorded." />
            </ChartCard>
            <ChartCard title="Income by budget" subtitle={rangeCaption(range)}>
              <CategoryDonut data={incomeCategories} emptyLabel="No income recorded." />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <ChartCard
              title="Accounts"
              subtitle="Current tracked balances"
              action={
                <SmallBalanceToggle
                  shown={showSmallAccounts}
                  onToggle={() => setShowSmallAccounts((current) => !current)}
                />
              }
            >
              <RankedBars data={visibleLocationRows} color="indigo" signed emptyLabel={locationEmptyLabel} />
            </ChartCard>
            <ChartCard
              title="Budget report"
              subtitle="Money per top-level budget"
              action={
                <SmallBalanceToggle
                  shown={showSmallBudgets}
                  onToggle={() => setShowSmallBudgets((current) => !current)}
                />
              }
            >
              <RankedBars data={visibleBudgetRows} color="indigo" signed emptyLabel={budgetEmptyLabel} />
            </ChartCard>
          </div>

          <Card>
            <CardHeader
              title="Recent movements"
              action={
                <Link
                  href="/transactions"
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
                >
                  View all
                </Link>
              }
            />
            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No movements yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {recent.map((transaction) => {
                  const source = locationMap.get(transaction.source_location);
                  const destination = locationMap.get(transaction.destination_location);
                  const isIncome = source?.type === "income";
                  const isExpense = destination?.type === "expense";
                  const amount = Math.abs(Number(transaction.base_amount ?? transaction.amount)) || 0;
                  return (
                    <li key={transaction.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                          {transaction.description || "Movement"}
                        </p>
                        <p className="truncate text-xs text-slate-400 dark:text-slate-500">
                          {formatDate(transaction.transaction_date)}
                          {source ? ` · ${source.name}` : ""}
                          {destination ? ` → ${destination.name}` : ""}
                        </p>
                      </div>
                      <span
                        className={cn(
                          "shrink-0 text-sm font-semibold tabular-nums",
                          isIncome
                            ? "text-emerald-600 dark:text-emerald-400"
                            : isExpense
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-600 dark:text-slate-300",
                        )}
                      >
                        {isIncome ? formatSignedMoney(amount) : isExpense ? formatSignedMoney(-amount) : formatMoney(amount)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
