import type { BudgetRecord, LocationRecord, TransactionRecord } from "./types";

export type FlowFilter = "all" | "income" | "expense" | "transfer";
export type SortDirection = "newest" | "oldest";

export interface TransactionListFilters {
  query: string;
  flow: FlowFilter;
  locationId: string;
  budgetId: string;
  dateFrom: string;
  dateTo: string;
  sort: SortDirection;
}

export interface TransactionListContext {
  locationById: ReadonlyMap<string, LocationRecord>;
  budgetById: ReadonlyMap<string, BudgetRecord>;
}

export type TransactionKind = "income" | "expense" | "transfer";

export function localDateKey(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function movementKind(
  transaction: TransactionRecord,
  locationById: ReadonlyMap<string, LocationRecord>,
): TransactionKind {
  const destination = locationById.get(transaction.destination_location);
  const source = locationById.get(transaction.source_location);
  if (destination?.type === "expense") return "expense";
  if (source?.type === "income") return "income";
  return "transfer";
}

export function matchesTransactionFilters(
  transaction: TransactionRecord,
  filters: TransactionListFilters,
  context: TransactionListContext,
): boolean {
  if (filters.flow !== "all" && movementKind(transaction, context.locationById) !== filters.flow) {
    return false;
  }
  if (
    filters.locationId !== "all" &&
    transaction.source_location !== filters.locationId &&
    transaction.destination_location !== filters.locationId
  ) {
    return false;
  }
  if (
    filters.budgetId !== "all" &&
    transaction.source_budget !== filters.budgetId &&
    transaction.destination_budget !== filters.budgetId
  ) {
    return false;
  }
  if (filters.dateFrom || filters.dateTo) {
    const dateKey = localDateKey(transaction.transaction_date);
    if (filters.dateFrom && dateKey < filters.dateFrom) return false;
    if (filters.dateTo && dateKey > filters.dateTo) return false;
  }
  const query = filters.query.trim().toLowerCase();
  if (query) {
    const sourceName = context.locationById.get(transaction.source_location)?.name ?? "";
    const destinationName = context.locationById.get(transaction.destination_location)?.name ?? "";
    const sourceBudget = context.budgetById.get(transaction.source_budget)?.name ?? "";
    const destinationBudget = context.budgetById.get(transaction.destination_budget)?.name ?? "";
    const haystack = [
      transaction.description ?? "",
      sourceName,
      destinationName,
      sourceBudget,
      destinationBudget,
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(query)) return false;
  }
  return true;
}

export function sortTransactions(
  transactions: TransactionRecord[],
  direction: SortDirection,
): TransactionRecord[] {
  const multiplier = direction === "newest" ? -1 : 1;
  return [...transactions].sort((a, b) => {
    const dateA = Date.parse(a.transaction_date);
    const dateB = Date.parse(b.transaction_date);
    if (dateA !== dateB) return (dateA - dateB) * multiplier;
    return (Date.parse(a.created) - Date.parse(b.created)) * multiplier;
  });
}

export function paginateTransactions<T>(
  rows: T[],
  page: number,
  pageSize: number,
): { rows: T[]; page: number; pageCount: number; total: number; pageStart: number; pageEnd: number } {
  const total = rows.length;
  const pageCount = pageSize > 0 ? Math.max(1, Math.ceil(total / pageSize)) : 1;
  const safePage = Math.min(Math.max(1, page), pageCount);
  const pageStart = (safePage - 1) * pageSize;
  const pageEnd = Math.min(pageStart + pageSize, total);
  return { rows: rows.slice(pageStart, pageEnd), page: safePage, pageCount, total, pageStart, pageEnd };
}

export function referencedLocationIds(transactions: TransactionRecord[]): string[] {
  const ids = new Set<string>();
  for (const transaction of transactions) {
    ids.add(transaction.source_location);
    ids.add(transaction.destination_location);
  }
  return [...ids];
}

export function referencedBudgetIds(transactions: TransactionRecord[]): string[] {
  const ids = new Set<string>();
  for (const transaction of transactions) {
    ids.add(transaction.source_budget);
    ids.add(transaction.destination_budget);
  }
  return [...ids];
}
