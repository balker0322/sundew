"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorBanner, Field, Input, Select } from "@/components/ui/field";
import type { BudgetRecord, LocationRecord, TransactionPayload, TransactionRecord } from "@/lib/types";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";

type MovementKind = "expense" | "income";

function toLocalInputValue(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function TransactionForm({
  locations,
  budgets,
  transaction = null,
  onCreated,
  onUpdated,
  onClose,
}: {
  locations: LocationRecord[];
  budgets: BudgetRecord[];
  transaction?: TransactionRecord | null;
  onCreated: (transaction: TransactionRecord) => void;
  onUpdated?: (transaction: TransactionRecord) => void;
  onClose: () => void;
}): JSX.Element {
  const isEditing = transaction !== null;

  const locationTypeOf = useMemo(
    () => (locationId: string) => locations.find((location) => location.id === locationId)?.type,
    [locations],
  );

  const editingLocationIds = isEditing ? [transaction.source_location, transaction.destination_location] : [];
  const editingBudgetIds = isEditing ? [transaction.source_budget, transaction.destination_budget] : [];
  const needsExcludedNodes = isEditing
    ? editingLocationIds.some((id) => locations.find((location) => location.id === id)?.is_active === false) ||
      editingBudgetIds.some((id) => budgets.find((budget) => budget.id === id)?.is_active === false)
    : false;

  const [includeExcluded, setIncludeExcluded] = useState(needsExcludedNodes);
  const selectableLocations = useMemo(
    () => (includeExcluded ? locations : locations.filter((location) => location.is_active !== false)),
    [locations, includeExcluded],
  );
  const selectableBudgets = useMemo(
    () => (includeExcluded ? budgets : budgets.filter((budget) => budget.is_active !== false)),
    [budgets, includeExcluded],
  );

  const internalLocation = selectableLocations.find((location) => location.type === "internal");
  const incomeLocation = selectableLocations.find((location) => location.type === "income");
  const expenseLocation = selectableLocations.find((location) => location.type === "expense");
  const firstBudget = selectableBudgets[0];

  const sourceType = transaction ? locationTypeOf(transaction.source_location) : undefined;
  const destinationType = transaction ? locationTypeOf(transaction.destination_location) : undefined;
  const editingKind: MovementKind =
    destinationType === "expense" ? "expense" : sourceType === "income" ? "income" : "expense";

  const nowValue = toLocalInputValue(new Date());
  const initialDateValue = transaction
    ? toLocalInputValue(new Date(transaction.transaction_date))
    : nowValue;

  const [kind, setKind] = useState<MovementKind>(editingKind);
  const [amount, setAmount] = useState(transaction?.amount ?? "");
  const [dateValue, setDateValue] = useState(initialDateValue);
  const [description, setDescription] = useState(transaction?.description ?? "");

  const [sourceLocation, setSourceLocation] = useState(
    transaction?.source_location ?? internalLocation?.id ?? "",
  );
  const [sourceBudget, setSourceBudget] = useState(
    transaction?.source_budget ?? firstBudget?.id ?? "",
  );
  const [destinationLocation, setDestinationLocation] = useState(
    transaction?.destination_location ?? expenseLocation?.id ?? "",
  );
  const [destinationBudget, setDestinationBudget] = useState(
    transaction?.destination_budget ?? firstBudget?.id ?? "",
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locationsByType = useMemo(
    () => ({
      internal: selectableLocations.filter((location) => location.type === "internal"),
      income: selectableLocations.filter((location) => location.type === "income"),
      expense: selectableLocations.filter((location) => location.type === "expense"),
    }),
    [selectableLocations],
  );

  useEffect(() => {
    if (isEditing) return;
    const budget = selectableBudgets[0];
    if (kind === "expense") {
      setSourceLocation(internalLocation?.id ?? "");
      setDestinationLocation(expenseLocation?.id ?? "");
    } else {
      setSourceLocation(incomeLocation?.id ?? "");
      setDestinationLocation(internalLocation?.id ?? "");
    }
    if (budget) {
      setSourceBudget(budget.id);
      setDestinationBudget(budget.id);
    }
  }, [kind, selectableBudgets, internalLocation?.id, incomeLocation?.id, expenseLocation?.id, isEditing]);

  const toggleKind = (next: MovementKind) => {
    setKind(next);
    setError(null);
  };

  const handleSubmit = async () => {
    const parsedAmount = Number.parseFloat(amount);
    if (!sourceLocation || !sourceBudget || !destinationLocation || !destinationBudget) {
      setError("All four ledger nodes (source/destination location & budget) are required.");
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount === 0) {
      setError("Enter a non-zero amount (positive or negative).");
      return;
    }

    const payload: TransactionPayload = {
      transaction_date: new Date(dateValue).toISOString(),
      amount: parsedAmount.toFixed(2),
      source_location: sourceLocation,
      source_budget: sourceBudget,
      destination_location: destinationLocation,
      destination_budget: destinationBudget,
      description: description.trim() || null,
    };

    setSubmitting(true);
    setError(null);
    try {
      if (isEditing) {
        const updated = await api.updateTransaction(transaction.id, payload);
        onUpdated?.(updated);
      } else {
        const created = await api.createTransaction(payload);
        onCreated(created);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${isEditing ? "update" : "create"} transaction`);
    } finally {
      setSubmitting(false);
    }
  };

  const locationOptions = (label: string, entries: LocationRecord[]) => (
    <optgroup label={label}>
      {entries.map((location) => (
        <option key={location.id} value={location.id}>
          {location.name}
        </option>
      ))}
    </optgroup>
  );

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 dark:bg-slate-950/80 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-2xl overflow-y-auto rounded-xl bg-white dark:bg-slate-900 p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{isEditing ? "Edit movement" : "Record a movement"}</h2>
          <button className="text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        {!isEditing ? (
          <div className="mb-5 grid grid-cols-2 gap-2 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            {(["expense", "income"] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => toggleKind(option)}
                className={cn(
                  "rounded-md px-3 py-2 text-sm font-medium capitalize transition",
                  kind === option ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm" : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200",
                )}
              >
                {option}
              </button>
            ))}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Amount" htmlFor="amount">
            <Input
              id="amount"
              type="number"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </Field>
          <Field label="Date" htmlFor="transaction_date">
            <Input
              id="transaction_date"
              type="datetime-local"
              value={dateValue}
              onChange={(event) => setDateValue(event.target.value)}
            />
          </Field>

          <Field label="Source location" htmlFor="source_location" hint="Where the money leaves from">
            <Select id="source_location" value={sourceLocation} onChange={(event) => setSourceLocation(event.target.value)}>
              {locationOptions("Internal accounts", locationsByType.internal)}
              {locationOptions("Income sources", locationsByType.income)}
              {locationOptions("Expense sinks", locationsByType.expense)}
            </Select>
          </Field>
          <Field label="Destination location" htmlFor="destination_location" hint="Where the money arrives at">
            <Select
              id="destination_location"
              value={destinationLocation}
              onChange={(event) => setDestinationLocation(event.target.value)}
            >
              {locationOptions("Internal accounts", locationsByType.internal)}
              {locationOptions("Income sources", locationsByType.income)}
              {locationOptions("Expense sinks", locationsByType.expense)}
            </Select>
          </Field>

          <Field label="Source budget" htmlFor="source_budget" hint="Budget the money is drawn from">
            <Select id="source_budget" value={sourceBudget} onChange={(event) => setSourceBudget(event.target.value)}>
              {selectableBudgets.map((budget) => (
                <option key={budget.id} value={budget.id}>
                  {budget.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Destination budget" htmlFor="destination_budget" hint="Budget the money is credited to">
            <Select
              id="destination_budget"
              value={destinationBudget}
              onChange={(event) => setDestinationBudget(event.target.value)}
            >
              {selectableBudgets.map((budget) => (
                <option key={budget.id} value={budget.id}>
                  {budget.name}
                </option>
              ))}
            </Select>
          </Field>

          <div className="sm:col-span-2">
            <Field label="Description (optional)" htmlFor="description">
              <Input
                id="description"
                placeholder="e.g. Grocery run"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>
          </div>
        </div>

        <div className="mt-5">
          <ErrorBanner message={error} />
        </div>

        {!isEditing ? (
          <label className="mt-4 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 dark:text-indigo-400"
              checked={includeExcluded}
              onChange={(event) => setIncludeExcluded(event.target.checked)}
            />
            Include excluded (hidden) locations &amp; budgets
          </label>
        ) : null}

        <div className="mt-5 flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting}>
            {isEditing ? "Save changes" : "Save movement"}
          </Button>
        </div>
      </div>
    </div>
  );
}
