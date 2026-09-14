import { isExpense, utcMonthKey, type CategoryNode } from "./expenseReport";
import type { BudgetRecord, CashFlowBucket, LocationRecord, TransactionRecord } from "./types";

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

export interface RollingValuePoint {
  period: string;
  value: number;
  average: number;
}

/** Pair each period with its monthly value and trailing rolling average. */
export function rollingValuePoints(periods: string[], values: number[], window = 12): RollingValuePoint[] {
  const averages = rollingAverages(values, window);
  return periods.map((period, index) => ({
    period,
    value: values[index] ?? 0,
    average: averages[index] ?? 0,
  }));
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

export interface MonthlyExpenseIndex {
  /** Total expense per `YYYY-MM` period, across every budget. */
  total: Map<string, number>;
  /** Expense per `YYYY-MM` period for each top-level budget id. */
  byBudget: Map<string, Map<string, number>>;
}

/**
 * Index expense transactions by month, overall and rolled up to each
 * top-level budget, so a monthly trend can be filtered by budget.
 */
export function monthlyExpenseByBudget(
  transactions: TransactionRecord[],
  locationById: ReadonlyMap<string, LocationRecord>,
  budgetById: ReadonlyMap<string, BudgetRecord>,
): MonthlyExpenseIndex {
  const total = new Map<string, number>();
  const byBudget = new Map<string, Map<string, number>>();
  const bump = (map: Map<string, number>, period: string, amount: number) => {
    map.set(period, (map.get(period) ?? 0) + amount);
  };

  for (const transaction of transactions) {
    if (!isExpense(transaction, locationById)) continue;
    const period = utcMonthKey(transaction.transaction_date);
    const amount = Math.abs(Number(transaction.base_amount ?? transaction.amount)) || 0;
    bump(total, period, amount);

    let id: string | null = transaction.source_budget;
    const visited = new Set<string>();
    let root: string | null = null;
    while (id && !visited.has(id)) {
      visited.add(id);
      root = id;
      id = budgetById.get(id)?.parent ?? null;
    }
    if (root) {
      const bucket = byBudget.get(root) ?? new Map<string, number>();
      bump(bucket, period, amount);
      byBudget.set(root, bucket);
    }
  }

  return { total, byBudget };
}

/** Budgets below this spend (in the active window) are treated as negligible. */
export const SMALL_BUDGET_THRESHOLD = 0.1;

export interface BudgetOption {
  budgetId: string;
  name: string;
  amount: number;
}

/**
 * Order budget options by spend over `periods` (largest first), splitting out
 * negligible budgets so a selector can list them at the bottom.
 */
export function orderBudgetOptions(
  budgets: BudgetRecord[],
  byBudget: ReadonlyMap<string, Map<string, number>>,
  periods: string[],
  threshold = SMALL_BUDGET_THRESHOLD,
): { significant: BudgetOption[]; small: BudgetOption[] } {
  const window = new Set(periods);
  const entries: BudgetOption[] = budgets.map((budget) => {
    const bucket = byBudget.get(budget.id);
    let amount = 0;
    if (bucket) {
      for (const [period, value] of bucket) {
        if (window.has(period)) amount += value;
      }
    }
    return { budgetId: budget.id, name: budget.name, amount };
  });

  entries.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return {
    significant: entries.filter((entry) => Math.abs(entry.amount) >= threshold),
    small: entries.filter((entry) => Math.abs(entry.amount) < threshold),
  };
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
