"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, ErrorBanner } from "@/components/ui/field";
import { TransactionForm } from "@/components/forms/TransactionForm";
import { ImportMovementsModal } from "@/components/forms/ImportMovementsModal";
import { api } from "@/lib/api";
import type { BudgetRecord, LocationRecord, TransactionRecord } from "@/lib/types";
import { cn, formatDate, formatMoney } from "@/lib/utils";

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

export default function TransactionsPage(): JSX.Element {
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [importVariant, setImportVariant] = useState<"csv" | "money-manager" | null>(null);
  const [exporting, setExporting] = useState(false);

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

  const nameByLocationId = useMemo(() => new Map(locations.map((location) => [location.id, location])), [locations]);
  const nameByBudgetId = useMemo(() => new Map(budgets.map((budget) => [budget.id, budget])), [budgets]);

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

  const movementKind = (transaction: TransactionRecord): "income" | "expense" | "transfer" => {
    const destination = nameByLocationId.get(transaction.destination_location);
    const source = nameByLocationId.get(transaction.source_location);
    if (destination?.type === "expense") return "expense";
    if (source?.type === "income") return "income";
    return "transfer";
  };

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

      <Card className="p-0">
        {transactions.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-400">No movements recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3 font-medium">Date</th>
                  <th className="px-5 py-3 font-medium">Flow</th>
                  <th className="px-5 py-3 font-medium">Description</th>
                  <th className="px-5 py-3 text-right font-medium">Amount</th>
                  <th className="px-5 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((transaction) => {
                  const sourceLocation = nameByLocationId.get(transaction.source_location);
                  const destinationLocation = nameByLocationId.get(transaction.destination_location);
                  const sourceBudget = nameByBudgetId.get(transaction.source_budget);
                  const destinationBudget = nameByBudgetId.get(transaction.destination_budget);
                  const kind = movementKind(transaction);

                  return (
                    <tr key={transaction.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                        {formatDate(transaction.transaction_date)}
                      </td>
                      <td className="px-5 py-3">
                        <span className="text-slate-700">
                          {sourceLocation?.name ?? "?"}
                          <span className="mx-1 text-slate-400">→</span>
                          {destinationLocation?.name ?? "?"}
                        </span>
                        <span className="ml-2 text-xs text-slate-400">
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
                      <td className="px-5 py-3 text-right">
                        <button
                          className="text-xs font-medium text-slate-400 transition hover:text-red-600"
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

      {modalOpen ? (
        <TransactionForm
          locations={locations}
          budgets={budgets}
          onCreated={() => void load()}
          onClose={() => setModalOpen(false)}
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
