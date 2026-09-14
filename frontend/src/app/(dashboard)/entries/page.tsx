"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type InputHTMLAttributes } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, ErrorBanner, Field, Input, Select } from "@/components/ui/field";
import { EntryForm } from "@/components/forms/EntryForm";
import { ImportMovementsModal } from "@/components/forms/ImportMovementsModal";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api";
import type { BudgetRecord, CommodityRecord, LocationRecord, EntryRecord } from "@/lib/types";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import {
  matchesEntryFilters,
  movementKind,
  paginateEntries,
  referencedBudgetIds,
  referencedLocationIds,
  sortEntries,
  type FlowFilter,
  type SortDirection,
  type EntryKind,
} from "@/lib/entryList";

const PAGE_SIZES = [10, 20, 50, 100];

const FLOW_OPTIONS: Array<{ value: FlowFilter; label: string }> = [
  { value: "all", label: "All flows" },
  { value: "income", label: "Income" },
  { value: "expense", label: "Expense" },
  { value: "transfer", label: "Transfer" },
];

function downloadCsv(content: string): void {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `entries_export_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

const KIND_STYLES: Record<EntryKind, string> = {
  income: "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  expense: "bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300",
  transfer: "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400",
};

const CHECKBOX_CLASSES =
  "h-4 w-4 cursor-pointer rounded border-slate-300 text-indigo-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-600 dark:text-indigo-400";

function IndeterminateCheckbox({
  indeterminate,
  className,
  ...props
}: { indeterminate?: boolean } & InputHTMLAttributes<HTMLInputElement>): JSX.Element {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate) && !props.checked;
  }, [indeterminate, props.checked]);
  return <input ref={ref} type="checkbox" className={cn(CHECKBOX_CLASSES, className)} {...props} />;
}

export default function EntriesPage(): JSX.Element {
  const { user } = useAuth();
  const [entries, setEntries] = useState<EntryRecord[]>([]);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [commodities, setCommodities] = useState<CommodityRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<EntryRecord | null>(null);
  const [importVariant, setImportVariant] = useState<"csv" | "money-manager" | null>(null);
  const [exporting, setExporting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deletingSelected, setDeletingSelected] = useState(false);

  const [query, setQuery] = useState("");
  const [flow, setFlow] = useState<FlowFilter>("all");
  const [locationId, setLocationId] = useState("all");
  const [budgetId, setBudgetId] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<SortDirection>("newest");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [entryList, locationList, budgetList, commodityList] = await Promise.all([
        api.listEntries(),
        api.listLocations(),
        api.listBudgets(),
        api.listCommodities(),
      ]);
      setEntries(entryList);
      setSelectedIds((current) => {
        if (current.size === 0) return current;
        const valid = new Set(entryList.map((entry) => entry.id));
        const next = new Set([...current].filter((id) => valid.has(id)));
        return next.size === current.size ? current : next;
      });
      setLocations(locationList);
      setBudgets(budgetList);
      setCommodities(commodityList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load entries");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [query, flow, locationId, budgetId, dateFrom, dateTo, sort, pageSize]);

  const nameByLocationId = useMemo(() => new Map(locations.map((location) => [location.id, location])), [locations]);
  const nameByBudgetId = useMemo(() => new Map(budgets.map((budget) => [budget.id, budget])), [budgets]);
  const symbolByCommodityId = useMemo(
    () => new Map(commodities.map((commodity) => [commodity.id, commodity.symbol])),
    [commodities],
  );

  const locationBalances = useMemo(() => {
    const map: Record<string, number> = {};
    for (const entry of entries) {
      const amount = Number(entry.base_amount ?? entry.amount);
      if (!Number.isFinite(amount)) continue;
      map[entry.source_location] = (map[entry.source_location] ?? 0) - amount;
      map[entry.destination_location] = (map[entry.destination_location] ?? 0) + amount;
    }
    return map;
  }, [entries]);

  const budgetBalances = useMemo(() => {
    const map: Record<string, number> = {};
    for (const entry of entries) {
      const amount = Number(entry.base_amount ?? entry.amount);
      if (!Number.isFinite(amount)) continue;
      map[entry.source_budget] = (map[entry.source_budget] ?? 0) - amount;
      map[entry.destination_budget] = (map[entry.destination_budget] ?? 0) + amount;
    }
    return map;
  }, [entries]);

  const locationFilterOptions = useMemo(() => {
    const ids = referencedLocationIds(entries);
    return ids
      .map((id) => nameByLocationId.get(id))
      .filter((location): location is LocationRecord => location !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [entries, nameByLocationId]);

  const budgetFilterOptions = useMemo(() => {
    const ids = referencedBudgetIds(entries);
    return ids
      .map((id) => nameByBudgetId.get(id))
      .filter((budget): budget is BudgetRecord => budget !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [entries, nameByBudgetId]);

  const listContext = useMemo(
    () => ({ locationById: nameByLocationId, budgetById: nameByBudgetId }),
    [nameByLocationId, nameByBudgetId],
  );

  const filters = useMemo(
    () => ({ query, flow, locationId, budgetId, dateFrom, dateTo, sort }),
    [query, flow, locationId, budgetId, dateFrom, dateTo, sort],
  );

  const filteredAndSorted = useMemo(() => {
    const matched = entries.filter((entry) =>
      matchesEntryFilters(entry, filters, listContext),
    );
    return sortEntries(matched, sort);
  }, [entries, filters, listContext, sort]);

  const pageInfo = useMemo(
    () => paginateEntries(filteredAndSorted, page, pageSize),
    [filteredAndSorted, page, pageSize],
  );

  const pageRows = pageInfo.rows;
  const selectedOnPageCount = useMemo(
    () => pageRows.filter((entry) => selectedIds.has(entry.id)).length,
    [pageRows, selectedIds],
  );
  const allOnPageSelected = pageRows.length > 0 && selectedOnPageCount === pageRows.length;
  const allFilteredSelected = useMemo(
    () =>
      filteredAndSorted.length > 0 &&
      filteredAndSorted.every((entry) => selectedIds.has(entry.id)),
    [filteredAndSorted, selectedIds],
  );

  const hasActiveFilters = useMemo(
    () =>
      query.trim() !== "" ||
      flow !== "all" ||
      locationId !== "all" ||
      budgetId !== "all" ||
      dateFrom !== "" ||
      dateTo !== "",
    [query, flow, locationId, budgetId, dateFrom, dateTo],
  );

  const canOpenForm = locations.length > 0 && budgets.length > 0;

  const clearFilters = () => {
    setQuery("");
    setFlow("all");
    setLocationId("all");
    setBudgetId("all");
    setDateFrom("");
    setDateTo("");
  };

  const removeEntry = async (entry: EntryRecord) => {
    if (!window.confirm("Delete this entry? This cannot be undone.")) return;
    try {
      await api.deleteEntry(entry.id);
      setEntries((current) => current.filter((candidate) => candidate.id !== entry.id));
      setSelectedIds((current) => {
        if (!current.has(entry.id)) return current;
        const next = new Set(current);
        next.delete(entry.id);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete entry");
    }
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllOnPage = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      const clear = pageRows.every((entry) => next.has(entry.id));
      for (const entry of pageRows) {
        if (clear) next.delete(entry.id);
        else next.add(entry.id);
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedIds(new Set(filteredAndSorted.map((entry) => entry.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  const deleteSelected = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    if (
      !window.confirm(`Delete ${ids.length} selected entr${ids.length === 1 ? "y" : "ies"}? This cannot be undone.`)
    ) {
      return;
    }
    setDeletingSelected(true);
    setError(null);
    try {
      await Promise.all(ids.map((id) => api.deleteEntry(id)));
      const removed = new Set(ids);
      setEntries((current) => current.filter((entry) => !removed.has(entry.id)));
      setSelectedIds(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete selected entries");
      await load();
    } finally {
      setDeletingSelected(false);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      downloadCsv(await api.exportEntriesCsv());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export entries");
    } finally {
      setExporting(false);
    }
  };

  const shownFrom = pageInfo.total === 0 ? 0 : pageInfo.pageStart + 1;

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-slate-400 dark:text-slate-500">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Entries</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">Double-entry ledger entries</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void exportCsv()} loading={exporting} title="Download all entries as a CSV file">
            Export CSV
          </Button>
          <Button variant="secondary" onClick={() => setImportVariant("csv")} title="Import entries from a CSV file">
            Import CSV
          </Button>
          <Button
            variant="secondary"
            onClick={() => setImportVariant("money-manager")}
            title="Import entries from a Money Manager .xlsx export"
          >
            Import Money Manager
          </Button>
          <Button onClick={() => setModalOpen(true)} disabled={!canOpenForm} title={canOpenForm ? undefined : "Create a location and a budget first"}>
            Add entry
          </Button>
        </div>
      </div>

      {!canOpenForm ? (
        <Card>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Entries require at least one internal location and one budget.{" "}
            {locations.length === 0 ? (
              <a href="/locations" className="font-medium text-indigo-600 dark:text-indigo-400">
                Create a location
              </a>
            ) : null}
            {locations.length === 0 && budgets.length === 0 ? " and " : null}
            {budgets.length === 0 ? (
              <a href="/budgets" className="font-medium text-indigo-600 dark:text-indigo-400">
                create a budget
              </a>
            ) : null}
            .
          </p>
        </Card>
      ) : null}

      <ErrorBanner message={error} />

      {entries.length === 0 ? (
        <Card>
          <p className="py-12 text-center text-sm text-slate-400 dark:text-slate-500">No entries recorded yet.</p>
        </Card>
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">Filters</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">Narrow the list to the entries you care about.</p>
              </div>
              <div className="flex items-center gap-3">
                {pageInfo.total !== entries.length ? (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Showing {pageInfo.total} of {entries.length} entries
                  </span>
                ) : null}
                {hasActiveFilters ? (
                  <Button variant="ghost" size="sm" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : null}
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <Field label="Search" htmlFor="filter_query">
                <Input
                  id="filter_query"
                  type="search"
                  placeholder="Search descriptions, accounts or budgets…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </Field>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Field label="Flow" htmlFor="filter_flow">
                  <Select id="filter_flow" value={flow} onChange={(event) => setFlow(event.target.value as FlowFilter)}>
                    {FLOW_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Location" htmlFor="filter_location">
                  <Select id="filter_location" value={locationId} onChange={(event) => setLocationId(event.target.value)}>
                    <option value="all">All locations</option>
                    {locationFilterOptions.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Budget" htmlFor="filter_budget">
                  <Select id="filter_budget" value={budgetId} onChange={(event) => setBudgetId(event.target.value)}>
                    <option value="all">All budgets</option>
                    {budgetFilterOptions.map((budget) => (
                      <option key={budget.id} value={budget.id}>
                        {budget.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Sort by" htmlFor="filter_sort">
                  <Select id="filter_sort" value={sort} onChange={(event) => setSort(event.target.value as SortDirection)}>
                    <option value="newest">Date · newest first</option>
                    <option value="oldest">Date · oldest first</option>
                  </Select>
                </Field>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Field label="From date" htmlFor="filter_from">
                  <Input
                    id="filter_from"
                    type="date"
                    value={dateFrom}
                    max={dateTo || undefined}
                    onChange={(event) => setDateFrom(event.target.value)}
                  />
                </Field>
                <Field label="To date" htmlFor="filter_to">
                  <Input
                    id="filter_to"
                    type="date"
                    value={dateTo}
                    min={dateFrom || undefined}
                    onChange={(event) => setDateTo(event.target.value)}
                  />
                </Field>
                <div className="sm:col-span-2 xl:col-span-2" />
              </div>
            </div>
          </Card>

          <Card className="p-0">
            {pageInfo.rows.length === 0 ? (
              <div className="px-5 py-16 text-center">
                <p className="text-sm font-medium text-slate-600 dark:text-slate-400">No entries match your filters.</p>
                {hasActiveFilters ? (
                  <Button variant="secondary" size="sm" className="mt-4" onClick={clearFilters}>
                    Clear filters
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3">
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Showing {shownFrom}–{pageInfo.pageEnd} of {pageInfo.total}
                  </span>
                  <label className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                    Rows per page
                    <Select
                      value={pageSize}
                      onChange={(event) => setPageSize(Number(event.target.value))}
                      className="w-auto py-1 text-xs"
                      aria-label="Rows per page"
                    >
                      {PAGE_SIZES.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </Select>
                  </label>
                </div>
                {selectedIds.size > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-indigo-50/60 px-5 py-3 dark:border-slate-800 dark:bg-indigo-500/10">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                      {selectedIds.size} selected
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {!allFilteredSelected ? (
                        <Button variant="ghost" size="sm" onClick={selectAllFiltered}>
                          Select all {filteredAndSorted.length} matching
                        </Button>
                      ) : null}
                      <Button variant="ghost" size="sm" onClick={clearSelection}>
                        Clear
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        loading={deletingSelected}
                        onClick={() => void deleteSelected()}
                      >
                        Delete selected
                      </Button>
                    </div>
                  </div>
                ) : null}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        <th className="w-12 px-5 py-3">
                          <IndeterminateCheckbox
                            checked={allOnPageSelected}
                            indeterminate={selectedOnPageCount > 0 && !allOnPageSelected}
                            onChange={toggleAllOnPage}
                            aria-label="Select all entries on this page"
                          />
                        </th>
                        <th className="px-5 py-3 font-medium">Date</th>
                        <th className="px-5 py-3 font-medium">Flow</th>
                        <th className="px-5 py-3 font-medium">Description</th>
                        <th className="px-5 py-3 text-right font-medium">Amount</th>
                        <th className="px-5 py-3 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pageInfo.rows.map((entry) => {
                        const sourceLocation = nameByLocationId.get(entry.source_location);
                        const destinationLocation = nameByLocationId.get(entry.destination_location);
                        const sourceBudget = nameByBudgetId.get(entry.source_budget);
                        const destinationBudget = nameByBudgetId.get(entry.destination_budget);
                        const kind = movementKind(entry, nameByLocationId);
                        const selected = selectedIds.has(entry.id);

                        return (
                          <tr
                            key={entry.id}
                            className={cn(
                              "hover:bg-slate-50 dark:hover:bg-slate-800/60",
                              selected && "bg-indigo-50/60 dark:bg-indigo-500/10",
                            )}
                          >
                            <td className="px-5 py-3">
                              <IndeterminateCheckbox
                                checked={selected}
                                onChange={() => toggleSelected(entry.id)}
                                aria-label={`Select entry on ${formatDate(entry.transaction_date)}`}
                              />
                            </td>
                            <td className="whitespace-nowrap px-5 py-3 text-slate-600 dark:text-slate-400">
                              {formatDate(entry.transaction_date)}
                            </td>
                            <td className="px-5 py-3">
                              <div className="flex items-center gap-2">
                                <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium capitalize", KIND_STYLES[kind])}>
                                  {kind}
                                </span>
                                <span className="text-slate-700 dark:text-slate-300">
                                  {sourceLocation?.name ?? "?"}
                                  <span className="mx-1 text-slate-400 dark:text-slate-500">→</span>
                                  {destinationLocation?.name ?? "?"}
                                </span>
                              </div>
                              <span className="mt-0.5 block text-xs text-slate-400 dark:text-slate-500">
                                {sourceBudget?.name ?? "?"} / {destinationBudget?.name ?? "?"}
                              </span>
                            </td>
                            <td className="max-w-[220px] truncate px-5 py-3 text-slate-500 dark:text-slate-400">
                              {entry.description || "—"}
                            </td>
                            <td
                              className={cn(
                                "whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums",
                                kind === "income"
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : kind === "expense"
                                    ? "text-rose-600 dark:text-rose-400"
                                    : "text-slate-700 dark:text-slate-300",
                              )}
                            >
                              {(() => {
                                const sourceSymbol = entry.source_commodity
                                  ? symbolByCommodityId.get(entry.source_commodity)
                                  : undefined;
                                const destinationSymbol = entry.destination_commodity
                                  ? symbolByCommodityId.get(entry.destination_commodity)
                                  : undefined;
                                if (!sourceSymbol && !destinationSymbol) {
                                  return formatMoney(entry.amount);
                                }
                                if (sourceSymbol === destinationSymbol) {
                                  return `${entry.destination_amount} ${sourceSymbol ?? ""}`.trim();
                                }
                                return `${entry.source_amount} ${sourceSymbol ?? ""} → ${entry.destination_amount} ${destinationSymbol ?? ""}`.trim();
                              })()}
                            </td>
                            <td className="whitespace-nowrap px-5 py-3 text-right">
                              <div className="inline-flex items-center justify-end gap-3">
                                <button
                                  className="text-xs font-medium text-slate-500 dark:text-slate-400 transition hover:text-indigo-600 dark:hover:text-indigo-400"
                                  onClick={() => setEditingEntry(entry)}
                                  title="Edit this entry"
                                >
                                  Edit
                                </button>
                                <button
                                  className="text-xs font-medium text-rose-500 transition hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
                                  onClick={() => void removeEntry(entry)}
                                  title="Delete this entry"
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-center gap-1 border-t border-slate-200 dark:border-slate-800 px-5 py-3 sm:justify-end">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page <= 1}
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
                    disabled={page >= pageInfo.pageCount}
                    onClick={() => setPage((current) => Math.min(pageInfo.pageCount, current + 1))}
                  >
                    Next
                  </Button>
                </div>
              </>
            )}
          </Card>
        </>
      )}

      {modalOpen ? (
        <EntryForm
          locations={locations}
          budgets={budgets}
          commodities={commodities}
          baseCurrency={user?.base_currency ?? "USD"}
          locationBalances={locationBalances}
          budgetBalances={budgetBalances}
          onCreated={() => void load()}
          onClose={() => setModalOpen(false)}
        />
      ) : null}

      {editingEntry ? (
        <EntryForm
          key={editingEntry.id}
          locations={locations}
          budgets={budgets}
          commodities={commodities}
          baseCurrency={user?.base_currency ?? "USD"}
          locationBalances={locationBalances}
          budgetBalances={budgetBalances}
          entry={editingEntry}
          onCreated={() => undefined}
          onUpdated={() => void load()}
          onClose={() => setEditingEntry(null)}
        />
      ) : null}

      {importVariant ? (
        <ImportMovementsModal
          variant={importVariant}
          baseCurrency={user?.base_currency ?? "USD"}
          commodities={commodities}
          onClose={() => setImportVariant(null)}
          onImported={() => void load()}
        />
      ) : null}
    </div>
  );
}
