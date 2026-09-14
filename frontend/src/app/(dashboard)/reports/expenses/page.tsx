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
  expenseTransactions,
  flattenCategories,
  incomeTransactions,
  summarize,
  topExpenses,
} from "@/lib/expenseReport";
import { paginateTransactions, sortTransactions } from "@/lib/transactionList";
import type { BudgetRecord, CashFlowBucket, LocationRecord, TransactionRecord } from "@/lib/types";
import { cn, formatDate, formatMoney, formatPercent, formatSignedMoney } from "@/lib/utils";

const PAGE_SIZE = 20;

const csvCell = (value: string): string => `"${value.replace(/"/g, '""')}"`;

function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

const signedPercent = (value: number): string => `${value >= 0 ? "+" : "-"}${formatPercent(Math.abs(value))}`;

export default function ExpensesReportPage(): JSX.Element {
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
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
      const [transactionList, locationList, budgetList, cashflowData] = await Promise.all([
        api.listTransactions(),
        api.listLocations(),
        api.listBudgets(),
        api.cashflowSeries(),
      ]);
      setTransactions(transactionList);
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
    () => expenseTransactions(transactions, locationById, start, end),
    [transactions, locationById, start, end],
  );
  const income = useMemo(
    () => incomeTransactions(transactions, locationById, start, end),
    [transactions, locationById, start, end],
  );
  const previousExpenses = useMemo(
    () => expenseTransactions(transactions, locationById, previousStart, previousEnd),
    [transactions, locationById, previousStart, previousEnd],
  );
  const previousIncome = useMemo(
    () => incomeTransactions(transactions, locationById, previousStart, previousEnd),
    [transactions, locationById, previousStart, previousEnd],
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
  const sortedExpenses = useMemo(() => sortTransactions(expenses, "newest"), [expenses]);
  const pageInfo = useMemo(() => paginateTransactions(sortedExpenses, page, PAGE_SIZE), [sortedExpenses, page]);

  const toggleExpanded = (id: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exportCsv = () => {
    const lines = [["DATE", "AMOUNT", "BUDGET", "ACCOUNT", "DESCRIPTION"].join(",")];
    for (const transaction of sortedExpenses) {
      lines.push(
        [
          transaction.transaction_date.slice(0, 10),
          String(Math.abs(Number(transaction.base_amount ?? transaction.amount)) || 0),
          budgetById.get(transaction.source_budget)?.name ?? "",
          locationById.get(transaction.source_location)?.name ?? "",
          transaction.description ?? "",
        ]
          .map(csvCell)
          .join(","),
      );
    }
    downloadCsv(`expenses_report_${new Date().toISOString().slice(0, 10)}.csv`, lines.join("\n"));
  };

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-slate-400 dark:text-slate-500">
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
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Expenses report</h1>
            <Link
              href="/"
              className="text-xs font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400"
            >
              Back to overview
            </Link>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {rangeCaption(range)} · where the money went, by category and account
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <RangeSelector value={range} onChange={setRange} />
          <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!hasExpenses}>
            Export CSV
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </div>

      <ErrorBanner message={error} />

      {!hasExpenses ? (
        <Card>
          <p className="py-10 text-center text-sm text-slate-400 dark:text-slate-500">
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
              label="Avg / transaction"
              value={formatMoney(summary.average)}
              delta={averageDelta !== null ? signedPercent(averageDelta) : null}
              deltaTone={(averageDelta ?? 0) <= 0 ? "positive" : "negative"}
              hint={comparisonHint}
            />
            <MetricCard
              label="Transactions"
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
            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Spending by budget</h3>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Expand a budget to see its sub-budgets.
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
                    <th className="px-5 py-3 text-right font-medium">Avg txn</th>
                    <th className="px-5 py-3 text-right font-medium">Avg / week</th>
                    <th className="px-5 py-3 text-right font-medium">Avg / month</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {categoryRows.map(({ node, depth, hasChildren }) => {
                    const share = summary.expense > 0 ? (node.amount / summary.expense) * 100 : 0;
                    const isOpen = expanded.has(node.budgetId);
                    return (
                      <tr key={node.budgetId} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2" style={{ paddingLeft: depth * 20 }}>
                            {hasChildren ? (
                              <button
                                type="button"
                                onClick={() => toggleExpanded(node.budgetId)}
                                aria-label={isOpen ? `Collapse ${node.name}` : `Expand ${node.name}`}
                                aria-expanded={isOpen}
                                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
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
                                  ? "font-medium text-slate-800 dark:text-slate-200"
                                  : "text-slate-600 dark:text-slate-400",
                              )}
                            >
                              {node.name}
                            </span>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right font-medium tabular-nums text-slate-800 dark:text-slate-100">
                          {formatMoney(node.amount)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {formatPercent(share)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {node.count}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {formatMoney(node.count > 0 ? node.amount / node.count : 0)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {formatMoney(node.amount / weeks)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-slate-500 dark:text-slate-400">
                          {formatMoney(node.amount / months)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-slate-200 dark:border-slate-800">
                    <td className="px-5 py-3 font-semibold text-slate-800 dark:text-slate-100">Total</td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                      {formatMoney(summary.expense)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                      {formatPercent(100)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                      {summary.count}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                      {formatMoney(summary.average)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                      {formatMoney(summary.expense / weeks)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-slate-800 dark:text-slate-100">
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
                color="rose"
                emptyLabel="No expenses recorded."
              />
            </ChartCard>
            <ChartCard title="Largest expenses" subtitle={rangeCaption(range)}>
              {top.length === 0 ? (
                <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No expenses recorded.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {top.map((transaction) => (
                    <li key={transaction.id} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                          {transaction.description || budgetById.get(transaction.source_budget)?.name || "Expense"}
                        </p>
                        <p className="truncate text-xs text-slate-400 dark:text-slate-500">
                          {formatDate(transaction.transaction_date)} ·{" "}
                          {locationById.get(transaction.source_location)?.name ?? "Unknown"}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        {formatSignedMoney(-(Math.abs(Number(transaction.base_amount ?? transaction.amount)) || 0))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </ChartCard>
          </div>

          <Card className="p-0">
            <CardHeader title="Expense transactions" />
            <div className="border-b border-slate-200 px-5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Showing {pageInfo.pageStart + 1}–{pageInfo.pageEnd} of {pageInfo.total}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400 dark:border-slate-800 dark:text-slate-500">
                    <th className="px-5 py-3 font-medium">Date</th>
                    <th className="px-5 py-3 font-medium">Budget</th>
                    <th className="px-5 py-3 font-medium">Account</th>
                    <th className="px-5 py-3 font-medium">Description</th>
                    <th className="px-5 py-3 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {pageInfo.rows.map((transaction) => (
                    <tr key={transaction.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <td className="whitespace-nowrap px-5 py-3 text-slate-600 dark:text-slate-400">
                        {formatDate(transaction.transaction_date)}
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-400">
                        {budgetById.get(transaction.source_budget)?.name ?? "Unknown"}
                      </td>
                      <td className="px-5 py-3 text-slate-600 dark:text-slate-400">
                        {locationById.get(transaction.source_location)?.name ?? "Unknown"}
                      </td>
                      <td className="max-w-[240px] truncate px-5 py-3 text-slate-500 dark:text-slate-400">
                        {transaction.description || "—"}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                        {formatSignedMoney(-(Math.abs(Number(transaction.base_amount ?? transaction.amount)) || 0))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-center gap-1 border-t border-slate-200 px-5 py-3 dark:border-slate-800 sm:justify-end">
              <Button
                variant="secondary"
                size="sm"
                disabled={pageInfo.page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </Button>
              <span className="px-2 text-xs text-slate-500 dark:text-slate-400">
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
