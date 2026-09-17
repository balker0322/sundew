"use client";

import { useState } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { ErrorBanner, Select } from "@/components/ui/field";
import { api } from "@/lib/api";
import type { CommodityRecord, ImportPreview, ImportProgress, ImportResult, LocationType } from "@/lib/types";
import { cn } from "@/lib/utils";

const TYPE_LABELS: Array<{ value: LocationType; label: string }> = [
  { value: "internal", label: "Internal account" },
  { value: "income", label: "Income source" },
  { value: "expense", label: "Expense sink" },
  { value: "system", label: "System location (off-books)" },
];

type ImportVariant = "csv" | "money-manager";

const VARIANT_META: Record<
  ImportVariant,
  { title: string; accept: string; chooseLabel: string; chooseShortLabel: string; hint: string; format: string }
> = {
  csv: {
    title: "Import movements (CSV)",
    accept: ".csv,text/csv",
    chooseLabel: "Choose a CSV file",
    chooseShortLabel: "Choose a CSV file",
    hint: "Only the exact header above is accepted",
    format:
      "DATE,AMOUNT,SOURCE BUDGET,SOURCE LOCATION,DESTINATION BUDGET,DESTINATION LOCATION,NOTE",
  },
  "money-manager": {
    title: "Import Money Manager data",
    accept: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    chooseLabel: "Choose a Money Manager export",
    chooseShortLabel: "Choose a .xlsx file",
    hint: "Money Manager export workbooks only",
    format: "",
  },
};

function countSummary(preview: ImportPreview): string {
  const parts: string[] = [];
  if (preview.rows_to_create > 0) parts.push(`${preview.rows_to_create} to import`);
  if (preview.rows_to_skip_duplicates > 0)
    parts.push(`${preview.rows_to_skip_duplicates} already present`);
  if (preview.rows_to_skip_zero > 0) parts.push(`${preview.rows_to_skip_zero} zero amounts`);
  if (preview.invalid_rows.length > 0) parts.push(`${preview.invalid_rows.length} invalid`);
  return parts.length > 0 ? parts.join(", ") : "Nothing to import";
}

