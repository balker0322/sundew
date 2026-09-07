import type {
  AnalyticsOverview,
  AuthSession,
  BudgetPayload,
  BudgetRecord,
  LocationPayload,
  LocationRecord,
  TransactionPayload,
  TransactionRecord,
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
  const token = getStoredToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const response = await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  const contentType = response.headers.get("content-type") ?? "";
  const payload = contentType.includes("application/json")
    ? await response.json().catch(() => null)
    : null;

  if (!response.ok) {
    const detail =
      typeof payload?.detail === "string"
        ? payload.detail
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, detail);
  }

  return (payload ?? undefined) as T;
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

  // ---- Transactions --------------------------------------------------------
  listTransactions(): Promise<TransactionRecord[]> {
    return request("/transactions");
  },
  createTransaction(payload: TransactionPayload): Promise<TransactionRecord> {
    return request("/transactions", json("POST", payload));
  },
  deleteTransaction(id: string): Promise<void> {
    return request(`/transactions/${id}`, { method: "DELETE" });
  },

  // ---- Analytics -----------------------------------------------------------
  overview(): Promise<AnalyticsOverview> {
    return request("/analytics/overview");
  },
};
