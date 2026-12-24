import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL, api, storeSession } from "@/lib/api";
import type { BackupPreview, BackupRestoreResult } from "@/lib/types";

function jsonResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (name: string) => (name.toLowerCase() === "content-type" ? "application/json" : null),
    },
    json: async () => body,
  } as unknown as Response;
}

function blobResponse(body: string): Response {
  return {
    ok: true,
    status: 200,
    headers: { get: () => "application/gzip" },
    blob: async () => new Blob([body], { type: "application/gzip" }),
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
    headers: { get: () => "text/event-stream" },
    body: stream,
  } as unknown as Response;
}

const PREVIEW: BackupPreview = {
  format: "sundew-backup",
  format_version: 1,
  app_version: "0.1.0",
  exported_at: "2026-01-01T00:00:00Z",
  backup: { entries: 3, locations: 2, budgets: 1, commodities: 5, prices: 0 },
  current: { entries: 9, locations: 4, budgets: 2, commodities: 5, prices: 1 },
  base_currency: "USD",
  feed_api_keys: ["coingecko"],
  missing_commodities: [],
};

const RESTORE: BackupRestoreResult = {
  created_entries: 3,
  created_locations: 2,
  created_budgets: 1,
  created_prices: 0,
  failed: [],
};

describe("api backup helpers", () => {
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

  it("downloads the account backup", async () => {
    fetchMock.mockResolvedValue(blobResponse("backup-bytes"));

    const blob = await api.exportBackup();

    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBeGreaterThan(0);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/backup/export`);
    expect(init.method).toBe("GET");
  });

  it("previews a backup restore", async () => {
    fetchMock.mockResolvedValue(jsonResponse(PREVIEW));
    const file = new File(["b"], "backup.json.gz", { type: "application/gzip" });

    await expect(api.previewBackupRestore(file)).resolves.toEqual(PREVIEW);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/backup/restore/preview`);
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("restores a backup over the progress stream", async () => {
    fetchMock.mockResolvedValue(
      sseResponse([
        'data: {"type": "start"}\n\n',
        'data: {"type": "progress", "done": 1, "total": 3}\n\n',
        `data: ${JSON.stringify({ type: "result", result: RESTORE })}\n\n`,
      ]),
    );
    const progress: Array<{ done: number; total: number }> = [];
    const file = new File(["b"], "backup.json.gz", { type: "application/gzip" });

    const outcome = await api.restoreBackupStream(file, (event) => progress.push(event));

    expect(outcome.created_entries).toBe(3);
    expect(progress).toEqual([{ done: 1, total: 3 }]);
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/backup/restore/stream`);
  });
});
