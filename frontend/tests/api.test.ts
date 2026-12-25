import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  API_BASE_URL,
  ApiError,
  api,
  clearSession,
  getStoredToken,
  invalidateDashboardCache,
  storeSession,
} from "@/lib/api";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null),
    },
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

function emptyResponse(status = 204): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => "",
    json: async () => {
      throw new Error("no content");
    },
  } as unknown as Response;
}

function textResponse(status: number, body: string, statusText = ""): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    headers: { get: () => null },
    text: async () => body,
    json: async () => {
      throw new Error("no json");
    },
  } as unknown as Response;
}

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === "content-type" ? "text/event-stream" : null),
    },
    body: stream,
  } as unknown as Response;
}

describe("api client", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    invalidateDashboardCache();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("caches the dashboard payload until forced or invalidated by a mutation", async () => {
    storeSession("tok");
    const dashboard = { overview: { entry_count: 0 }, entries: [] };
    fetchMock.mockResolvedValueOnce(jsonResponse(200, dashboard));

    await expect(api.dashboard()).resolves.toEqual(dashboard);
    await expect(api.dashboard()).resolves.toEqual(dashboard);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(jsonResponse(200, dashboard));
    await expect(api.dashboard({ fresh: true })).resolves.toEqual(dashboard);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockResolvedValueOnce(emptyResponse(204));
    fetchMock.mockResolvedValueOnce(jsonResponse(200, dashboard));
    await api.deleteLocation("loc-1");
    await expect(api.dashboard()).resolves.toEqual(dashboard);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("sends login payload and returns the session", async () => {
    const session = { token: "jwt-token", user: { id: "u1", email: "a@b.com" } };
    fetchMock.mockResolvedValue(jsonResponse(200, session));

    await expect(api.login("a@b.com", "secret")).resolves.toEqual(session);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/auth/login`);
    expect(init.method).toBe("POST");
    expect(init.headers).toBeInstanceOf(Headers);
    expect(JSON.parse(String(init.body))).toEqual({ email: "a@b.com", password: "secret" });
  });

  it("attaches the stored bearer token to authenticated calls", async () => {
    storeSession("stored-token");
    fetchMock.mockResolvedValue(jsonResponse(200, []));

    await api.listLocations();

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer stored-token");
    expect(getStoredToken()).toBe("stored-token");
  });

  it("throws ApiError with the backend detail message", async () => {
    fetchMock.mockResolvedValue(jsonResponse(400, { detail: "Unknown ledger node(s)" }));

    await expect(
      api.createEntry({
        transaction_date: "2026-09-01T00:00:00.000Z",
        source_location: "a",
        source_budget: "b",
        source_commodity: null,
        source_amount: "5.00",
        destination_location: "c",
        destination_budget: "d",
        destination_commodity: null,
        destination_amount: "5.00",
      }),
    ).rejects.toMatchObject({ name: "ApiError", status: 400, message: "Unknown ledger node(s)" });
  });

  it("treats 401 responses as ApiError", async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { detail: "Invalid or expired session" }));

    const error = await api.listBudgets().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
  });

  it("surfaces the plain-text body when the error is not JSON", async () => {
    fetchMock.mockResolvedValue(textResponse(503, "PocketBase is warming up"));

    const error = await api.listBudgets().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe("PocketBase is warming up");
  });

  it("falls back to the status text when the error body is empty", async () => {
    fetchMock.mockResolvedValue(textResponse(500, "", "Internal Server Error"));

    const error = await api.listBudgets().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe("Internal Server Error");
  });

  it("resolves void responses (204) without JSON content", async () => {
    storeSession("tok");
    fetchMock.mockResolvedValue(emptyResponse(204));

    await expect(api.deleteLocation("loc-1")).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends a PATCH update entry payload", async () => {
    const updated = { id: "tx-1" };
    fetchMock.mockResolvedValue(jsonResponse(200, updated));

    await expect(
      api.updateEntry("tx-1", { source_amount: "99.00", description: "corrected" }),
    ).resolves.toEqual(updated);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/entries/tx-1`);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ source_amount: "99.00", description: "corrected" });
  });

  it("clears the stored session", () => {
    storeSession("tok");
    expect(getStoredToken()).toBe("tok");
    clearSession();
    expect(getStoredToken()).toBeNull();
  });

  it("updates the profile with a PATCH", async () => {
    const user = { id: "u1", email: "a@b.com", username: "handle" };
    fetchMock.mockResolvedValue(jsonResponse(200, user));

    await expect(api.updateProfile({ username: "handle" })).resolves.toEqual(user);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/auth/profile`);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ username: "handle" });
  });

  it("changes the password and returns the rotated session", async () => {
    const session = { token: "rotated", user: { id: "u1", email: "a@b.com" } };
    fetchMock.mockResolvedValue(jsonResponse(200, session));

    await expect(
      api.changePassword({
        current_password: "old",
        new_password: "new-pass-123",
        password_confirm: "new-pass-123",
      }),
    ).resolves.toEqual(session);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/auth/change-password`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      current_password: "old",
      new_password: "new-pass-123",
      password_confirm: "new-pass-123",
    });
  });

  it("lists API tokens", async () => {
    fetchMock.mockResolvedValue(jsonResponse(200, [{ id: "t1", label: "ci" }]));
    await expect(api.listApiTokens()).resolves.toEqual([{ id: "t1", label: "ci" }]);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/tokens`);
    expect(init.method).toBeUndefined();
  });

  it("creates an API token and returns the one-time secret", async () => {
    const issued = { id: "t1", label: "ci", token: "sd_live_secret" };
    fetchMock.mockResolvedValue(jsonResponse(201, issued));

    await expect(api.createApiToken("ci")).resolves.toEqual(issued);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/tokens`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ label: "ci" });
  });

  it("revokes an API token", async () => {
    fetchMock.mockResolvedValue(emptyResponse(204));
    await expect(api.revokeApiToken("t1")).resolves.toBeUndefined();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/tokens/t1`);
    expect(init.method).toBe("DELETE");
  });

  it("lists and creates MCP endpoints", async () => {
    const endpoint = {
      id: "m1",
      label: "Claude",
      slug: "abc",
      url: "https://example.com/api/v1/mcp/abc",
      allow_write: false,
      created: "2026-01-01T00:00:00Z",
      last_used_at: null,
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(200, [endpoint]));
    await expect(api.listMcpEndpoints()).resolves.toEqual([endpoint]);
    const [listUrl, listInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(listUrl).toBe(`${API_BASE_URL}/mcp-endpoints`);
    expect(listInit.method).toBeUndefined();

    fetchMock.mockResolvedValueOnce(jsonResponse(201, endpoint));
    await expect(api.createMcpEndpoint({ label: "Claude", allow_write: false })).resolves.toEqual(endpoint);
    const [createUrl, createInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(createUrl).toBe(`${API_BASE_URL}/mcp-endpoints`);
    expect(createInit.method).toBe("POST");
    expect(JSON.parse(String(createInit.body))).toEqual({ label: "Claude", allow_write: false });
  });

  it("updates and revokes MCP endpoints", async () => {
    const endpoint = {
      id: "m1",
      label: "Claude",
      slug: "abc",
      url: "https://example.com/api/v1/mcp/abc",
      allow_write: true,
      created: "2026-01-01T00:00:00Z",
      last_used_at: null,
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(200, endpoint));
    await expect(api.updateMcpEndpoint("m1", { allow_write: true })).resolves.toEqual(endpoint);
    const [updateUrl, updateInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(updateUrl).toBe(`${API_BASE_URL}/mcp-endpoints/m1`);
    expect(updateInit.method).toBe("PATCH");
    expect(JSON.parse(String(updateInit.body))).toEqual({ allow_write: true });

    fetchMock.mockResolvedValueOnce(emptyResponse(204));
    await expect(api.deleteMcpEndpoint("m1")).resolves.toBeUndefined();
    const [deleteUrl, deleteInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(deleteUrl).toBe(`${API_BASE_URL}/mcp-endpoints/m1`);
    expect(deleteInit.method).toBe("DELETE");
  });

  it("streams import progress across chunks and resolves with the result", async () => {
    const result = {
      created: 2,
      skipped_duplicates: 0,
      skipped_before_last: 0,
      skipped_zero: 0,
      failed: [],
      created_locations: [],
      created_budgets: [],
      last_transaction_date: null,
      commodity: "USD",
    };
    fetchMock.mockResolvedValue(
      sseResponse([
        // The first progress event is deliberately split across two chunks.
        'data: {"type": "start"}\n\ndata: {"type": "pro',
        'gress", "done": 0, "total": 2}\n\n',
        'data: {"type": "progress", "done": 1, "total": 2}\n\n',
        `data: ${JSON.stringify({ type: "result", result })}\n\n`,
      ]),
    );
    const progress: Array<{ done: number; total: number }> = [];
    const file = new File(["workbook"], "f.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    const outcome = await api.importMoneyManagerStream(
      file,
      { Gcash: "internal" },
      true,
      "USD",
      (event) => progress.push(event),
    );

    expect(outcome.created).toBe(2);
    expect(progress).toEqual([
      { done: 0, total: 2 },
      { done: 1, total: 2 },
    ]);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/entries/import/money-manager/stream`);
  });

  it("rejects when the import stream reports an error", async () => {
    fetchMock.mockResolvedValue(
      sseResponse(['data: {"type": "start"}\n\n', 'data: {"type": "error", "detail": "boom"}\n\n']),
    );
    const file = new File(["workbook"], "f.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    await expect(
      api.importMoneyManagerStream(file, {}, true, undefined, () => {}),
    ).rejects.toThrow("boom");
  });

  it("reads the admin configuration", async () => {
    const config = { public_url: "https://finance.example.com", variables: { support_email: "help@example.com" } };
    fetchMock.mockResolvedValue(jsonResponse(200, config));

    await expect(api.getAdminConfig()).resolves.toEqual(config);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/admin/config`);
    expect(init.method).toBeUndefined();
  });

  it("updates admin configuration with a PUT", async () => {
    const config = { public_url: "https://finance.example.com", variables: { support_email: "help@example.com" } };
    fetchMock.mockResolvedValue(jsonResponse(200, config));

    await expect(
      api.updateAdminConfig({ public_url: config.public_url, variables: config.variables }),
    ).resolves.toEqual(config);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/admin/config`);
    expect(init.method).toBe("PUT");
    expect(JSON.parse(String(init.body))).toEqual(config);
  });

  it("posts a slot adjustment", async () => {
    const result = {
      adjusted: true,
      entry: null,
      previous: "10",
      target: "20",
      message: "Slot reconciled",
    };
    fetchMock.mockResolvedValue(jsonResponse(200, result));

    await expect(
      api.adjustSlot({ location: "loc-1", commodity: "BTC", target_amount: "20" }),
    ).resolves.toEqual(result);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/entries/adjust`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      location: "loc-1",
      commodity: "BTC",
      target_amount: "20",
    });
  });
});
