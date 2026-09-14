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
  liquid: true,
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

const transaction = (overrides: Partial<TransactionRecord> = {}): TransactionRecord => ({
  id: "tx-1",
  transaction_date: "2026-09-01T04:00:00.000Z",
  amount: "12.34",
  base_amount: "12.34",
  source_location: "internal-1",
  source_budget: "bud-1",
  source_commodity: null,
  source_amount: "12.34",
  destination_location: "expense-1",
  destination_budget: "bud-1",
  destination_commodity: null,
  destination_amount: "12.34",
  description: "coffee",
  created: "2026-09-01T04:00:00.000Z",
  updated: "2026-09-01T04:00:00.000Z",
  ...overrides,
});

describe("TransactionForm", () => {
  it("requires all four ledger nodes when none exist yet", () => {
    render(<TransactionForm locations={[]} budgets={[]} onCreated={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /save entry/i }));
    expect(
      screen.getByText("All four ledger nodes (source/destination location & budget) are required."),
    ).toBeInTheDocument();
  });

  it("requires positive quantities when nodes are configured", () => {
    const locations = [
      location("internal-1", "Checking", "internal"),
      location("income-1", "Salary", "income"),
      location("expense-1", "Shops", "expense"),
    ];
    const budgets = [budget("bud-1", "Available")];

    render(
      <TransactionForm locations={locations} budgets={budgets} onCreated={vi.fn()} onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /save entry/i }));
    expect(screen.getByText("Enter a positive source quantity.")).toBeInTheDocument();
  });

  it("creates a general entry with both sides on submit", async () => {
    const locations = [
      location("internal-1", "Checking", "internal"),
      location("income-1", "Salary", "income"),
      location("expense-1", "Shops", "expense"),
    ];
    const budgets = [budget("bud-1", "Available"), budget("bud-2", "Food")];
    const created: TransactionRecord = transaction({ id: "tx-1", description: "coffee" });
    const createSpy = vi.spyOn(api, "createTransaction").mockResolvedValue(created);
    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(
      <TransactionForm locations={locations} budgets={budgets} onCreated={onCreated} onClose={onClose} />,
    );

    fireEvent.change(screen.getByLabelText(/source quantity/i), { target: { value: "12.34" } });
    fireEvent.change(screen.getByLabelText(/destination quantity/i), { target: { value: "12.34" } });
    fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value: "coffee" } });
    fireEvent.click(screen.getByRole("button", { name: /save entry/i }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    expect(onClose).toHaveBeenCalled();
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        source_amount: "12.34",
        source_location: "internal-1",
        source_budget: "bud-1",
        destination_amount: "12.34",
        destination_location: "expense-1",
        destination_budget: "bud-1",
        description: "coffee",
      }),
    );
  });

  it("always lists system locations and every budget", () => {
    const locations = [
      location("internal-1", "Checking", "internal"),
      location("system-1", "Reconciler", "system"),
      location("income-1", "Salary", "income"),
      location("expense-1", "Shops", "expense"),
    ];
    const budgets = [budget("bud-1", "Available"), budget("bud-2", "Parked")];

    render(
      <TransactionForm locations={locations} budgets={budgets} onCreated={vi.fn()} onClose={vi.fn()} />,
    );

    const sourceSelect = screen.getByLabelText("Source location") as HTMLSelectElement;
    const optionNames = () => Array.from(sourceSelect.options).map((option) => option.text);
    expect(optionNames()).toContain("Reconciler");

    const budgetSelect = screen.getByLabelText("Source budget") as HTMLSelectElement;
    const budgetNames = () => Array.from(budgetSelect.options).map((option) => option.text);
    expect(budgetNames()).toEqual(expect.arrayContaining(["Available", "Parked"]));

    // The old "Include excluded" toggle no longer exists: budgets are always
    // included and system locations are always selectable.
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("pre-fills fields and updates an existing entry on submit", async () => {
    const locations = [
      location("internal-1", "Checking", "internal"),
      location("income-1", "Salary", "income"),
      location("expense-1", "Shops", "expense"),
    ];
    const budgets = [budget("bud-1", "Available")];
    const existing = transaction();
    const updated: TransactionRecord = { ...existing, source_amount: "9.99", destination_amount: "9.99", description: "lunch" };
    const updateSpy = vi.spyOn(api, "updateTransaction").mockResolvedValue(updated);
    const onUpdated = vi.fn();
    const onClose = vi.fn();

    render(
      <TransactionForm
        locations={locations}
        budgets={budgets}
        transaction={existing}
        onCreated={vi.fn()}
        onUpdated={onUpdated}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole("heading", { name: /edit entry/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/source quantity/i)).toHaveValue(12.34);
    expect(screen.getByLabelText(/destination quantity/i)).toHaveValue(12.34);
    expect(screen.getByLabelText("Source location")).toHaveValue("internal-1");
    expect(screen.getByLabelText("Destination location")).toHaveValue("expense-1");
    expect(screen.getByLabelText("Note (optional)")).toHaveValue("coffee");

    fireEvent.change(screen.getByLabelText(/source quantity/i), { target: { value: "9.99" } });
    fireEvent.change(screen.getByLabelText(/destination quantity/i), { target: { value: "9.99" } });
    fireEvent.change(screen.getByLabelText("Note (optional)"), { target: { value: "lunch" } });
    fireEvent.click(screen.getByRole("button", { name: /save changes/i }));

    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(updated));
    expect(onClose).toHaveBeenCalled();
    expect(updateSpy).toHaveBeenCalledWith(
      "tx-1",
      expect.objectContaining({
        source_amount: "9.99",
        destination_amount: "9.99",
        description: "lunch",
        source_location: "internal-1",
        source_budget: "bud-1",
        destination_location: "expense-1",
        destination_budget: "bud-1",
      }),
    );
    expect(updateSpy).not.toHaveBeenCalledWith("tx-1", expect.objectContaining({ transaction_date: undefined }));
  });
});
