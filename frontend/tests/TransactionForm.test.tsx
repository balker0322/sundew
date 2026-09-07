import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TransactionForm } from "@/components/forms/TransactionForm";
import { api } from "@/lib/api";
import type { BudgetRecord, LocationRecord, TransactionRecord } from "@/lib/types";

const location = (id: string, name: string, type: LocationRecord["type"]): LocationRecord => ({
  id,
  user: "user-1",
  name,
  type,
  is_active: true,
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
});

const budget = (id: string, name: string): BudgetRecord => ({
  id,
  user: "user-1",
  name,
  parent: null,
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
});

describe("TransactionForm", () => {
  it("requires all four ledger nodes when none exist yet", () => {
    render(<TransactionForm locations={[]} budgets={[]} onCreated={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /save movement/i }));
    expect(
      screen.getByText("All four ledger nodes (source/destination location & budget) are required."),
    ).toBeInTheDocument();
  });

  it("requires a non-zero amount when nodes are configured", () => {
    const locations = [
      location("internal-1", "Checking", "internal"),
      location("income-1", "Salary", "income"),
      location("expense-1", "Shops", "expense"),
    ];
    const budgets = [budget("bud-1", "Available")];

    render(
      <TransactionForm locations={locations} budgets={budgets} onCreated={vi.fn()} onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /save movement/i }));
    expect(screen.getByText("Enter a non-zero amount (positive or negative).")).toBeInTheDocument();
  });

  it("creates a double-entry expense movement on submit", async () => {
    const locations = [
      location("internal-1", "Checking", "internal"),
      location("income-1", "Salary", "income"),
      location("expense-1", "Shops", "expense"),
    ];
    const budgets = [budget("bud-1", "Available"), budget("bud-2", "Food")];
    const created: TransactionRecord = {
      id: "tx-1",
      transaction_date: "2026-09-01T09:00:00.000Z",
      amount: "12.34",
      source_location: "internal-1",
      source_budget: "bud-1",
      destination_location: "expense-1",
      destination_budget: "bud-1",
      description: "coffee",
      created: "2026-09-01T09:00:00.000Z",
      updated: "2026-09-01T09:00:00.000Z",
    };
    const createSpy = vi.spyOn(api, "createTransaction").mockResolvedValue(created);
    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(
      <TransactionForm locations={locations} budgets={budgets} onCreated={onCreated} onClose={onClose} />,
    );

    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "12.34" } });
    fireEvent.change(screen.getByLabelText("Description (optional)"), { target: { value: "coffee" } });
    fireEvent.click(screen.getByRole("button", { name: /save movement/i }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    expect(onClose).toHaveBeenCalled();
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: "12.34",
        source_location: "internal-1",
        source_budget: "bud-1",
        destination_location: "expense-1",
        destination_budget: "bud-1",
        description: "coffee",
      }),
    );
  });
});
