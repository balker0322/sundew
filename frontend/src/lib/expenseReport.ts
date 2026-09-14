import type { BudgetRecord, LocationRecord, EntryRecord } from "./types";
import { movementKind } from "./entryList";

export interface CategoryNode {
  budgetId: string;
  name: string;
  amount: number;
  count: number;
  children: CategoryNode[];
}

export interface LocationTotal {
  id: string;
  name: string;
  amount: number;
  count: number;
}

export interface ExpenseSummary {
  expense: number;
  income: number;
  count: number;
  average: number;
  largest: number;
  /** Expenses as a percentage of income for the same window (0 when no income). */
  expenseRatio: number;
}

/** Calendar month of a entry timestamp, in UTC, e.g. `2026-09`. */
export function utcMonthKey(value: string): string {
  return typeof value === "string" ? value.slice(0, 7) : "";
}

export function inMonthRange(month: string, start?: string, end?: string): boolean {
  if (!month) return false;
  if (start && month < start) return false;
  if (end && month > end) return false;
  return true;
}

function inWindow(entry: EntryRecord, start?: string, end?: string): boolean {
  return inMonthRange(utcMonthKey(entry.transaction_date), start, end);
}

export function isExpense(
  entry: EntryRecord,
  locationById: ReadonlyMap<string, LocationRecord>,
): boolean {
  return movementKind(entry, locationById) === "expense";
}

export function isIncome(
  entry: EntryRecord,
  locationById: ReadonlyMap<string, LocationRecord>,
): boolean {
  return movementKind(entry, locationById) === "income";
}

export function expenseEntries(
  entries: EntryRecord[],
  locationById: ReadonlyMap<string, LocationRecord>,
  start?: string,
  end?: string,
): EntryRecord[] {
  return entries.filter(
    (entry) => inWindow(entry, start, end) && isExpense(entry, locationById),
  );
}

export function incomeEntries(
  entries: EntryRecord[],
  locationById: ReadonlyMap<string, LocationRecord>,
  start?: string,
  end?: string,
): EntryRecord[] {
  return entries.filter(
    (entry) => inWindow(entry, start, end) && isIncome(entry, locationById),
  );
}

export function summarize(expenses: EntryRecord[], income: EntryRecord[]): ExpenseSummary {
  let expense = 0;
  let largest = 0;
  for (const entry of expenses) {
    const amount = Math.abs(Number(entry.base_amount ?? entry.amount)) || 0;
    expense += amount;
    if (amount > largest) largest = amount;
  }
  const incomeTotal = income.reduce((total, entry) => total + (Math.abs(Number(entry.base_amount ?? entry.amount)) || 0), 0);
  return {
    expense,
    income: incomeTotal,
    count: expenses.length,
    average: expenses.length > 0 ? expense / expenses.length : 0,
    largest,
    expenseRatio: incomeTotal > 0 ? (expense / incomeTotal) * 100 : 0,
  };
}

const UNKNOWN_BUDGET = "Unknown";

/**
 * Roll budget-level totals up to their top-level ancestors and nest them into a
 * tree. `budgetField` selects the source or destination budget (expenses are
 * attributed to the debited source budget, income to the credited destination).
 */
export function buildCategoryTree(
  entries: EntryRecord[],
  budgetById: ReadonlyMap<string, BudgetRecord>,
  budgetField: "source_budget" | "destination_budget",
): CategoryNode[] {
  const totals = new Map<string, { amount: number; count: number }>();
  const add = (id: string, amount: number, count: number) => {
    const current = totals.get(id) ?? { amount: 0, count: 0 };
    current.amount += amount;
    current.count += count;
    totals.set(id, current);
  };

  for (const entry of entries) {
    const amount = Math.abs(Number(entry.base_amount ?? entry.amount)) || 0;
    let id: string | null = entry[budgetField];
    const visited = new Set<string>();
    while (id && !visited.has(id)) {
      visited.add(id);
      add(id, amount, 1);
      id = budgetById.get(id)?.parent ?? null;
    }
  }

  const nodes = new Map<string, CategoryNode>();
  for (const [id, total] of totals) {
    nodes.set(id, {
      budgetId: id,
      name: budgetById.get(id)?.name ?? UNKNOWN_BUDGET,
      amount: total.amount,
      count: total.count,
      children: [],
    });
  }

  const roots: CategoryNode[] = [];
  for (const [id, node] of nodes) {
    const parentId = budgetById.get(id)?.parent ?? null;
    const parent = parentId ? nodes.get(parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }

  const sortDeep = (list: CategoryNode[]) => {
    list.sort((a, b) => b.amount - a.amount);
    for (const node of list) sortDeep(node.children);
  };
  sortDeep(roots);
  return roots;
}

export function buildExpenseByLocation(
  expenses: EntryRecord[],
  locationById: ReadonlyMap<string, LocationRecord>,
): LocationTotal[] {
  const totals = new Map<string, LocationTotal>();
  for (const entry of expenses) {
    const id = entry.source_location;
    const current = totals.get(id) ?? {
      id,
      name: locationById.get(id)?.name ?? "Unknown",
      amount: 0,
      count: 0,
    };
    current.amount += Math.abs(Number(entry.base_amount ?? entry.amount)) || 0;
    current.count += 1;
    totals.set(id, current);
  }
  return [...totals.values()].sort((a, b) => b.amount - a.amount);
}

export function topExpenses(expenses: EntryRecord[], limit = 5): EntryRecord[] {
  return [...expenses]
    .sort((a, b) => (Math.abs(Number(b.amount)) || 0) - (Math.abs(Number(a.amount)) || 0))
    .slice(0, limit);
}

export interface FlatCategoryRow {
  node: CategoryNode;
  depth: number;
  hasChildren: boolean;
}

/** Flatten a category tree for table rendering, honouring collapsed ids. */
export function flattenCategories(roots: CategoryNode[], expanded: ReadonlySet<string>): FlatCategoryRow[] {
  const rows: FlatCategoryRow[] = [];
  const walk = (nodes: CategoryNode[], depth: number) => {
    for (const node of nodes) {
      rows.push({ node, depth, hasChildren: node.children.length > 0 });
      if (node.children.length > 0 && expanded.has(node.budgetId)) walk(node.children, depth + 1);
    }
  };
  walk(roots, 0);
  return rows;
}
