"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorBanner, Field, Input, Select } from "@/components/ui/field";
import type {
  BudgetRecord,
  CommodityRecord,
  LocationRecord,
  TransactionPayload,
  TransactionRecord,
} from "@/lib/types";
import { api } from "@/lib/api";

function toLocalInputValue(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function TransactionForm({
  locations,
  budgets,
  commodities = [],
  baseCurrency = "USD",
  transaction = null,
  onCreated,
  onUpdated,
  onClose,
}: {
  locations: LocationRecord[];
  budgets: BudgetRecord[];
  commodities?: CommodityRecord[];
  baseCurrency?: string;
  transaction?: TransactionRecord | null;
  onCreated: (transaction: TransactionRecord) => void;
  onUpdated?: (transaction: TransactionRecord) => void;
  onClose: () => void;
}): JSX.Element {
  const isEditing = transaction !== null;

  const baseCommodityId = useMemo(
    () => commodities.find((commodity) => commodity.symbol === baseCurrency)?.id ?? commodities[0]?.id ?? "",
    [commodities, baseCurrency],
  );
  const symbolOf = (id: string | null): string =>
    commodities.find((commodity) => commodity.id === id)?.symbol ?? (id === baseCommodityId ? baseCurrency : "");

  const firstInternal = locations.find((location) => location.type === "internal");
  const firstExpense = locations.find((location) => location.type === "expense");
  const firstBudget = budgets[0];

  const nowValue = toLocalInputValue(new Date());

  const [dateValue, setDateValue] = useState(
    transaction ? toLocalInputValue(new Date(transaction.transaction_date)) : nowValue,
  );
  const [description, setDescription] = useState(transaction?.description ?? "");

  const [sourceLocation, setSourceLocation] = useState(transaction?.source_location ?? firstInternal?.id ?? "");
  const [sourceBudget, setSourceBudget] = useState(transaction?.source_budget ?? firstBudget?.id ?? "");
  const [sourceCommodity, setSourceCommodity] = useState(
    transaction?.source_commodity ?? baseCommodityId,
  );
  const [sourceAmount, setSourceAmount] = useState(transaction?.source_amount ?? "");

  const [destinationLocation, setDestinationLocation] = useState(
    transaction?.destination_location ?? firstExpense?.id ?? firstInternal?.id ?? "",
  );
  const [destinationBudget, setDestinationBudget] = useState(
    transaction?.destination_budget ?? firstBudget?.id ?? "",
  );
  const [destinationCommodity, setDestinationCommodity] = useState(
    transaction?.destination_commodity ?? baseCommodityId,
  );
  const [destinationAmount, setDestinationAmount] = useState(transaction?.destination_amount ?? "");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locationsByType = useMemo(
    () => ({
      internal: locations.filter((location) => location.type === "internal"),
      income: locations.filter((location) => location.type === "income"),
      expense: locations.filter((location) => location.type === "expense"),
      system: locations.filter((location) => location.type === "system"),
    }),
    [locations],
  );

  const locationOptions = (label: string, entries: LocationRecord[]) => (
    <optgroup label={label}>
      {entries.map((location) => (
        <option key={location.id} value={location.id}>
          {location.name}
        </option>
      ))}
    </optgroup>
  );

  const commodityOptions = () =>
    commodities.map((commodity) => (
      <option key={commodity.id} value={commodity.id}>
        {commodity.symbol}
      </option>
    ));

  const handleSubmit = async () => {
    const parsedSource = Number.parseFloat(sourceAmount);
    const parsedDestination = Number.parseFloat(destinationAmount);
    if (!sourceLocation || !sourceBudget || !destinationLocation || !destinationBudget) {
      setError("All four ledger nodes (source/destination location & budget) are required.");
      return;
    }
    if (!Number.isFinite(parsedSource) || parsedSource <= 0) {
      setError("Enter a positive source quantity.");
      return;
    }
    if (!Number.isFinite(parsedDestination) || parsedDestination <= 0) {
      setError("Enter a positive destination quantity.");
      return;
    }
    if (sourceCommodity && sourceCommodity === destinationCommodity && parsedSource !== parsedDestination) {
      setError("A same-commodity entry must balance: both quantities must match.");
      return;
    }

    const payload: TransactionPayload = {
      transaction_date: new Date(dateValue).toISOString(),
      source_location: sourceLocation,
      source_budget: sourceBudget,
      source_commodity: sourceCommodity || null,
      source_amount: parsedSource.toString(),
      destination_location: destinationLocation,
      destination_budget: destinationBudget,
      destination_commodity: destinationCommodity || null,
      destination_amount: parsedDestination.toString(),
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
      setError(err instanceof Error ? err.message : `Failed to ${isEditing ? "update" : "create"} entry`);
    } finally {
      setSubmitting(false);
    }
  };

  const side = (
    title: string,
    locationId: string,
    setLocation: (value: string) => void,
    budgetId: string,
    setBudget: (value: string) => void,
    commodityId: string,
    setCommodity: (value: string) => void,
    amount: string,
    setAmount: (value: string) => void,
    label: string,
  ) => {
    const prefix = label.toLowerCase();
    return (
      <div className="space-y-4 rounded-lg border border-slate-200 dark:border-slate-700 p-4">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">{title}</p>
        <Field label={`${label} location`} htmlFor={`${prefix}_location`}>
          <Select id={`${prefix}_location`} value={locationId} onChange={(event) => setLocation(event.target.value)}>
            {locationOptions("Internal accounts", locationsByType.internal)}
            {locationOptions("Income sources", locationsByType.income)}
            {locationOptions("Expense sinks", locationsByType.expense)}
            {locationOptions("System (off-books)", locationsByType.system)}
          </Select>
        </Field>
        <Field label={`${label} budget`} htmlFor={`${prefix}_budget`}>
          <Select id={`${prefix}_budget`} value={budgetId} onChange={(event) => setBudget(event.target.value)}>
            {budgets.map((budget) => (
              <option key={budget.id} value={budget.id}>
                {budget.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={`${label} commodity`} htmlFor={`${prefix}_commodity`}>
          <Select
            id={`${prefix}_commodity`}
            value={commodityId}
            onChange={(event) => setCommodity(event.target.value)}
          >
            {commodityOptions()}
          </Select>
        </Field>
        <Field
          label={`${label} quantity${symbolOf(commodityId) ? ` (${symbolOf(commodityId)})` : ""}`}
          htmlFor={`${prefix}_amount`}
        >
          <Input
            id={`${prefix}_amount`}
            type="number"
            step="any"
            min="0"
            placeholder="0"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </Field>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 dark:bg-slate-950/80 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-3xl overflow-y-auto rounded-xl bg-white dark:bg-slate-900 p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            {isEditing ? "Edit entry" : "Add entry"}
          </h2>
          <button className="text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Date" htmlFor="transaction_date">
            <Input
              id="transaction_date"
              type="datetime-local"
              value={dateValue}
              onChange={(event) => setDateValue(event.target.value)}
            />
          </Field>
          <Field label="Note (optional)" htmlFor="description">
            <Input
              id="description"
              placeholder="e.g. Grocery run"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {side(
            "Source (leaves)",
            sourceLocation,
            setSourceLocation,
            sourceBudget,
            setSourceBudget,
            sourceCommodity,
            setSourceCommodity,
            sourceAmount,
            setSourceAmount,
            "Source",
          )}
          {side(
            "Destination (arrives)",
            destinationLocation,
            setDestinationLocation,
            destinationBudget,
            setDestinationBudget,
            destinationCommodity,
            setDestinationCommodity,
            destinationAmount,
            setDestinationAmount,
            "Destination",
          )}
        </div>

        <div className="mt-5">
          <ErrorBanner message={error} />
        </div>

        <div className="mt-5 flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} loading={submitting}>
            {isEditing ? "Save changes" : "Save entry"}
          </Button>
        </div>
      </div>
    </div>
  );
}
