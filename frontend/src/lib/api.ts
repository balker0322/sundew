import type {
  AdminConfig,
  AnalyticsDashboard,
  AnalyticsOverview,
  ApiTokenIssued,
  ApiTokenRecord,
  AuthSession,
  AuthUser,
  BackupPreview,
  BackupRestoreResult,
  BudgetPayload,
  BudgetRecord,
  CashFlowSeries,
  CommodityCandidate,
  CommodityCreatePayload,
  CommodityOverview,
  CommodityPriceRefresh,
  CommodityRecord,
  CommodityRefreshAll,
  FeedConnection,
  Holdings,
  ImportPreview,
  ImportProgress,
  ImportResult,
  LatestPrice,
  LocationPayload,
  LocationRecord,
  LocationType,
  McpEndpointCreatePayload,
  McpEndpointRecord,
  McpEndpointUpdatePayload,
  NetWorthSeries,
  PasswordChangePayload,
  ProfilePayload,
  SlotAdjustPayload,
  SlotAdjustResult,
  TradePayload,
  TradeRecord,
  EntryPayload,
  EntryRecord,
} from "./types";

const API_BASE_PATH = (() => {
  const raw = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").trim().replace(/\/+$/, "");
  if (!raw || raw === "/") return "";
  return `/${raw.replace(/^\/+/, "")}`;
})();

const DEFAULT_API_URL = API_BASE_PATH
  ? `${API_BASE_PATH}/api/v1`
  : "http://localhost:42951/api/v1";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || DEFAULT_API_URL
).replace(/\/+$/, "");

const TOKEN_KEY = "sundew_token";

// The dashboard/report pages all share one relatively large analytics payload.
// Cache it briefly in memory so switching between Overview, Expenses, Net
// Worth and Catalog is instant, while mutations and the Refresh button clear
// it immediately.
const DASHBOARD_CACHE_TTL_MS = 30_000;
let dashboardCache: {
  token: string | null;
  at: number;
  data: AnalyticsDashboard;
} | null = null;

export function invalidateDashboardCache(): void {
  dashboardCache = null;
}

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
  if (window.localStorage.getItem(TOKEN_KEY) !== token) invalidateDashboardCache();
  window.localStorage.setItem(TOKEN_KEY, token);
}

export function clearSession(): void {
  invalidateDashboardCache();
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
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") invalidateDashboardCache();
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

interface StreamEvent<T> {
  type: "start" | "progress" | "result" | "error";
  done?: number;
  total?: number;
  result?: T;
  detail?: string;
}

/**
 * POST a multipart job and consume the server-sent progress stream.
 *
 * `EventSource` can't send multipart bodies, so the response is read straight
 * from the fetch body and split on the SSE blank-line delimiter.
 */
async function streamJob<T>(
  path: string,
  form: FormData,
  onProgress: (progress: ImportProgress) => void,
): Promise<T> {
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

  const outcome: { result: T | null; failure: string | null } = {
    result: null,
    failure: null,
  };
  const handle = (raw: string): void => {
    const line = raw
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part.startsWith("data:"));
    if (!line) return;
    let event: StreamEvent<T>;
    try {
      event = JSON.parse(line.slice("data:".length).trim()) as StreamEvent<T>;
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
  testCoinGeckoConnection(apiKey?: string | null): Promise<FeedConnection> {
    return request("/auth/feeds/coingecko/test", json("POST", { api_key: apiKey ?? null }));
  },

  // ---- Admin configuration (admin accounts only) ---------------------------
  getAdminConfig(): Promise<AdminConfig> {
    return request("/admin/config");
  },
  updateAdminConfig(payload: Partial<AdminConfig>): Promise<AdminConfig> {
    return request("/admin/config", json("PUT", payload));
  },

  // ---- Commodities ---------------------------------------------------------
  listCommodities(): Promise<CommodityRecord[]> {
    return request("/commodities");
  },
  commoditiesOverview(): Promise<CommodityOverview[]> {
    return request("/commodities/overview");
  },
  searchCommodities(query: string): Promise<CommodityCandidate[]> {
    const params = new URLSearchParams({ q: query });
    return request(`/commodities/search?${params.toString()}`);
  },
  addCommodity(payload: CommodityCreatePayload): Promise<CommodityRecord> {
    return request("/commodities", json("POST", payload));
  },
  removeCommodity(id: string): Promise<void> {
    return request(`/commodities/${id}`, { method: "DELETE" });
  },
  refreshCommodityPrice(id: string): Promise<CommodityPriceRefresh> {
    return request(`/commodities/${id}/refresh`, { method: "POST" });
  },
  refreshAllCommodityPrices(): Promise<CommodityRefreshAll> {
    return request("/commodities/refresh", { method: "POST" });
  },

  // ---- Prices --------------------------------------------------------------
  latestPrices(): Promise<LatestPrice[]> {
    return request("/prices/latest");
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
    return streamJob<ImportResult>("/entries/import/money-manager/stream", form, onProgress);
  },
  adjustSlot(payload: SlotAdjustPayload): Promise<SlotAdjustResult> {
    return request("/entries/adjust", json("POST", payload));
  },

  // ---- Full-account backup / restore -------------------------------------
  exportBackup(): Promise<Blob> {
    return rawFetch("/backup/export", { method: "GET" }).then((response) => response.blob());
  },
  previewBackupRestore(file: File): Promise<BackupPreview> {
    const form = new FormData();
    form.append("file", file);
    return upload<BackupPreview>("/backup/restore/preview", form);
  },
  restoreBackupStream(
    file: File,
    onProgress: (progress: ImportProgress) => void,
  ): Promise<BackupRestoreResult> {
    const form = new FormData();
    form.append("file", file);
    return streamJob<BackupRestoreResult>("/backup/restore/stream", form, onProgress);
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

  // ---- MCP endpoints -------------------------------------------------------
  listMcpEndpoints(): Promise<McpEndpointRecord[]> {
    return request("/mcp-endpoints");
  },
  createMcpEndpoint(payload: McpEndpointCreatePayload): Promise<McpEndpointRecord> {
    return request("/mcp-endpoints", json("POST", payload));
  },
  updateMcpEndpoint(id: string, payload: McpEndpointUpdatePayload): Promise<McpEndpointRecord> {
    return request(`/mcp-endpoints/${id}`, json("PATCH", payload));
  },
  deleteMcpEndpoint(id: string): Promise<void> {
    return request(`/mcp-endpoints/${id}`, { method: "DELETE" });
  },

  // ---- Analytics -----------------------------------------------------------
  overview(): Promise<AnalyticsOverview> {
    return request("/analytics/overview");
  },
  dashboard(options: { fresh?: boolean } = {}): Promise<AnalyticsDashboard> {
    const token = getStoredToken();
    if (
      !options.fresh &&
      dashboardCache &&
      dashboardCache.token === token &&
      Date.now() - dashboardCache.at < DASHBOARD_CACHE_TTL_MS
    ) {
      return Promise.resolve(dashboardCache.data);
    }
    return request<AnalyticsDashboard>("/analytics/dashboard").then((data) => {
      dashboardCache = { token, at: Date.now(), data };
      return data;
    });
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
