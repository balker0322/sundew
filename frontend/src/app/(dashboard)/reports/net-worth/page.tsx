"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BalanceSheetChart } from "@/components/charts/BalanceSheetChart";
import { ChartCard } from "@/components/charts/ChartCard";
import { RollingTrendChart } from "@/components/charts/RollingTrendChart";
import { MetricCard } from "@/components/dashboard/MetricCard";
import { RangeSelector } from "@/components/dashboard/RangeSelector";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner, Select } from "@/components/ui/field";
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
import { buildCategoryTree, expenseTransactions } from "@/lib/expenseReport";
import { averageOfLast, budgetExpenseTrend, cashFlowTrend, monthlyExpenseByBudget, orderBudgetOptions, rollingValuePoints, runwayMonths } from "@/lib/networthReport";
import type {
  AnalyticsOverview,
  BudgetRecord,
  CashFlowBucket,
  LocationRecord,
  NetWorthPoint,
  TransactionRecord,
} from "@/lib/types";
import { cn, formatMoney, formatMonthLabel, formatPercent, formatSignedMoney } from "@/lib/utils";

const signedPercent = (value: number): string => `${value >= 0 ? "+" : "-"}${formatPercent(Math.abs(value))}`;

function formatRunway(months: number | null): string {
  if (months === null) return "—";
  if (months <= 0) return "0 days";
  if (months < 1) return `${Math.round(months * 30.44)} days`;
  if (months < 24) return `${months.toFixed(1)} mo`;
  return `${(months / 12).toFixed(1)} yrs`;
}

