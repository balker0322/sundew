import type {
  AnalyticsOverview,
  ApiTokenIssued,
  ApiTokenRecord,
  AuthSession,
  AuthUser,
  BudgetPayload,
  BudgetRecord,
  CashFlowSeries,
  CommodityRecord,
  Holdings,
  ImportPreview,
  ImportProgress,
  ImportResult,
  LatestPrice,
  LocationPayload,
  LocationRecord,
  LocationType,
  NetWorthSeries,
  PasswordChangePayload,
  PriceRefreshResult,
  ProfilePayload,
  SlotAdjustPayload,
  SlotAdjustResult,
  TradePayload,
  TradeRecord,
  EntryPayload,
  EntryRecord,
} from "./types";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000/api/v1"
).replace(/\/+$/, "");

const TOKEN_KEY = "finance_manager_token";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_KEY);
}

export function storeSession(token: string): void {
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearSession(): void {
  window.localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  const response = await rawFetch(path, { ...init, headers });
  return parseJsonResponse<T>(response);
}

async function rawFetch(path: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getStoredToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });

  if (!response.ok) {
    throw new ApiError(response.status, await extractErrorMessage(response));
  }
  return response;
}

function messageFromPayload(payload: unknown): string | null {
  if (payload && typeof payload === "object") {
    const detail = (payload as { detail?: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      const first = detail[0] as { msg?: unknown; loc?: unknown } | undefined;
      if (first && typeof first.msg === "string") return first.msg;
    }
    if (typeof detail === "object" && detail !== null) {
      const message = (detail as { message?: unknown }).message;
      if (typeof message === "string") return message;
    }
  }
  return null;
}

async function extractErrorMessage(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  const message = messageFromPayload(payload) ?? (text ? text.trim() : null);
  return message || response.statusText || `Request failed with status ${response.status}`;
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json")
    ? await response.json().catch(() => null)
    : null;
  return (payload ?? undefined) as T;
}

async function upload<T>(path: string, form: FormData): Promise<T> {
  // The browser sets the multipart boundary itself, so no Content-Type header.
  const response = await rawFetch(path, { method: "POST", body: form });
  return parseJsonResponse<T>(response);
}

interface ImportStreamEvent {
  type: "start" | "progress" | "result" | "error";
  done?: number;
  total?: number;
  result?: ImportResult;
  detail?: string;
}

/**
 * POST a multipart import and consume the server-sent progress stream.
 *
 * `EventSource` can't send multipart bodies, so the response is read straight
 * from the fetch body and split on the SSE blank-line delimiter.
 */
async function streamImport(
  path: string,
  form: FormData,
  onProgress: (progress: ImportProgress) => void,
): Promise<ImportResult> {
  const headers = new Headers();
  const token = getStoredToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API_BASE_URL}${path}`, { method: "POST", body: form, headers });
  if (!response.ok) {
    throw new ApiError(response.status, await extractErrorMessage(response));
  }
  if (!response.body) {
    throw new ApiError(response.status, "This browser cannot stream import progress.");
  }

  const outcome: { result: ImportResult | null; failure: string | null } = {
    result: null,
    failure: null,
  };
  const handle = (raw: string): void => {
    const line = raw
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part.startsWith("data:"));
    if (!line) return;
    let event: ImportStreamEvent;
    try {
      event = JSON.parse(line.slice("data:".length).trim()) as ImportStreamEvent;
    } catch {
      return;
    }
    if (event.type === "progress") {
      onProgress({ done: event.done ?? 0, total: event.total ?? 0 });
    } else if (event.type === "result" && event.result) {
      outcome.result = event.result;
    } else if (event.type === "error") {
      outcome.failure = event.detail ?? "Import failed";
    }
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) handle(chunk);
  }
  if (buffer.trim()) handle(buffer);

  if (outcome.failure) throw new ApiError(0, outcome.failure);
  if (!outcome.result) throw new ApiError(0, "Import ended without a result.");
  return outcome.result;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  body: JSON.stringify(body),
});

export const api = {
  // ---- Auth ----------------------------------------------------------------
  register(email: string, password: string): Promise<AuthSession> {
    return request("/auth/register", json("POST", { email, password, password_confirm: password }));
  },
  login(email: string, password: string): Promise<AuthSession> {
    return request("/auth/login", json("POST", { email, password }));
  },
  me(): Promise<AuthSession> {
    return request("/auth/me");
  },
  updateProfile(payload: ProfilePayload): Promise<AuthUser> {
    return request("/auth/profile", json("PATCH", payload));
  },
  changePassword(payload: PasswordChangePayload): Promise<AuthSession> {
    return request("/auth/change-password", json("POST", payload));
  },

  // ---- Commodities ---------------------------------------------------------
  listCommodities(): Promise<CommodityRecord[]> {
    return request("/commodities");
  },

  // ---- Prices --------------------------------------------------------------
  latestPrices(): Promise<LatestPrice[]> {
    return request("/prices/latest");
  },
  refreshPrices(symbols?: string[]): Promise<PriceRefreshResult> {
    return request("/prices/refresh", json("POST", symbols ? { symbols } : {}));
  },

  // ---- Trades --------------------------------------------------------------
  listTrades(): Promise<TradeRecord[]> {
    return request("/trades");
  },
  createTrade(payload: TradePayload): Promise<TradeRecord> {
    return request("/trades", json("POST", payload));
  },
  deleteTrade(id: string): Promise<void> {
    return request(`/trades/${id}`, { method: "DELETE" });
  },

  // ---- Locations -----------------------------------------------------------
  listLocations(): Promise<LocationRecord[]> {
    return request("/locations");
  },
  createLocation(payload: LocationPayload): Promise<LocationRecord> {
    return request("/locations", json("POST", payload));
  },
  updateLocation(id: string, payload: Partial<LocationPayload>): Promise<LocationRecord> {
    return request(`/locations/${id}`, json("PATCH", payload));
  },
  deleteLocation(id: string): Promise<void> {
    return request(`/locations/${id}`, { method: "DELETE" });
  },

  // ---- Budgets -------------------------------------------------------------
  listBudgets(): Promise<BudgetRecord[]> {
    return request("/budgets");
  },
  createBudget(payload: BudgetPayload): Promise<BudgetRecord> {
    return request("/budgets", json("POST", payload));
  },
  updateBudget(id: string, payload: Partial<BudgetPayload>): Promise<BudgetRecord> {
    return request(`/budgets/${id}`, json("PATCH", payload));
  },
  deleteBudget(id: string): Promise<void> {
    return request(`/budgets/${id}`, { method: "DELETE" });
  },

  // ---- Entries --------------------------------------------------------
  listEntries(): Promise<EntryRecord[]> {
    return request("/entries");
  },
  createEntry(payload: EntryPayload): Promise<EntryRecord> {
    return request("/entries", json("POST", payload));
  },
  updateEntry(id: string, payload: Partial<EntryPayload>): Promise<EntryRecord> {
    return request(`/entries/${id}`, json("PATCH", payload));
  },
  deleteEntry(id: string): Promise<void> {
    return request(`/entries/${id}`, { method: "DELETE" });
  },

  // ---- CSV import / export -------------------------------------------------
  exportEntriesCsv(): Promise<string> {
    return rawFetch("/entries/export", { method: "GET" }).then((response) => response.text());
  },
  previewEntriesImport(file: File, onlyAfterLast = true, commodity?: string): Promise<ImportPreview> {
    const form = new FormData();
    form.append("file", file);
    form.append("only_after_last", String(onlyAfterLast));
    if (commodity) form.append("commodity", commodity);
    return upload<ImportPreview>("/entries/import/preview", form);
  },
  importEntries(
    file: File,
    locationTypes: Record<string, LocationType>,
    onlyAfterLast = true,
    commodity?: string,
  ): Promise<ImportResult> {
    const form = new FormData();
    form.append("file", file);
    form.append("only_after_last", String(onlyAfterLast));
    if (commodity) form.append("commodity", commodity);
    const names = Object.keys(locationTypes);
    if (names.length > 0) form.append("location_types", JSON.stringify(locationTypes));
    return upload<ImportResult>("/entries/import", form);
  },
  importEntriesStream(
    file: File,
    locationTypes: Record<string, LocationType>,
    onlyAfterLast: boolean,
    commodity: string | undefined,
    onProgress: (progress: ImportProgress) => void,
  ): Promise<ImportResult> {
    const form = new FormData();
    form.append("file", file);
    form.append("only_after_last", String(onlyAfterLast));
    if (commodity) form.append("commodity", commodity);
    const names = Object.keys(locationTypes);
    if (names.length > 0) form.append("location_types", JSON.stringify(locationTypes));
    return streamImport("/entries/import/stream", form, onProgress);
  },

  // ---- Money Manager workbook import -------------------------------------
  previewMoneyManagerImport(file: File, onlyAfterLast = true, commodity?: string): Promise<ImportPreview> {
    const form = new FormData();
    form.append("file", file);
    form.append("only_after_last", String(onlyAfterLast));
    if (commodity) form.append("commodity", commodity);
    return upload<ImportPreview>("/entries/import/money-manager/preview", form);
  },
  importMoneyManager(
    file: File,
    locationTypes: Record<string, LocationType>,
    onlyAfterLast = true,
    commodity?: string,
  ): Promise<ImportResult> {
    const form = new FormData();
    form.append("file", file);
    form.append("only_after_last", String(onlyAfterLast));
    if (commodity) form.append("commodity", commodity);
    const names = Object.keys(locationTypes);
    if (names.length > 0) form.append("location_types", JSON.stringify(locationTypes));
    return upload<ImportResult>("/entries/import/money-manager", form);
  },
  importMoneyManagerStream(
    file: File,
    locationTypes: Record<string, LocationType>,
    onlyAfterLast: boolean,
    commodity: string | undefined,
    onProgress: (progress: ImportProgress) => void,
  ): Promise<ImportResult> {
    const form = new FormData();
    form.append("file", file);
    form.append("only_after_last", String(onlyAfterLast));
    if (commodity) form.append("commodity", commodity);
    const names = Object.keys(locationTypes);
    if (names.length > 0) form.append("location_types", JSON.stringify(locationTypes));
    return streamImport("/entries/import/money-manager/stream", form, onProgress);
  },
  adjustSlot(payload: SlotAdjustPayload): Promise<SlotAdjustResult> {
    return request("/entries/adjust", json("POST", payload));
  },

  // ---- Personal access tokens ---------------------------------------------
  listApiTokens(): Promise<ApiTokenRecord[]> {
    return request("/tokens");
  },
  createApiToken(label: string): Promise<ApiTokenIssued> {
    return request("/tokens", json("POST", { label }));
  },
  revokeApiToken(id: string): Promise<void> {
    return request(`/tokens/${id}`, { method: "DELETE" });
  },

  // ---- Analytics -----------------------------------------------------------
  overview(): Promise<AnalyticsOverview> {
    return request("/analytics/overview");
  },
  holdings(): Promise<Holdings> {
    return request("/analytics/holdings");
  },
  cashflowSeries(months?: number): Promise<CashFlowSeries> {
    return request(`/analytics/cashflow/series${months ? `?months=${months}` : ""}`);
  },
  networthSeries(months?: number): Promise<NetWorthSeries> {
    return request(`/analytics/networth/series${months ? `?months=${months}` : ""}`);
  },
};
