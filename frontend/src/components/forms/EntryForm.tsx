"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { ErrorBanner, Field, Input, Select } from "@/components/ui/field";
import type {
  BudgetRecord,
  CommodityRecord,
  LocationRecord,
  EntryPayload,
  EntryRecord,
} from "@/lib/types";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/utils";

const SMALL_BALANCE_THRESHOLD = 0.1;

function toLocalInputValue(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function EntryForm({
  locations,
  budgets,
  commodities = [],
  baseCurrency = "USD",
  locationBalances = {},
  budgetBalances = {},
  entry = null,
  onCreated,
  onUpdated,
  onClose,
}: {
  locations: LocationRecord[];
  budgets: BudgetRecord[];
  commodities?: CommodityRecord[];
  baseCurrency?: string;
  locationBalances?: Record<string, number>;
  budgetBalances?: Record<string, number>;
  entry?: EntryRecord | null;
  onCreated: (entry: EntryRecord) => void;
  onUpdated?: (entry: EntryRecord) => void;
  onClose: () => void;
}): JSX.Element {
  const isEditing = entry !== null;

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
    entry ? toLocalInputValue(new Date(entry.transaction_date)) : nowValue,
  );
  const [description, setDescription] = useState(entry?.description ?? "");

  const [sourceLocation, setSourceLocation] = useState(entry?.source_location ?? firstInternal?.id ?? "");
  const [sourceBudget, setSourceBudget] = useState(entry?.source_budget ?? firstBudget?.id ?? "");
  const [sourceCommodity, setSourceCommodity] = useState(
    entry?.source_commodity ?? baseCommodityId,
  );
  const [sourceAmount, setSourceAmount] = useState(entry?.source_amount ?? "");

  const [destinationLocation, setDestinationLocation] = useState(
    entry?.destination_location ?? firstExpense?.id ?? firstInternal?.id ?? "",
  );
  const [destinationBudget, setDestinationBudget] = useState(
    entry?.destination_budget ?? firstBudget?.id ?? "",
  );
  const [destinationCommodity, setDestinationCommodity] = useState(
    entry?.destination_commodity ?? baseCommodityId,
  );
  const [destinationAmount, setDestinationAmount] = useState(entry?.destination_amount ?? "");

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

  const optionLabel = (name: string, balance: number | undefined): string =>
    balance === undefined ? name : `${name} · ${formatMoney(balance)}`;

  const renderOptions = (
    items: Array<{ id: string; name: string }>,
    balances: Record<string, number>,
  ): JSX.Element => {
    const hasBalances = items.some((item) => balances[item.id] !== undefined);
    const sorted = [...items].sort((a, b) => {
      const diff = (balances[b.id] ?? 0) - (balances[a.id] ?? 0);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });
    const significant = hasBalances
      ? sorted.filter((item) => Math.abs(balances[item.id] ?? 0) >= SMALL_BALANCE_THRESHOLD)
      : sorted;
    const small = hasBalances
      ? sorted.filter((item) => Math.abs(balances[item.id] ?? 0) < SMALL_BALANCE_THRESHOLD)
      : [];
    return (
      <>
        {significant.map((item) => (
          <option key={item.id} value={item.id}>
            {optionLabel(item.name, balances[item.id])}
          </option>
        ))}
        {small.length > 0 && significant.length > 0 ? (
          <option key="__small__" value="__small__" disabled>
            — Small balances —
          </option>
        ) : null}
        {small.map((item) => (
          <option key={item.id} value={item.id}>
            {optionLabel(item.name, balances[item.id])}
          </option>
        ))}
      </>
    );
  };

  const locationOptions = (label: string, group: LocationRecord[]) => {
    if (group.length === 0) return null;
    return <optgroup label={label}>{renderOptions(group, locationBalances)}</optgroup>;
  };

  const commodityOptions = () =>
    commodities.map((commodity) => (
      <option key={commodity.id} value={commodity.id}>
        {commodity.symbol} — {commodity.name}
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

    const payload: EntryPayload = {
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
        const updated = await api.updateEntry(entry.id, payload);
        onUpdated?.(updated);
      } else {
        const created = await api.createEntry(payload);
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
            {renderOptions(budgets, budgetBalances)}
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
