"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, ErrorBanner, Input, Select } from "@/components/ui/field";
import { TransactionForm } from "@/components/forms/TransactionForm";
import { ImportMovementsModal } from "@/components/forms/ImportMovementsModal";
import { api } from "@/lib/api";
import type { BudgetRecord, LocationRecord, TransactionRecord } from "@/lib/types";
import { cn, formatDate, formatMoney } from "@/lib/utils";
import {
  matchesTransactionFilters,
  movementKind,
  paginateTransactions,
  referencedBudgetIds,
  referencedLocationIds,
  sortTransactions,
  type FlowFilter,
  type SortDirection,
  type TransactionKind,
} from "@/lib/transactionList";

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
  anchor.download = `transactions_export_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

const KIND_STYLES: Record<TransactionKind, string> = {
  income: "bg-emerald-50 text-emerald-700",
  expense: "bg-rose-50 text-rose-700",
  transfer: "bg-slate-100 text-slate-600",
};

export default function TransactionsPage(): JSX.Element {
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTransaction, setEditingTransaction] = useState<TransactionRecord | null>(null);
  const [importVariant, setImportVariant] = useState<"csv" | "money-manager" | null>(null);
  const [exporting, setExporting] = useState(false);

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
      const [transactionList, locationList, budgetList] = await Promise.all([
        api.listTransactions(),
        api.listLocations(),
        api.listBudgets(),
      ]);
      setTransactions(transactionList);
      setLocations(locationList);
      setBudgets(budgetList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load transactions");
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

  const locationFilterOptions = useMemo(() => {
    const ids = referencedLocationIds(transactions);
    return ids
      .map((id) => nameByLocationId.get(id))
      .filter((location): location is LocationRecord => location !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [transactions, nameByLocationId]);

  const budgetFilterOptions = useMemo(() => {
    const ids = referencedBudgetIds(transactions);
    return ids
      .map((id) => nameByBudgetId.get(id))
      .filter((budget): budget is BudgetRecord => budget !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [transactions, nameByBudgetId]);

  const listContext = useMemo(
    () => ({ locationById: nameByLocationId, budgetById: nameByBudgetId }),
    [nameByLocationId, nameByBudgetId],
  );

  const filters = useMemo(
    () => ({ query, flow, locationId, budgetId, dateFrom, dateTo, sort }),
    [query, flow, locationId, budgetId, dateFrom, dateTo, sort],
  );

  const filteredAndSorted = useMemo(() => {
    const matched = transactions.filter((transaction) =>
      matchesTransactionFilters(transaction, filters, listContext),
    );
    return sortTransactions(matched, sort);
  }, [transactions, filters, listContext, sort]);

  const pageInfo = useMemo(
    () => paginateTransactions(filteredAndSorted, page, pageSize),
    [filteredAndSorted, page, pageSize],
  );

  const canOpenForm = locations.length > 0 && budgets.length > 0;

  const removeTransaction = async (transaction: TransactionRecord) => {
    if (!window.confirm("Delete this movement? This cannot be undone.")) return;
    try {
      await api.deleteTransaction(transaction.id);
      setTransactions((current) => current.filter((entry) => entry.id !== transaction.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete movement");
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setError(null);
    try {
      downloadCsv(await api.exportTransactionsCsv());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export movements");
    } finally {
      setExporting(false);
    }
  };

  const shownFrom = pageInfo.total === 0 ? 0 : pageInfo.pageStart + 1;

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-slate-400">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Transactions</h1>
          <p className="text-sm text-slate-500">Atomic double-entry movements</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => void exportCsv()} loading={exporting} title="Download all movements as a CSV file">
            Export CSV
          </Button>
          <Button variant="secondary" onClick={() => setImportVariant("csv")} title="Import movements from a CSV file">
            Import CSV
          </Button>
          <Button
            variant="secondary"
            onClick={() => setImportVariant("money-manager")}
            title="Import transactions from a Money Manager .xlsx export"
          >
            Import Money Manager
          </Button>
          <Button onClick={() => setModalOpen(true)} disabled={!canOpenForm} title={canOpenForm ? undefined : "Create a location and a budget first"}>
            Record movement
          </Button>
        </div>
      </div>

      {!canOpenForm ? (
        <Card>
          <p className="text-sm text-slate-500">
            Movements require at least one internal location and one budget.{" "}
            {locations.length === 0 ? (
              <a href="/locations" className="font-medium text-indigo-600">
                Create a location
              </a>
            ) : null}
            {locations.length === 0 && budgets.length === 0 ? " and " : null}
            {budgets.length === 0 ? (
              <a href="/budgets" className="font-medium text-indigo-600">
                create a budget
              </a>
            ) : null}
            .
          </p>
        </Card>
      ) : null}

      <ErrorBanner message={error} />

      {transactions.length === 0 ? (
        <Card>
          <p className="py-12 text-center text-sm text-slate-400">No movements recorded yet.</p>
        </Card>
      ) : (
        <>
          <Card className="space-y-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-6">
              <div className="md:col-span-2">
                <Input
                  type="search"
                  placeholder="Search description, accounts, budgets…"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label="Search transactions"
                />
              </div>
              <Select value={flow} onChange={(event) => setFlow(event.target.value as FlowFilter)} aria-label="Filter by flow">
                {FLOW_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
              <Select
                value={locationId}
                onChange={(event) => setLocationId(event.target.value)}
                aria-label="Filter by location"
              >
                <option value="all">All locations</option>
                {locationFilterOptions.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.name}
                  </option>
                ))}
              </Select>
              <Select
                value={budgetId}
                onChange={(event) => setBudgetId(event.target.value)}
                aria-label="Filter by budget"
              >
                <option value="all">All budgets</option>
                {budgetFilterOptions.map((budget) => (
                  <option key={budget.id} value={budget.id}>
                    {budget.name}
                  </option>
                ))}
              </Select>
              <Input
                type="date"
                value={dateFrom}
                max={dateTo || undefined}
                onChange={(event) => setDateFrom(event.target.value)}
                aria-label="From date"
                title="From date"
              />
              <Input
                type="date"
                value={dateTo}
                min={dateFrom || undefined}
                onChange={(event) => setDateTo(event.target.value)}
                aria-label="To date"
                title="To date"
              />
              <Select
                value={sort}
                onChange={(event) => setSort(event.target.value as SortDirection)}
                aria-label="Sort order"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </Select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <label className="flex items-center gap-2 text-xs text-slate-500">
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
              <p className="text-xs text-slate-500">
                Showing {shownFrom}–{pageInfo.pageEnd} of {pageInfo.total}
              </p>
              <div className="flex items-center gap-1">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  Previous
                </Button>
                <span className="px-2 text-xs text-slate-500">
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
            </div>
          </Card>

          <Card className="p-0">
            {pageInfo.rows.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-400">No movements match your filters.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400">
                      <th className="px-5 py-3 font-medium">Date</th>
                      <th className="px-5 py-3 font-medium">Flow</th>
                      <th className="px-5 py-3 font-medium">Description</th>
                      <th className="px-5 py-3 text-right font-medium">Amount</th>
                      <th className="px-5 py-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pageInfo.rows.map((transaction) => {
                      const sourceLocation = nameByLocationId.get(transaction.source_location);
                      const destinationLocation = nameByLocationId.get(transaction.destination_location);
                      const sourceBudget = nameByBudgetId.get(transaction.source_budget);
                      const destinationBudget = nameByBudgetId.get(transaction.destination_budget);
                      const kind = movementKind(transaction, nameByLocationId);

                      return (
                        <tr key={transaction.id} className="hover:bg-slate-50">
                          <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                            {formatDate(transaction.transaction_date)}
                          </td>
                          <td className="px-5 py-3">
                            <div className="flex items-center gap-2">
                              <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium capitalize", KIND_STYLES[kind])}>
                                {kind}
                              </span>
                              <span className="text-slate-700">
                                {sourceLocation?.name ?? "?"}
                                <span className="mx-1 text-slate-400">→</span>
                                {destinationLocation?.name ?? "?"}
                              </span>
                            </div>
                            <span className="mt-0.5 block text-xs text-slate-400">
                              {sourceBudget?.name ?? "?"} / {destinationBudget?.name ?? "?"}
                            </span>
                          </td>
                          <td className="max-w-[220px] truncate px-5 py-3 text-slate-500">
                            {transaction.description || "—"}
                          </td>
                          <td
                            className={cn(
                              "whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums",
                              kind === "income"
                                ? "text-emerald-600"
                                : kind === "expense"
                                  ? "text-rose-600"
                                  : "text-slate-700",
                            )}
                          >
                            {formatMoney(transaction.amount)}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 text-right">
                            <button
                              className="text-xs font-medium text-slate-500 transition hover:text-indigo-600"
                              onClick={() => setEditingTransaction(transaction)}
                            >
                              Edit
                            </button>
                            <button
                              className="ml-3 text-xs font-medium text-slate-400 transition hover:text-red-600"
                              onClick={() => void removeTransaction(transaction)}
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {modalOpen ? (
        <TransactionForm
          locations={locations}
          budgets={budgets}
          onCreated={() => void load()}
          onClose={() => setModalOpen(false)}
        />
      ) : null}

      {editingTransaction ? (
        <TransactionForm
          key={editingTransaction.id}
          locations={locations}
          budgets={budgets}
          transaction={editingTransaction}
          onCreated={() => undefined}
          onUpdated={() => void load()}
          onClose={() => setEditingTransaction(null)}
        />
      ) : null}

      {importVariant ? (
        <ImportMovementsModal
          variant={importVariant}
          onClose={() => setImportVariant(null)}
          onImported={() => void load()}
        />
      ) : null}
    </div>
  );
}
