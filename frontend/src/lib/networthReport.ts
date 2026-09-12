import type { CashFlowBucket } from "./types";
import type { CategoryNode } from "./expenseReport";

/** Trailing average at each index using up to `window` values (partial at the start). */
export function rollingAverages(values: number[], window: number): number[] {
  const size = Math.max(1, Math.floor(window));
  const result: number[] = [];
  let sum = 0;
  for (let index = 0; index < values.length; index += 1) {
    sum += values[index];
    if (index >= size) sum -= values[index - size];
    result.push(sum / Math.min(index + 1, size));
  }
  return result;
}

/** Mean of the last `count` values (all of them when fewer exist). */
export function averageOfLast(values: number[], count: number): number {
  if (values.length === 0 || count <= 0) return 0;
  const slice = values.slice(-count);
  return slice.reduce((total, value) => total + value, 0) / slice.length;
}

export interface CashFlowTrendPoint {
  period: string;
  income: number;
  expense: number;
  net: number;
  savingsRate: number;
  incomeAvg: number;
  expenseAvg: number;
  savingsRateAvg: number;
}

/**
 * Per-month income/expense plus their trailing rolling averages.
 *
 * `savingsRateAvg` is derived from the *averaged* income and expense rather than
 * averaging each month's rate, so a low-income month cannot skew it.
 */
export function cashFlowTrend(buckets: CashFlowBucket[], window = 12): CashFlowTrendPoint[] {
  const income = buckets.map((bucket) => Number(bucket.income) || 0);
  const expense = buckets.map((bucket) => Number(bucket.expense) || 0);
  const incomeAvg = rollingAverages(income, window);
  const expenseAvg = rollingAverages(expense, window);

  return buckets.map((bucket, index) => {
    const monthlyIncome = income[index];
    const monthlyExpense = expense[index];
    const net = monthlyIncome - monthlyExpense;
    const averagedIncome = incomeAvg[index];
    return {
      period: bucket.period,
      income: monthlyIncome,
      expense: monthlyExpense,
      net,
      savingsRate: monthlyIncome > 0 ? (net / monthlyIncome) * 100 : 0,
      incomeAvg: averagedIncome,
      expenseAvg: expenseAvg[index],
      savingsRateAvg: averagedIncome > 0 ? ((averagedIncome - expenseAvg[index]) / averagedIncome) * 100 : 0,
    };
  });
}

/**
 * Months of spending covered by `available`, or null when there is no average
 * expense to divide by (an undefined / infinite runway).
 */
export function runwayMonths(available: number, averageMonthlyExpense: number): number | null {
  if (!(averageMonthlyExpense > 0)) return null;
  return available / averageMonthlyExpense;
}

export interface BudgetTrendRow {
  budgetId: string;
  name: string;
  amount: number;
  count: number;
  share: number;
  avgPerMonth: number;
  previousAvgPerMonth: number | null;
  /** Percentage change of the per-month average vs the previous window. */
  delta: number | null;
}

/** Compare top-level budget spending for the current window against the previous one. */
export function budgetExpenseTrend(
  current: CategoryNode[],
  previous: CategoryNode[],
  months: number,
  previousMonths: number,
): BudgetTrendRow[] {
  const previousById = new Map(previous.map((node) => [node.budgetId, node]));
  const total = current.reduce((sum, node) => sum + node.amount, 0);
  const safeMonths = months > 0 ? months : 1;

  return current
    .map((node) => {
      const previousNode = previousById.get(node.budgetId);
      const previousAverage =
        previousNode && previousMonths > 0 ? previousNode.amount / previousMonths : null;
      const avgPerMonth = node.amount / safeMonths;
      return {
        budgetId: node.budgetId,
        name: node.name,
        amount: node.amount,
        count: node.count,
        share: total > 0 ? (node.amount / total) * 100 : 0,
        avgPerMonth,
        previousAvgPerMonth: previousAverage,
        delta: previousAverage ? ((avgPerMonth - previousAverage) / Math.abs(previousAverage)) * 100 : null,
      };
    })
    .sort((a, b) => b.amount - a.amount);
}
