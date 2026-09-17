import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ImportMovementsModal } from "@/components/forms/ImportMovementsModal";
import { api } from "@/lib/api";
import type { ImportPreview, ImportResult } from "@/lib/types";

const PREVIEW: ImportPreview = {
  file_name: "money-manager.xlsx",
  total_rows: 3,
  rows_to_create: 2,
  rows_to_skip_duplicates: 1,
  rows_to_skip_before_last: 0,
  rows_to_skip_zero: 0,
  last_transaction_date: null,
  commodity: "USD",
  invalid_rows: [],
  existing_locations: [],
  new_locations: [
    { name: "Gcash", suggested_type: "internal" },
    { name: "Expense", suggested_type: "expense" },
  ],
  budgets_to_create: ["Weekly Budget", "Unallocated"],
};

const RESULT: ImportResult = {
  created: 2,
  skipped_duplicates: 1,
  skipped_before_last: 0,
  skipped_zero: 0,
  failed: [],
  created_locations: ["Gcash", "Expense"],
  created_budgets: ["Weekly Budget"],
  last_transaction_date: null,
  commodity: "USD",
};

describe("ImportMovementsModal money-manager variant", () => {
  const file = new File(["workbook"], "money-manager.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("previews and commits via the Money Manager endpoints", async () => {
    const previewSpy = vi.spyOn(api, "previewMoneyManagerImport").mockResolvedValue(PREVIEW);
    const importSpy = vi.spyOn(api, "importMoneyManagerStream").mockResolvedValue(RESULT);
    const onImported = vi.fn();

    render(
      <ImportMovementsModal variant="money-manager" onClose={vi.fn()} onImported={onImported} />,
    );

    expect(screen.getByText("Import Money Manager data")).toBeInTheDocument();

    const input = screen.getByText(/choose a money manager export/i).closest("label")?.querySelector("input[type='file']");
    expect(input).not.toBeNull();
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    await waitFor(() => expect(previewSpy).toHaveBeenCalledWith(file, true, "USD"));
    expect(screen.getByText(/2 to import/i)).toBeInTheDocument();
    expect(screen.getByText(/1 already present/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Type for Gcash")).toHaveValue("internal");

    fireEvent.click(screen.getByRole("button", { name: /import 2 movements/i }));

    await waitFor(() =>
      expect(importSpy).toHaveBeenCalledWith(
        file,
        { Gcash: "internal", Expense: "expense" },
        true,
        "USD",
        expect.any(Function),
      ),
    );
    expect(onImported).toHaveBeenCalled();
    expect(await screen.findByText(/created 2 movements/i)).toBeInTheDocument();
  });

  it("reports Money Manager structural errors from the server", async () => {
    vi.spyOn(api, "previewMoneyManagerImport").mockRejectedValue(
      new Error("This file does not look like a Money Manager export"),
    );

    render(
      <ImportMovementsModal variant="money-manager" onClose={vi.fn()} onImported={vi.fn()} />,
    );

    const input = screen.getByText(/choose a money manager export/i).closest("label")?.querySelector("input[type='file']");
    fireEvent.change(input as HTMLInputElement, { target: { files: [file] } });

    expect(await screen.findByText(/does not look like a Money Manager export/i)).toBeInTheDocument();
  });
});
