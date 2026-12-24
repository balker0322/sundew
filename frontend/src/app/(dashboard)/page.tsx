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
import { buildCategoryTree, expenseEntries, incomeEntries } from "@/lib/expenseReport";
import type {
  AnalyticsOverview,
  BudgetRecord,
  CashFlowBucket,
  LocationRecord,
  NetWorthPoint,
  EntryRecord,
} from "@/lib/types";
import { cn, formatDate, formatMoney, formatPercent, formatSignedMoney } from "@/lib/utils";

const SMALL_BALANCE_THRESHOLD = 0.1;

const signedPercent = (value: number): string => `${value >= 0 ? "+" : "-"}${formatPercent(Math.abs(value))}`;

export default function OverviewPage(): JSX.Element {
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [cashflow, setCashflow] = useState<CashFlowBucket[]>([]);
  const [networth, setNetworth] = useState<NetWorthPoint[]>([]);
  const [entries, setEntries] = useState<EntryRecord[]>([]);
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
      const [overviewData, cashflowData, networthData, entryData, locationData, budgetData] =
        await Promise.all([
          api.overview(),
          api.cashflowSeries(),
          api.networthSeries(),
          api.listEntries(),
          api.listLocations(),
          api.listBudgets(),
        ]);
      setOverview(overviewData);
      setCashflow(cashflowData.buckets);
      setNetworth(networthData.points);
      setEntries(entryData);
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

  const rangeExpenseEntries = useMemo(
    () => expenseEntries(entries, locationMap, windowStart, windowEnd),
    [entries, locationMap, windowStart, windowEnd],
  );
  const rangeIncomeEntries = useMemo(
    () => incomeEntries(entries, locationMap, windowStart, windowEnd),
    [entries, locationMap, windowStart, windowEnd],
  );
  const expenseCategories = useMemo(
    () =>
      buildCategoryTree(rangeExpenseEntries, budgetMap, "source_budget").map((node) => ({
        id: node.budgetId,
        name: node.name,
        total: String(node.amount),
      })),
    [rangeExpenseEntries, budgetMap],
  );
  const incomeCategories = useMemo(
    () =>
      buildCategoryTree(rangeIncomeEntries, budgetMap, "destination_budget").map((node) => ({
        id: node.budgetId,
        name: node.name,
        total: String(node.amount),
      })),
    [rangeIncomeEntries, budgetMap],
  );

  if (loading && !overview) {
    return (
      <div className="flex justify-center py-24 text-ink-muted">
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

  const empty = overview.entry_count === 0 && locationRows.length === 0;
  const comparisonHint = hasComparison ? "vs previous period" : null;

  const incomeDelta = percentChange(currentTotals.income, previousTotals.income);
  const expenseDelta = percentChange(currentTotals.expense, previousTotals.expense);
  const netDelta = hasComparison ? currentTotals.net - previousTotals.net : null;
  const rateDelta = hasComparison ? currentTotals.savingsRate - previousTotals.savingsRate : null;

  const recent = entries.slice(0, 6);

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
    <div className="space-y-7">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[13px] font-medium text-dew-deep">Your money, gathered</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">Overview</h1>
          <p className="mt-2 text-sm text-ink-soft">
            {rangeCaption(range)} at a glance
            {overview.entry_count > 0 ? ` · ${overview.entry_count.toLocaleString()} movements recorded` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft">
            <span
              className={cn(
                "inline-flex h-2 w-2 rounded-full",
                overview.books_balanced ? "bg-up" : "bg-down",
              )}
            />
            Books {overview.books_balanced ? "balanced" : "out of balance"}
          </span>
          <RangeSelector value={range} onChange={setRange} />
          <Button variant="secondary" size="sm" loading={loading} onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </header>

      {error ? <ErrorBanner message={error} /> : null}

      {empty ? (
        <Card className="relative overflow-hidden p-7 sm:p-9">
          <div className="max-w-xl">
            <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-ink">
              A quiet patch of bog, ready for its first dew.
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-ink-soft">
              Your books are empty. Start by creating an account, then record a first movement.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/entries">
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
          </div>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-[1.45fr_1fr]">
            {/* Net worth feature panel */}
            <section className="relative flex min-h-[15rem] flex-col justify-between overflow-hidden rounded-3xl bg-side p-7 text-side-ink shadow-pool sm:p-8">
              <div className="pointer-events-none absolute inset-0 bg-dew-glow opacity-80" />
              <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full border border-side-ink/10" />
              <div className="pointer-events-none absolute -right-4 top-6 h-40 w-40 rounded-full border border-dew/20" />
              <div className="relative flex items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-side-soft">Net worth</p>
                  <p className="mt-2 font-display text-4xl font-semibold leading-none tracking-[-0.035em] tabular-nums sm:text-5xl">
                    {formatMoney(netWorth.latest)}
                  </p>
                </div>
                <span className="rounded-full bg-side-2/70 px-3 py-1 text-xs font-medium text-side-soft ring-1 ring-inset ring-side-line">
                  {rangeCaption(range)}
                </span>
              </div>
              <div className="relative mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                {netWorth.change !== 0 ? (
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums",
                      netWorth.change >= 0
                        ? "bg-[#5FC49B]/15 text-[#8FDEC0]"
                        : "bg-[#F08B6E]/15 text-[#F5A58D]",
                    )}
                  >
                    {formatSignedMoney(netWorth.change)}
                  </span>
                ) : null}
                <span className="text-side-soft">
                  {netWorth.change >= 0 ? "up" : "down"} over {rangeCaption(range).toLowerCase()}
                </span>
                {hasIlliquid ? (
                  <span className="w-full text-xs text-side-soft sm:ml-auto sm:w-auto sm:text-right">
                    Available{" "}
                    <span className="font-medium tabular-nums text-side-ink">{formatMoney(available)}</span>
                    <span className="mx-1.5 opacity-40">·</span>
                    {formatMoney(Math.abs(illiquidAmount))} not liquid
                  </span>
                ) : null}
              </div>
            </section>

            <div className="grid grid-cols-2 gap-3 sm:gap-4">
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
                delta={
                  rateDelta !== null
                    ? `${rateDelta >= 0 ? "+" : "-"}${formatPercent(Math.abs(rateDelta))}`
                    : null
                }
                deltaTone={(rateDelta ?? 0) >= 0 ? "positive" : "negative"}
                hint={comparisonHint}
              />
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <ChartCard
              className="lg:col-span-2"
              title="Cash flow"
              subtitle={`${rangeCaption(range)} · income, expenses and net`}
            >
              <CashFlowChart buckets={windowBuckets} />
            </ChartCard>
            <ChartCard
              title="Expenses by budget"
              subtitle={rangeCaption(range)}
              action={
                <Link
                  href="/reports/expenses"
                  className="shrink-0 text-xs font-medium text-brand transition hover:text-brand-hover"
                >
                  Full report
                </Link>
              }
            >
              <CategoryDonut data={expenseCategories} emptyLabel="No expenses recorded." />
            </ChartCard>
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <ChartCard
              className="lg:col-span-2"
              title="Net worth trend"
              subtitle="Internal accounts, month end"
            >
              <NetWorthChart points={netWorth.points} />
            </ChartCard>
            <ChartCard title="Income by budget" subtitle={rangeCaption(range)}>
              <CategoryDonut data={incomeCategories} emptyLabel="No income recorded." />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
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
                  href="/entries"
                  className="text-xs font-medium text-brand transition hover:text-brand-hover"
                >
                  View all
                </Link>
              }
            />
            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-muted">No movements yet.</p>
            ) : (
              <ul className="divide-y divide-line">
                {recent.map((entry) => {
                  const source = locationMap.get(entry.source_location);
                  const destination = locationMap.get(entry.destination_location);
                  const isIncome = source?.type === "income";
                  const isExpense = destination?.type === "expense";
                  const amount = Math.abs(Number(entry.base_amount ?? entry.amount)) || 0;
                  return (
                    <li key={entry.id} className="flex items-center justify-between gap-3 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                            isIncome
                              ? "bg-up-soft text-up"
                              : isExpense
                                ? "bg-down-soft text-down"
                                : "bg-surface-2 text-ink-soft",
                          )}
                        >
                          {(entry.description || "M").charAt(0).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">
                            {entry.description || "Movement"}
                          </p>
                          <p className="truncate text-xs text-ink-muted">
                            {formatDate(entry.transaction_date)}
                            {source ? ` · ${source.name}` : ""}
                            {destination ? ` → ${destination.name}` : ""}
                          </p>
                        </div>
                      </div>
                      <span
                        className={cn(
                          "shrink-0 text-sm font-semibold tabular-nums",
                          isIncome
                            ? "text-up"
                            : isExpense
                              ? "text-down"
                              : "text-ink-soft",
                        )}
                      >
                        {isIncome
                          ? formatSignedMoney(amount)
                          : isExpense
                            ? formatSignedMoney(-amount)
                            : formatMoney(amount)}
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
