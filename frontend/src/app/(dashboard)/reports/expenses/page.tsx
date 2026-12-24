"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChartCard } from "@/components/charts/ChartCard";
import { ExpenseTrendChart } from "@/components/charts/ExpenseTrendChart";
import { RankedBars } from "@/components/charts/RankedBars";
import { MetricCard } from "@/components/dashboard/MetricCard";
import { RangeSelector } from "@/components/dashboard/RangeSelector";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner } from "@/components/ui/field";
import { api } from "@/lib/api";
import {
  periodBounds,
  periodWeekCount,
  percentChange,
  previousWindow,
  rangeCaption,
  sliceByRange,
  type DashboardRange,
} from "@/lib/dashboard";
import {
  buildCategoryTree,
  buildExpenseByLocation,
  expenseEntries,
  flattenCategories,
  incomeEntries,
  summarize,
  topExpenses,
} from "@/lib/expenseReport";
import { paginateEntries, sortEntries } from "@/lib/entryList";
import type { BudgetRecord, CashFlowBucket, LocationRecord, EntryRecord } from "@/lib/types";
import { cn, formatDate, formatMoney, formatPercent, formatSignedMoney } from "@/lib/utils";

const PAGE_SIZE = 20;

const signedPercent = (value: number): string => `${value >= 0 ? "+" : "-"}${formatPercent(Math.abs(value))}`;