export default function NetWorthReportPage(): JSX.Element {
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [cashflow, setCashflow] = useState<CashFlowBucket[]>([]);
  const [networth, setNetworth] = useState<NetWorthPoint[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [range, setRange] = useState<DashboardRange>("12m");
  const [budgetFilter, setBudgetFilter] = useState<string>("all");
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
      setError(err instanceof Error ? err.message : "Failed to load the net worth report");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const locationById = useMemo(() => new Map(locations.map((location) => [location.id, location])), [locations]);
  const budgetById = useMemo(() => new Map(budgets.map((budget) => [budget.id, budget])), [budgets]);

  const windowBuckets = useMemo(() => sliceByRange(cashflow, range), [cashflow, range]);
  const previousBuckets = useMemo(() => previousWindow(cashflow, range), [cashflow, range]);
  const currentTotals = useMemo(() => totalsFor(windowBuckets), [windowBuckets]);
  const previousTotals = useMemo(() => totalsFor(previousBuckets), [previousBuckets]);
  const hasComparison = previousBuckets.length > 0;
  const netWorth = useMemo(() => netWorthSummary(networth, range), [networth, range]);
  const points = useMemo(() => sliceByRange(networth, range), [networth, range]);
  const trend = useMemo(() => cashFlowTrend(cashflow, 12), [cashflow]);
  const windowTrend = useMemo(() => sliceByRange(trend, range), [trend, range]);

  const incomePoints = useMemo(
    () => windowTrend.map((point) => ({ label: formatMonthLabel(point.period), value: point.income, average: point.incomeAvg })),
    [windowTrend],
  );
  const expenseIndex = useMemo(
    () => monthlyExpenseByBudget(transactions, locationById, budgetById),
    [transactions, locationById, budgetById],
  );
  const topLevelBudgets = useMemo(
    () => budgets.filter((budget) => !budget.parent || !budgetById.has(budget.parent)),
    [budgets, budgetById],
  );
  const budgetOptions = useMemo(
    () => orderBudgetOptions(topLevelBudgets, expenseIndex.byBudget, windowBuckets.map((bucket) => bucket.period)),
    [topLevelBudgets, expenseIndex, windowBuckets],
  );
  const expenseTrend = useMemo(() => {
    const periods = cashflow.map((bucket) => bucket.period);
    const amounts = budgetFilter === "all" ? expenseIndex.total : expenseIndex.byBudget.get(budgetFilter);
    const values = periods.map((period) => amounts?.get(period) ?? 0);
    return rollingValuePoints(periods, values, 12);
  }, [cashflow, expenseIndex, budgetFilter]);
  const expensePoints = useMemo(
    () =>
      sliceByRange(expenseTrend, range).map((point) => ({
        label: formatMonthLabel(point.period),
        value: point.value,
        average: point.average,
      })),
    [expenseTrend, range],
  );
  const selectedBudgetName = budgetFilter === "all" ? null : budgetById.get(budgetFilter)?.name ?? null;
  const savingsRatePoints = useMemo(
    () =>
      windowTrend.map((point) => ({
        label: formatMonthLabel(point.period),
        value: point.savingsRate,
        average: point.savingsRateAvg,
      })),
    [windowTrend],
  );

  const budgetRows = useMemo(() => {
    const bounds = periodBounds(windowBuckets);
    const previousBounds = periodBounds(previousBuckets);
    const currentExpenses = expenseTransactions(transactions, locationById, bounds?.start, bounds?.end);
    const previousExpenses = expenseTransactions(transactions, locationById, previousBounds?.start, previousBounds?.end);
    return budgetExpenseTrend(
      buildCategoryTree(currentExpenses, budgetById, "source_budget"),
      buildCategoryTree(previousExpenses, budgetById, "source_budget"),
      windowBuckets.length,
      previousBuckets.length,
    );
  }, [transactions, locationById, budgetById, windowBuckets, previousBuckets]);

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

  const netWorthNow = Number(overview.net_worth) || 0;
  const assets = Number(overview.assets) || 0;
  const liabilities = Number(overview.liabilities) || 0;
  const available = Number(overview.available) || 0;
  const illiquid = Number(overview.illiquid) || 0;

  const monthlyExpense12 = averageOfLast(
    cashflow.map((bucket) => Number(bucket.expense) || 0),
    12,
  );
  const monthlyIncome12 = averageOfLast(
    cashflow.map((bucket) => Number(bucket.income) || 0),
    12,
  );
  const runway = runwayMonths(available, monthlyExpense12);
  const monthlyBurn = monthlyExpense12 - monthlyIncome12;
  const burnRunway = monthlyBurn > 0 ? runwayMonths(available, monthlyBurn) : null;
  const liquidityRatio = assets > 0 ? (available / assets) * 100 : null;

  const months = windowBuckets.length || 1;
  const previousMonths = previousBuckets.length || 1;
  const incomeDelta = percentChange(currentTotals.income, previousTotals.income);
  const expenseDelta = percentChange(currentTotals.expense, previousTotals.expense);
  const avgIncome = currentTotals.income / months;
  const avgExpense = currentTotals.expense / months;
  const previousAvgIncome = previousTotals.income / previousMonths;
  const previousAvgExpense = previousTotals.expense / previousMonths;
  const avgIncomeDelta = hasComparison ? percentChange(avgIncome, previousAvgIncome) : null;
  const avgExpenseDelta = hasComparison ? percentChange(avgExpense, previousAvgExpense) : null;
  const rateDelta = hasComparison ? currentTotals.savingsRate - previousTotals.savingsRate : null;
  const comparisonHint = hasComparison ? "vs previous period" : null;

  const empty = overview.transaction_count === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Net worth</h1>
            <Link
              href="/"
              className="text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
            >
              Back to overview
            </Link>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Position, cash-flow trends and how long your money lasts
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <RangeSelector value={range} onChange={setRange} />
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </div>

      <ErrorBanner message={error} />

      {empty ? (
        <Card>
          <p className="py-10 text-center text-sm text-slate-400 dark:text-slate-500">
            No data yet. Record some movements to build your balance sheet.
          </p>
        </Card>
      ) : (
        <>
          <section className="space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Position</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Assets are positive internal balances, liabilities negative ones; available is the liquid
                subset.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
              <MetricCard
                label="Net worth"
                value={formatMoney(netWorth.latest || netWorthNow)}
                tone={netWorth.latest >= 0 ? "default" : "negative"}
                delta={netWorth.change !== 0 ? formatSignedMoney(netWorth.change) : null}
                deltaTone={netWorth.change >= 0 ? "positive" : "negative"}
                hint={rangeCaption(range).toLowerCase()}
              />
              <MetricCard
                label="Assets"
                value={formatMoney(assets)}
                tone="positive"
                hint={liquidityRatio !== null ? `${formatPercent(liquidityRatio)} liquid` : undefined}
              />
              <MetricCard
                label="Liabilities"
                value={formatMoney(liabilities)}
                tone={liabilities > 0 ? "negative" : "default"}
                hint={assets > 0 ? `${formatPercent((liabilities / assets) * 100)} of assets` : undefined}
              />
              <MetricCard
                label="Available"
                value={formatMoney(available)}
                tone={available >= 0 ? "default" : "negative"}
                hint="Spendable liquid cash"
              />
              <MetricCard
                label="Illiquid"
                value={formatMoney(illiquid)}
                tone={illiquid >= 0 ? "default" : "negative"}
                hint="Locked savings & debts"
              />
            </div>
          </section>

          <ChartCard title="Balance sheet" subtitle={`${rangeCaption(range)} · assets, liabilities and net worth`}>
            <BalanceSheetChart points={points} />
          </ChartCard>

          <section className="space-y-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Cash flow</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {rangeCaption(range)} · income, spending, what you keep and how long it lasts
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
              <MetricCard
                label="Income"
                value={formatMoney(currentTotals.income)}
                tone="positive"
                delta={incomeDelta !== null ? signedPercent(incomeDelta) : null}
                deltaTone={(incomeDelta ?? 0) >= 0 ? "positive" : "negative"}
                hint={comparisonHint}
              />
              <MetricCard
                label="Avg / month income"
                value={formatMoney(avgIncome)}
                delta={avgIncomeDelta !== null ? signedPercent(avgIncomeDelta) : null}
                deltaTone={(avgIncomeDelta ?? 0) >= 0 ? "positive" : "negative"}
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
                label="Avg / month expense"
                value={formatMoney(avgExpense)}
                delta={avgExpenseDelta !== null ? signedPercent(avgExpenseDelta) : null}
                deltaTone={(avgExpenseDelta ?? 0) <= 0 ? "positive" : "negative"}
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
              <MetricCard
                label="Runway"
                value={formatRunway(runway)}
                tone={runway !== null && runway >= 6 ? "positive" : runway === null ? "default" : "negative"}
                hint={
                  monthlyExpense12 > 0
                    ? `At ${formatMoney(monthlyExpense12)}/mo (12-mo avg)`
                    : "No average spending yet"
                }
              />
            </div>
          </section>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <ChartCard title="Income trend" subtitle={`Bars are monthly, dashed line is the 12-month average`}>
              <RollingTrendChart
                points={incomePoints}
                color="#10b981"
                valueName="Income"
                averageName="12-mo avg"
              />
            </ChartCard>
            <ChartCard
              title="Expense trend"
              subtitle={`${selectedBudgetName ?? "All budgets"} · bars are monthly, dashed line is the 12-month average`}
              action={
                <Select
                  value={budgetFilter}
                  onChange={(event) => setBudgetFilter(event.target.value)}
                  aria-label="Filter expense trend by budget"
                  className="w-40"
                >
                  <option value="all">All budgets</option>
                  {budgetOptions.significant.map((option) => (
                    <option key={option.budgetId} value={option.budgetId}>
                      {option.name}
                    </option>
                  ))}
                  {budgetOptions.small.length > 0 && budgetOptions.significant.length > 0 ? (
                    <option value="__small__" disabled>
                      — Small amounts —
                    </option>
                  ) : null}
                  {budgetOptions.small.map((option) => (
                    <option key={option.budgetId} value={option.budgetId}>
                      {option.name}
                    </option>
                  ))}
                </Select>
              }
            >
              <RollingTrendChart
                points={expensePoints}
                color="#f43f5e"
                valueName="Expenses"
                averageName="12-mo avg"
              />
            </ChartCard>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <ChartCard title="Savings rate trend" subtitle="Monthly rate vs the 12-month average">
              <RollingTrendChart
                points={savingsRatePoints}
                color="#6366f1"
                valueName="Savings rate"
                averageName="12-mo avg"
                as="line"
                percent
              />
            </ChartCard>
            <ChartCard title="Runway" subtitle="How long available cash covers spending">
              <div className="space-y-4 py-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    At average spending
                  </p>
                  <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatRunway(runway)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {formatMoney(available)} available ÷ {formatMoney(monthlyExpense12)}/mo ·{" "}
                    {formatMoney(monthlyIncome12)}/mo income
                  </p>
                </div>
                <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Net burn runway
                  </p>
                  <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {monthlyBurn > 0 ? formatRunway(burnRunway) : "Surplus"}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {monthlyBurn > 0
                      ? `If income stops: ${formatMoney(monthlyBurn)}/mo net burn`
                      : `Income covers spending by ${formatMoney(-monthlyBurn)}/mo`}
                  </p>
                </div>
              </div>
            </ChartCard>
          </div>

          <Card className="p-0">
            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Spending by budget</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {rangeCaption(range)} · per-month average and change vs the previous period
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800 dark:text-slate-500">
                    <th className="px-5 py-3 font-medium">Budget</th>
                    <th className="px-5 py-3 text-right font-medium">Amount</th>
                    <th className="px-5 py-3 text-right font-medium">Share</th>
                    <th className="px-5 py-3 text-right font-medium">Txns</th>
                    <th className="px-5 py-3 text-right font-medium">Avg / month</th>
                    <th className="px-5 py-3 text-right font-medium">Prev avg</th>
                    <th className="px-5 py-3 text-right font-medium">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {budgetRows.map((row) => (
                    <tr key={row.budgetId} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <td className="px-5 py-3 font-medium text-slate-800 dark:text-slate-200">{row.name}</td>
                      <td className="whitespace-nowrap px-5 py-3 text-right font-medium tabular-nums text-slate-800 dark:text-slate-100">
                        {formatMoney(row.amount)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {formatPercent(row.share)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {row.count}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {formatMoney(row.avgPerMonth)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                        {row.previousAvgPerMonth !== null ? formatMoney(row.previousAvgPerMonth) : "—"}
                      </td>
                      <td
                        className={cn(
                          "whitespace-nowrap px-5 py-3 text-right font-medium tabular-nums",
                          row.delta === null
                            ? "text-slate-400 dark:text-slate-500"
                            : row.delta <= 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400",
                        )}
                      >
                        {row.delta !== null ? signedPercent(row.delta) : "—"}
                      </td>
                    </tr>
                  ))}
                  {budgetRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-8 text-center text-sm text-slate-400 dark:text-slate-500">
                        No spending recorded in this period.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
