"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner, Field, Input, Select } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { BudgetRecord } from "@/lib/types";
import { cleanName } from "@/lib/utils";

export default function BudgetsPage(): JSX.Element {
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [parent, setParent] = useState<string>("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setBudgets(await api.listBudgets());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load budgets");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = cleanName(name);
    if (!cleaned) {
      setError("Name contains no valid characters");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const created = await api.createBudget({ name: cleaned, parent: parent || null });
      setBudgets((current) => [...current, created]);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create budget");
    } finally {
      setCreating(false);
    }
  };

  const remove = async (budget: BudgetRecord) => {
    if (!window.confirm(`Delete budget "${budget.name}"?`)) return;
    try {
      await api.deleteBudget(budget.id);
      setBudgets((current) => current.filter((entry) => entry.id !== budget.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete budget");
    }
  };

  const toggleActive = async (budget: BudgetRecord) => {
    try {
      const updated = await api.updateBudget(budget.id, { is_active: !(budget.is_active ?? true) });
      setBudgets((current) => current.map((entry) => (entry.id === updated.id ? updated : entry)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update budget");
    }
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
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Budgets</h1>
        <p className="text-sm text-slate-500">Virtual allocations and categorisation nodes.</p>
      </div>

      <ErrorBanner message={error} />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader title="Add budget" />
          <form className="space-y-4" onSubmit={handleCreate}>
            <Field label="Name" htmlFor="budget_name">
              <Input
                id="budget_name"
                required
                placeholder="e.g. Groceries"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field label="Parent (optional)" htmlFor="budget_parent">
              <Select id="budget_parent" value={parent} onChange={(event) => setParent(event.target.value)}>
                <option value="">No parent</option>
                {budgets.map((budget) => (
                  <option key={budget.id} value={budget.id}>
                    {budget.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Button type="submit" loading={creating}>
              Create budget
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Your budgets" />
          {budgets.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">No budgets yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {budgets.map((budget) => {
                const parentName = budget.parent ? budgets.find((entry) => entry.id === budget.parent)?.name : null;
                return (
                  <li key={budget.id} className="flex items-center justify-between gap-3 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-800">{budget.name}</span>
                      {parentName ? <span className="ml-1 text-xs text-slate-400">under {parentName}</span> : null}
                      {budget.is_active === false ? (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
                          excluded
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        className="text-xs font-medium text-slate-500 transition hover:text-indigo-600"
                        onClick={() => void toggleActive(budget)}
                      >
                        {budget.is_active === false ? "Include" : "Exclude"}
                      </button>
                      <button
                        className="text-xs font-medium text-slate-400 transition hover:text-red-600"
                        onClick={() => void remove(budget)}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