function formatCutoffDate(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function ImportMovementsModal({
  onClose,
  onImported,
  variant = "csv",
  baseCurrency = "USD",
  commodities = [],
}: {
  onClose: () => void;
  onImported: () => void;
  variant?: ImportVariant;
  baseCurrency?: string;
  commodities?: CommodityRecord[];
}): JSX.Element {
  const meta = VARIANT_META[variant];
  const isMoneyManager = variant === "money-manager";

  const previewFile = (
    file: File,
    onlyAfterLast: boolean,
    commodity: string,
  ): Promise<ImportPreview> =>
    isMoneyManager
      ? api.previewMoneyManagerImport(file, onlyAfterLast, commodity)
      : api.previewEntriesImport(file, onlyAfterLast, commodity);
  const importFile = (
    file: File,
    overrides: Record<string, LocationType>,
    onlyAfterLast: boolean,
    commodity: string,
    onProgress: (progress: ImportProgress) => void,
  ): Promise<ImportResult> =>
    isMoneyManager
      ? api.importMoneyManagerStream(file, overrides, onlyAfterLast, commodity, onProgress)
      : api.importEntriesStream(file, overrides, onlyAfterLast, commodity, onProgress);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [overrides, setOverrides] = useState<Record<string, LocationType>>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [onlyAfterLast, setOnlyAfterLast] = useState(true);
  const [commodity, setCommodity] = useState(baseCurrency);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runPreview = async (
    selected: File,
    flag: boolean = onlyAfterLast,
    selectedCommodity: string = commodity,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const next = await previewFile(selected, flag, selectedCommodity);
      setPreview(next);
      setOverrides(
        Object.fromEntries(next.new_locations.map((location) => [location.name, location.suggested_type])),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to read the ${isMoneyManager ? "workbook" : "CSV file"}`);
    } finally {
      setBusy(false);
    }
  };

  const changeCommodity = async (value: string) => {
    setCommodity(value);
    if (file && preview) {
      await runPreview(file, onlyAfterLast, value);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0] ?? null;
    event.target.value = "";
    if (!selected) return;

    setFile(selected);
    setResult(null);
    setPreview(null);
    setOverrides({});
    setError(null);
    await runPreview(selected, onlyAfterLast, commodity);
  };

  const toggleOnlyAfterLast = async (enabled: boolean) => {
    setOnlyAfterLast(enabled);
    if (file && preview) {
      await runPreview(file, enabled, commodity);
    }
  };

  const commit = async () => {
    if (!file || !preview) return;
    setBusy(true);
    setError(null);
    setProgress({ done: 0, total: preview.rows_to_create });
    try {
      const next = await importFile(file, overrides, onlyAfterLast, commodity, setProgress);
      setResult(next);
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const close = () => {
    if (!busy) onClose();
  };

  const progressTotal = progress?.total || preview?.rows_to_create || 0;
  const progressPercent =
    progress && progressTotal > 0 ? Math.min(100, Math.round((progress.done / progressTotal) * 100)) : 0;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 dark:bg-slate-950/80 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-3xl overflow-y-auto rounded-xl bg-white dark:bg-slate-900 p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{meta.title}</h2>
          <button className="text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>

        <ErrorBanner message={error} />

        {!result ? (
          <div className="mb-4 max-w-xs space-y-1.5">
            <label
              htmlFor="import_commodity"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              Source commodity
            </label>
            <Select
              id="import_commodity"
              value={commodity}
              disabled={busy}
              onChange={(event) => void changeCommodity(event.target.value)}
            >
              {commodities.length === 0 ? <option value={commodity}>{commodity}</option> : null}
              {commodities.map((entry) => (
                <option key={entry.id} value={entry.symbol}>
                  {entry.symbol} — {entry.name}
                </option>
              ))}
            </Select>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              Amounts are kept in this commodity and valued later. Nothing is converted.
            </p>
          </div>
        ) : null}

        {!preview && !result ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              {isMoneyManager ? (
                <>
                  Upload an <span className="font-medium text-slate-700 dark:text-slate-300">.xlsx</span> workbook exported from the Money
                  Manager app (Period, Accounts, Category, Subcategory, Note, PHP, Income/Expense). Expenses and income
                  become movements to the <code className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 text-xs text-slate-700 dark:text-slate-300">Expense</code> /{" "}
                  <code className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 text-xs text-slate-700 dark:text-slate-300">Income</code> sinks,
                  transfers move money between accounts, and the Transfer-In mirror rows are skipped automatically.
                  Missing locations and budgets are created for you.
                </>
              ) : (
                <>
                  Upload a CSV with the header{" "}
                  <code className="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 text-xs text-slate-700 dark:text-slate-300">
                    {meta.format}
                  </code>
                  . Movements are validated before anything is saved; missing locations and budgets are created for you.
                </>
              )}
            </p>
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-600 px-6 py-10 text-center hover:border-indigo-400">
              <input type="file" accept={meta.accept} className="sr-only" onChange={(event) => void handleFileChange(event)} />
              <Spinner className={cn("mb-3 h-6 w-6", busy ? "text-indigo-600 dark:text-indigo-400" : "text-slate-300")} />
              <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                {busy ? "Reading file…" : file ? "Choose a different file" : meta.chooseLabel}
              </span>
              <span className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                {busy ? "Preparing preview" : meta.hint}
              </span>
            </label>
          </div>
        ) : null}

        {!result ? (
          <label className="mt-2 flex items-start gap-2 text-sm text-slate-600 dark:text-slate-400">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-indigo-600 dark:text-indigo-400"
              checked={onlyAfterLast}
              disabled={busy}
              onChange={(event) => void toggleOnlyAfterLast(event.target.checked)}
            />
            <span>
              Only import movements after my last recorded one
              <span className="block text-xs text-slate-400 dark:text-slate-500">
                Rows on or before your latest entry are skipped so old history is never re-imported.
              </span>
            </span>
          </label>
        ) : null}

        {preview && !result ? (
          <div className="space-y-5">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              <span className="font-medium">{preview.file_name}</span> — {countSummary(preview)}.
            </p>

            {preview.rows_to_skip_before_last > 0 ? (
              <div className="rounded-md bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300 ring-1 ring-inset ring-amber-200 dark:ring-amber-500/30">
                {preview.rows_to_skip_before_last} row{preview.rows_to_skip_before_last === 1 ? " is" : "s are"} on or
                before {formatCutoffDate(preview.last_transaction_date) || "your last entry"} and will be skipped
                to keep the import from duplicating old history. Turn the toggle off to import everything.
              </div>
            ) : null}

            {preview.invalid_rows.length > 0 ? (
              <div className="space-y-1">
                <p className="text-sm font-medium text-red-700 dark:text-red-300">Rows that will be skipped:</p>
                <ul className="max-h-28 space-y-1 overflow-y-auto text-xs text-red-600 dark:text-red-400">
                  {preview.invalid_rows.map((issue) => (
                    <li key={`${issue.row_number}-${issue.reason}`}>
                      Row {issue.row_number}: {issue.reason}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {preview.existing_locations.length > 0 ? (
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Reused locations:</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {preview.existing_locations
                    .map((location) => `${location.name} (${location.type})`)
                    .join(", ")}
                </p>
              </div>
            ) : null}

            {preview.new_locations.length > 0 ? (
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Locations to create — choose their type:</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {preview.new_locations.map((location) => (
                    <label key={location.name} className="flex items-center gap-2">
                      <span className="w-1/2 truncate text-sm text-slate-700 dark:text-slate-300">{location.name}</span>
                      <Select
                        className="w-1/2"
                        aria-label={`Type for ${location.name}`}
                        value={overrides[location.name] ?? location.suggested_type}
                        onChange={(event) => setOverrides((current) => ({ ...current, [location.name]: event.target.value as LocationType }))}
                      >
                        {TYPE_LABELS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </Select>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            {preview.budgets_to_create.length > 0 ? (
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Budgets to create:</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{preview.budgets_to_create.join(", ")}</p>
              </div>
            ) : null}

            {busy && progress ? (
              <div className="space-y-1.5" aria-live="polite">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>Importing movements…</span>
                  <span className="tabular-nums">
                    {progress.done.toLocaleString()} / {progressTotal.toLocaleString()}
                    {progressTotal > 0 ? ` (${progressPercent}%)` : ""}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-indigo-600 transition-all duration-200"
                    style={{ width: progressTotal > 0 ? `${Math.max(progressPercent, 2)}%` : "30%" }}
                  />
                </div>
              </div>
            ) : null}

            <div className="flex justify-end gap-3">
              <Button variant="secondary" disabled={busy} onClick={() => setPreview(null)}>
                Choose another file
              </Button>
              <Button onClick={() => void commit()} disabled={preview.rows_to_create === 0} loading={busy}>
                {preview.rows_to_create === 0 ? "Nothing to import" : `Import ${preview.rows_to_create} movement${preview.rows_to_create === 1 ? "" : "s"}`}
              </Button>
            </div>
          </div>
        ) : null}

        {result ? (
          <div className="space-y-4">
            <div className="rounded-md bg-emerald-50 dark:bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300 ring-1 ring-inset ring-emerald-200 dark:ring-emerald-500/30">
              Created {result.created} movement{result.created === 1 ? "" : "s"}.
              {result.created_locations.length > 0 ? ` Locations created: ${result.created_locations.join(", ")}.` : ""}
              {result.created_budgets.length > 0 ? ` Budgets created: ${result.created_budgets.join(", ")}.` : ""}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {result.skipped_duplicates > 0 ? `${result.skipped_duplicates} duplicate(s) skipped. ` : ""}
              {result.skipped_before_last > 0
                ? `${result.skipped_before_last} row(s) skipped as on/before ${formatCutoffDate(result.last_transaction_date) || "your last entry"}. `
                : ""}
              {result.skipped_zero > 0 ? `${result.skipped_zero} zero-amount row(s) skipped. ` : ""}
              {result.failed.length > 0 ? `${result.failed.length} row(s) failed.` : ""}
            </p>
            {result.failed.length > 0 ? (
              <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-red-600 dark:text-red-400">
                {result.failed.map((issue) => (
                  <li key={`${issue.row_number}-${issue.reason}`}>
                    Row {issue.row_number}: {issue.reason}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="flex justify-end">
              <Button variant="secondary" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
