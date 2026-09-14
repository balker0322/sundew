import type { BudgetRecord, LocationRecord, EntryRecord } from "./types";

export type FlowFilter = "all" | "income" | "expense" | "transfer";
export type SortDirection = "newest" | "oldest";

export interface EntryListFilters {
  query: string;
  flow: FlowFilter;
  locationId: string;
  budgetId: string;
  dateFrom: string;
  dateTo: string;
  sort: SortDirection;
}

export interface EntryListContext {
  locationById: ReadonlyMap<string, LocationRecord>;
  budgetById: ReadonlyMap<string, BudgetRecord>;
}

export type EntryKind = "income" | "expense" | "transfer";

export function localDateKey(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function movementKind(
  entry: EntryRecord,
  locationById: ReadonlyMap<string, LocationRecord>,
): EntryKind {
  const destination = locationById.get(entry.destination_location);
  const source = locationById.get(entry.source_location);
  if (destination?.type === "expense") return "expense";
  if (source?.type === "income") return "income";
  return "transfer";
}

export function matchesEntryFilters(
  entry: EntryRecord,
  filters: EntryListFilters,
  context: EntryListContext,
): boolean {
  if (filters.flow !== "all" && movementKind(entry, context.locationById) !== filters.flow) {
    return false;
  }
  if (
    filters.locationId !== "all" &&
    entry.source_location !== filters.locationId &&
    entry.destination_location !== filters.locationId
  ) {
    return false;
  }
  if (
    filters.budgetId !== "all" &&
    entry.source_budget !== filters.budgetId &&
    entry.destination_budget !== filters.budgetId
  ) {
    return false;
  }
  if (filters.dateFrom || filters.dateTo) {
    const dateKey = localDateKey(entry.transaction_date);
    if (filters.dateFrom && dateKey < filters.dateFrom) return false;
    if (filters.dateTo && dateKey > filters.dateTo) return false;
  }
  const query = filters.query.trim().toLowerCase();
  if (query) {
    const sourceName = context.locationById.get(entry.source_location)?.name ?? "";
    const destinationName = context.locationById.get(entry.destination_location)?.name ?? "";
    const sourceBudget = context.budgetById.get(entry.source_budget)?.name ?? "";
    const destinationBudget = context.budgetById.get(entry.destination_budget)?.name ?? "";
    const haystack = [
      entry.description ?? "",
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

export function sortEntries(
  entries: EntryRecord[],
  direction: SortDirection,
): EntryRecord[] {
  const multiplier = direction === "newest" ? -1 : 1;
  return [...entries].sort((a, b) => {
    const dateA = Date.parse(a.transaction_date);
    const dateB = Date.parse(b.transaction_date);
    if (dateA !== dateB) return (dateA - dateB) * multiplier;
    return (Date.parse(a.created) - Date.parse(b.created)) * multiplier;
  });
}

export function paginateEntries<T>(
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

export function referencedLocationIds(entries: EntryRecord[]): string[] {
  const ids = new Set<string>();
  for (const entry of entries) {
    ids.add(entry.source_location);
    ids.add(entry.destination_location);
  }
  return [...ids];
}

export function referencedBudgetIds(entries: EntryRecord[]): string[] {
  const ids = new Set<string>();
  for (const entry of entries) {
    ids.add(entry.source_budget);
    ids.add(entry.destination_budget);
  }
  return [...ids];
}