export default function ExpensesReportPage(): JSX.Element {
  const [entries, setEntries] = useState<EntryRecord[]>([]);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [cashflow, setCashflow] = useState<CashFlowBucket[]>([]);
  const [range, setRange] = useState<DashboardRange>("12m");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entryList, locationList, budgetList, cashflowData] = await Promise.all([
        api.listEntries(),
        api.listLocations(),
        api.listBudgets(),
        api.cashflowSeries(),
      ]);
      setEntries(entryList);
      setLocations(locationList);
      setBudgets(budgetList);
      setCashflow(cashflowData.buckets);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the expenses report");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [range]);

  const locationById = useMemo(() => new Map(locations.map((location) => [location.id, location])), [locations]);
  const budgetById = useMemo(() => new Map(budgets.map((budget) => [budget.id, budget])), [budgets]);

  const windowBuckets = useMemo(() => sliceByRange(cashflow, range), [cashflow, range]);
  const previousBuckets = useMemo(() => previousWindow(cashflow, range), [cashflow, range]);
  const bounds = periodBounds(windowBuckets);
  const previousBounds = periodBounds(previousBuckets);
  const start = bounds?.start;
  const end = bounds?.end;
  const previousStart = previousBounds?.start;
  const previousEnd = previousBounds?.end;

  const expenses = useMemo(
    () => expenseEntries(entries, locationById, start, end),
    [entries, locationById, start, end],
  );
  const income = useMemo(
    () => incomeEntries(entries, locationById, start, end),
    [entries, locationById, start, end],
  );
  const previousExpenses = useMemo(
    () => expenseEntries(entries, locationById, previousStart, previousEnd),
    [entries, locationById, previousStart, previousEnd],
  );
  const previousIncome = useMemo(
    () => incomeEntries(entries, locationById, previousStart, previousEnd),
    [entries, locationById, previousStart, previousEnd],
  );

  const summary = useMemo(() => summarize(expenses, income), [expenses, income]);
  const previousSummary = useMemo(
    () => summarize(previousExpenses, previousIncome),
    [previousExpenses, previousIncome],
  );
  const categories = useMemo(
    () => buildCategoryTree(expenses, budgetById, "source_budget"),
    [expenses, budgetById],
  );
  const categoryRows = useMemo(() => flattenCategories(categories, expanded), [categories, expanded]);
  const byLocation = useMemo(() => buildExpenseByLocation(expenses, locationById), [expenses, locationById]);
  const top = useMemo(() => topExpenses(expenses, 5), [expenses]);
  const sortedExpenses = useMemo(() => sortEntries(expenses, "newest"), [expenses]);
  const pageInfo = useMemo(() => paginateEntries(sortedExpenses, page, PAGE_SIZE), [sortedExpenses, page]);

  const toggleExpanded = (id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-ink-muted">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  const hasComparison = previousBuckets.length > 0;
  const months = windowBuckets.length || 1;
  const weeks = periodWeekCount(start, end) || 1;
  const averageMonthly = summary.expense / months;
  const previousAverageMonthly = previousSummary.expense / (previousBuckets.length || 1);

  const expenseDelta = percentChange(summary.expense, previousSummary.expense);
  const countDelta = percentChange(summary.count, previousSummary.count);
  const averageDelta = percentChange(summary.average, previousSummary.average);
  const monthlyDelta = percentChange(averageMonthly, previousAverageMonthly);
  const ratioDelta = hasComparison ? summary.expenseRatio - previousSummary.expenseRatio : null;
  const comparisonHint = hasComparison ? "vs previous period" : null;
  const hasExpenses = expenses.length > 0;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-[13px] font-medium text-dew-deep">Where the money went</p>
          <div className="mt-1 flex flex-wrap items-baseline gap-3">
            <h1 className="text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">Expenses</h1>
            <Link
              href="/"
              className="text-xs font-medium text-brand hover:text-brand-hover"
            >
              Back to overview
            </Link>
          </div>
          <p className="mt-2 text-sm text-ink-soft">
            {rangeCaption(range)} · by category and account
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <RangeSelector value={range} onChange={setRange} />
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </header>

      <ErrorBanner message={error} />

      {!hasExpenses ? (
        <Card>
          <p className="py-10 text-center text-sm text-ink-muted">
            No expenses recorded in this period.
          </p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <MetricCard
              label="Total expenses"
              value={formatMoney(summary.expense)}
              tone="negative"
              delta={expenseDelta !== null ? signedPercent(expenseDelta) : null}
              deltaTone={(expenseDelta ?? 0) <= 0 ? "positive" : "negative"}
              hint={comparisonHint}
            />
            <MetricCard
              label="Avg / month"
              value={formatMoney(averageMonthly)}
              delta={monthlyDelta !== null ? signedPercent(monthlyDelta) : null}
              deltaTone={(monthlyDelta ?? 0) <= 0 ? "positive" : "negative"}
              hint={comparisonHint}
            />
            <MetricCard
              label="Avg / entry"
              value={formatMoney(summary.average)}
              delta={averageDelta !== null ? signedPercent(averageDelta) : null}
              deltaTone={(averageDelta ?? 0) <= 0 ? "positive" : "negative"}
              hint={comparisonHint}
            />
            <MetricCard
              label="Entries"
              value={String(summary.count)}
              delta={countDelta !== null ? signedPercent(countDelta) : null}
              deltaTone="neutral"
              hint={comparisonHint}
            />
            <MetricCard label="Largest expense" value={formatMoney(summary.largest)} />
            <MetricCard
              label="Expense ratio"
              value={formatPercent(summary.expenseRatio)}
              tone={summary.expenseRatio <= 100 ? "positive" : "negative"}
              delta={ratioDelta !== null ? `${ratioDelta >= 0 ? "+" : "-"}${formatPercent(Math.abs(ratioDelta))}` : null}
              deltaTone={(ratioDelta ?? 0) <= 0 ? "positive" : "negative"}
              hint={hasComparison ? "vs previous period" : "of income"}
            />
          </div>

          <ChartCard
            title="Monthly spending"
            subtitle={`${rangeCaption(range)} · dashed line is the average`}
          >
            <ExpenseTrendChart buckets={windowBuckets} />
          </ChartCard>

          <Card className="p-0">
            <div className="border-b border-line px-5 py-4 dark:border-line">
              <h3 className="text-sm font-semibold text-ink">Spending by budget</h3>
              <p className="mt-0.5 text-xs text-ink-muted">
                Expand a budget to see its sub-budgets.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-ink-muted dark:border-line dark:text-ink-muted">
                    <th className="px-5 py-3 font-medium">Budget</th>
                    <th className="px-5 py-3 text-right font-medium">Amount</th>
                    <th className="px-5 py-3 text-right font-medium">Share</th>
                    <th className="px-5 py-3 text-right font-medium">Txns</th>
                    <th className="px-5 py-3 text-right font-medium">Avg txn</th>
                    <th className="px-5 py-3 text-right font-medium">Avg / week</th>
                    <th className="px-5 py-3 text-right font-medium">Avg / month</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {categoryRows.map(({ node, depth, hasChildren }) => {
                    const share = summary.expense > 0 ? (node.amount / summary.expense) * 100 : 0;
                    const isOpen = expanded.has(node.budgetId);
                    return (
                      <tr key={node.budgetId} className="hover:bg-canvas dark:hover:bg-surface-2/60">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2" style={{ paddingLeft: depth * 20 }}>
                            {hasChildren ? (
                              <button
                                type="button"
                                onClick={() => toggleExpanded(node.budgetId)}
                                aria-label={isOpen ? `Collapse ${node.name}` : `Expand ${node.name}`}
                                aria-expanded={isOpen}
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-ink-muted transition hover:bg-surface-2 hover:text-ink-soft dark:hover:bg-surface-2 dark:hover:text-ink"
                              >
                                <svg
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  className={cn("h-3.5 w-3.5 transition-transform", isOpen && "rotate-90")}
                                  aria-hidden="true"
                                >
                                  <path d="M9 6l6 6-6 6" />
                                </svg>
                              </button>
                            ) : (
                              <span className="h-5 w-5 shrink-0" />
                            )}
                            <span
                              className={cn(
                                "truncate",
                                depth === 0
                                  ? "font-medium text-ink"
                                  : "text-ink-muted",
                              )}
                            >
                              {node.name}
                            </span>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-medium tabular-nums text-ink">
                          {formatMoney(node.amount)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-ink-muted">
                          {formatPercent(share)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-ink-muted">
                          {node.count}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-ink-muted">
                          {formatMoney(node.count > 0 ? node.amount / node.count : 0)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-ink-muted">
                          {formatMoney(node.amount / weeks)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-ink-muted">
                          {formatMoney(node.amount / months)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line">
                    <td className="px-5 py-3 font-semibold text-ink">Total</td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-ink">
                      {formatMoney(summary.expense)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-ink">
                      {formatPercent(100)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-ink">
                      {summary.count}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-ink">
                      {formatMoney(summary.average)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-ink">
                      {formatMoney(summary.expense / weeks)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-ink">
                      {formatMoney(summary.expense / months)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <ChartCard title="Spending by account" subtitle={rangeCaption(range)}>
              <RankedBars
                data={byLocation.map((entry) => ({ id: entry.id, name: entry.name, amount: entry.amount }))}
                color="down"
                emptyLabel="No expenses recorded."
              />
            </ChartCard>
            <ChartCard title="Largest expenses" subtitle={rangeCaption(range)}>
              {top.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-muted">No expenses recorded.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {top.map((entry) => (
                    <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink">
                          {entry.description || budgetById.get(entry.source_budget)?.name || "Expense"}
                        </p>
                        <p className="truncate text-xs text-ink-muted">
                          {formatDate(entry.transaction_date)} ·{" "}
                          {locationById.get(entry.source_location)?.name ?? "Unknown"}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-down">
                        {formatSignedMoney(-(Math.abs(Number(entry.base_amount ?? entry.amount)) || 0))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </ChartCard>
          </div>

          <Card className="p-0">
            <CardHeader title="Expense entries" />
            <div className="border-b border-line px-5 py-3 text-xs text-ink-muted dark:border-line dark:text-ink-muted">
              Showing {pageInfo.pageStart + 1}–{pageInfo.pageEnd} of {pageInfo.total}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-ink-muted dark:border-line dark:text-ink-muted">
                    <th className="px-5 py-3 font-medium">Date</th>
                    <th className="px-5 py-3 font-medium">Budget</th>
                    <th className="px-5 py-3 font-medium">Account</th>
                    <th className="px-5 py-3 font-medium">Description</th>
                    <th className="px-5 py-3 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pageInfo.rows.map((entry) => (
                    <tr key={entry.id} className="hover:bg-canvas dark:hover:bg-surface-2/60">
                      <td className="whitespace-nowrap px-5 py-3 text-ink-muted">
                        {formatDate(entry.transaction_date)}
                      </td>
                      <td className="px-5 py-3 text-ink-muted">
                        {budgetById.get(entry.source_budget)?.name ?? "Unknown"}
                      </td>
                      <td className="px-5 py-3 text-ink-muted">
                        {locationById.get(entry.source_location)?.name ?? "Unknown"}
                      </td>
                      <td className="max-w-[240px] truncate px-5 py-3 text-ink-muted">
                        {entry.description || "—"}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-down">
                        {formatSignedMoney(-(Math.abs(Number(entry.base_amount ?? entry.amount)) || 0))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-center gap-1 border-t border-line px-5 py-3 dark:border-line sm:justify-end">
              <Button
                variant="secondary"
                size="sm"
                disabled={pageInfo.page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </Button>
              <span className="px-2 text-xs text-ink-muted">
                Page {pageInfo.page} of {pageInfo.pageCount}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={pageInfo.page >= pageInfo.pageCount}
                onClick={() => setPage((current) => Math.min(pageInfo.pageCount, current + 1))}
              >
                Next
              </Button>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
