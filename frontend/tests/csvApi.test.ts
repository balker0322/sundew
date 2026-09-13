import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL, api, storeSession } from "@/lib/api";
import type { ImportPreview, ImportResult } from "@/lib/types";

function responseWith(body: unknown, contentType: string): Response {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === "content-type" ? contentType : null),
    },
    json: async () => body,
    text: async () => String(body),
  } as unknown as Response;
}

const PREVIEW: ImportPreview = {
  file_name: "migration.csv",
  total_rows: 2,
  rows_to_create: 2,
  rows_to_skip_duplicates: 0,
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
  budgets_to_create: ["Weekly Budget"],
};

const RESULT: ImportResult = {
  created: 2,
  skipped_duplicates: 0,
  skipped_before_last: 0,
  skipped_zero: 0,
  failed: [],
  created_locations: ["Gcash", "Expense"],
  created_budgets: ["Weekly Budget"],
  last_transaction_date: null,
  commodity: "USD",
};

describe("api CSV helpers", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    storeSession("stored-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("downloads the export as CSV text", async () => {
    const csv = "DATE,AMOUNT\n2026-01-01,10.00";
    fetchMock.mockResolvedValue(responseWith(csv, "text/csv"));

    await expect(api.exportTransactionsCsv()).resolves.toBe(csv);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/transactions/export`);
    expect(init.method).toBe("GET");
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer stored-token");
  });

  it("uploads a file for the preview", async () => {
    fetchMock.mockResolvedValue(responseWith(PREVIEW, "application/json"));
    const file = new File(["csv"], "migration.csv", { type: "text/csv" });

    await expect(api.previewTransactionsImport(file)).resolves.toEqual(PREVIEW);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/transactions/import/preview`);
    expect(init.method).toBe("POST");
    const form = init.body as FormData;
    expect(form.get("file")).toBe(file);
    expect(form.get("only_after_last")).toBe("true");
    const headers = new Headers(init.headers);
    expect(headers.get("content-type")).toBeNull(); // multipart boundary is auto-set
    expect(headers.get("Authorization")).toBe("Bearer stored-token");
  });

  it("forwards an only_after_last=false flag when requested", async () => {
    fetchMock.mockResolvedValue(responseWith(PREVIEW, "application/json"));
    const file = new File(["csv"], "migration.csv", { type: "text/csv" });

    await api.previewTransactionsImport(file, false);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const form = init.body as FormData;
    expect(form.get("only_after_last")).toBe("false");
  });

  it("sends chosen location types alongside the file on commit", async () => {
    fetchMock.mockResolvedValue(responseWith(RESULT, "application/json"));
    const file = new File(["csv"], "migration.csv", { type: "text/csv" });

    await expect(
      api.importTransactions(file, { Gcash: "internal", Expense: "expense" }),
    ).resolves.toEqual(RESULT);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/transactions/import`);
    const form = init.body as FormData;
    expect(form.get("file")).toBe(file);
    expect(form.get("only_after_last")).toBe("true");
    expect(JSON.parse(String(form.get("location_types")))).toEqual({
      Gcash: "internal",
      Expense: "expense",
    });
  });

  it("omits location_types when no new locations were typed", async () => {
    fetchMock.mockResolvedValue(responseWith(RESULT, "application/json"));
    const file = new File(["csv"], "migration.csv", { type: "text/csv" });

    await api.importTransactions(file, {});

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const form = init.body as FormData;
    expect(form.has("location_types")).toBe(false);
  });

  it("forwards the source commodity", async () => {
    fetchMock.mockResolvedValue(responseWith(PREVIEW, "application/json"));
    const file = new File(["csv"], "migration.csv", { type: "text/csv" });

    await api.previewTransactionsImport(file, true, "PHP");

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.body as FormData).get("commodity")).toBe("PHP");
  });

  it("uploads an xlsx to the Money Manager preview endpoint", async () => {
    fetchMock.mockResolvedValue(responseWith(PREVIEW, "application/json"));
    const file = new File(["xlsx"], "money.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

    await expect(api.previewMoneyManagerImport(file)).resolves.toEqual(PREVIEW);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/transactions/import/money-manager/preview`);
    expect(init.method).toBe("POST");
    const form = init.body as FormData;
    expect(form.get("file")).toBe(file);
    expect(form.get("only_after_last")).toBe("true");
  });

  it("commits xlsx through the Money Manager import endpoint", async () => {
    fetchMock.mockResolvedValue(responseWith(RESULT, "application/json"));
    const file = new File(["xlsx"], "money.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

    await expect(api.importMoneyManager(file, { Gcash: "internal" })).resolves.toEqual(RESULT);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/transactions/import/money-manager`);
    const form = init.body as FormData;
    expect(form.get("file")).toBe(file);
    expect(form.get("only_after_last")).toBe("true");
    expect(JSON.parse(String(form.get("location_types")))).toEqual({ Gcash: "internal" });
  });
});
