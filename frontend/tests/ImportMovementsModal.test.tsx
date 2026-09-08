import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImportMovementsModal } from "@/components/forms/ImportMovementsModal";
import { api } from "@/lib/api";
import type { ImportPreview, ImportResult } from "@/lib/types";

const PREVIEW: ImportPreview = {
  file_name: "migration.csv",
  total_rows: 2,
  rows_to_create: 2,
  rows_to_skip_duplicates: 0,
  rows_to_skip_zero: 0,
  invalid_rows: [],
  existing_locations: [],
  new_locations: [
    { name: "Gcash", suggested_type: "internal" },
    { name: "Expense", suggested_type: "expense" },
    { name: "Income", suggested_type: "income" },
  ],
  budgets_to_create: ["Weekly Budget", "Payroll"],
};

const RESULT: ImportResult = {
  created: 2,
  skipped_duplicates: 0,
  skipped_zero: 0,
  failed: [],
  created_locations: ["Gcash", "Expense"],
  created_budgets: ["Weekly Budget"],
};

describe("ImportMovementsModal", () => {
  const file = new File(["csv"], "migration.csv", { type: "text/csv" });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("previews a file and commits with the selected location types", async () => {
    const previewSpy = vi.spyOn(api, "previewTransactionsImport").mockResolvedValue(PREVIEW);
    const importSpy = vi.spyOn(api, "importTransactions").mockResolvedValue(RESULT);
    const onImported = vi.fn();

    render(<ImportMovementsModal onClose={vi.fn()} onImported={onImported} />);

    const input = screen.getByText(/choose a csv file/i).closest("label")?.querySelector("input[type='file']");
    expect(input).not.toBeNull();
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    await waitFor(() => expect(previewSpy).toHaveBeenCalledWith(file));
    expect(screen.getByText(/2 to import/i)).toBeInTheDocument();
    expect(screen.getByText(/Weekly Budget, Payroll/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Type for Gcash")).toHaveValue("internal");
    expect(screen.getByLabelText("Type for Expense")).toHaveValue("expense");
    expect(screen.getByLabelText("Type for Income")).toHaveValue("income");

    fireEvent.change(screen.getByLabelText("Type for Income"), { target: { value: "internal" } });
    fireEvent.click(screen.getByRole("button", { name: /import 2 movements/i }));

    await waitFor(() =>
      expect(importSpy).toHaveBeenCalledWith(file, {
        Gcash: "internal",
        Expense: "expense",
        Income: "internal",
      }),
    );
    expect(onImported).toHaveBeenCalled();
    expect(await screen.findByText(/created 2 movements/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /done/i })).toBeInTheDocument();
  });

  it("shows skipped zero rows and invalid rows from the preview", async () => {
    const preview = {
      ...PREVIEW,
      rows_to_create: 1,
      rows_to_skip_zero: 1,
      rows_to_skip_duplicates: 1,
      invalid_rows: [{ row_number: 4, reason: "invalid AMOUNT" }],
      new_locations: [],
      budgets_to_create: [],
    };
    vi.spyOn(api, "previewTransactionsImport").mockResolvedValue(preview);

    render(<ImportMovementsModal onClose={vi.fn()} onImported={vi.fn()} />);

    const input = screen.getByText(/choose a csv file/i).closest("label")?.querySelector("input[type='file']");
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    expect(await screen.findByText(/1 to import/i)).toBeInTheDocument();
    expect(screen.getByText("Row 4: invalid AMOUNT")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: /import 1 movement/i });
    expect(button).toBeEnabled();
  });

  it("disables importing when there is nothing to create", async () => {
    vi.spyOn(api, "previewTransactionsImport").mockResolvedValue({
      ...PREVIEW,
      rows_to_create: 0,
      rows_to_skip_duplicates: 2,
      new_locations: [],
      budgets_to_create: [],
    });

    render(<ImportMovementsModal onClose={vi.fn()} onImported={vi.fn()} />);

    const input = screen.getByText(/choose a csv file/i).closest("label")?.querySelector("input[type='file']");
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    const button = await screen.findByRole("button", { name: /nothing to import/i });
    expect(button).toBeDisabled();
  });
});
