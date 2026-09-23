import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL, api, storeSession } from "@/lib/api";
import type {
  CommodityCandidate,
  CommodityOverview,
  CommodityPriceRefresh,
  CommodityRefreshAll,
} from "@/lib/types";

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

const OVERVIEW: CommodityOverview[] = [
  {
    id: "c-usd",
    symbol: "USD",
    name: "US Dollar",
    kind: "currency",
    precision: 2,
    source: "open_er_api",
    ref: "USD",
    price: null,
    price_source: null,
    as_of: null,
  },
];

const REFRESH: CommodityPriceRefresh = {
  updated: true,
  commodity: {
    ...OVERVIEW[0],
    price: "56",
    price_source: "open_er_api",
    as_of: "2026-09-21T00:00:00Z",
  },
  errors: [],
};

const CANDIDATE: CommodityCandidate = {
  symbol: "BTC",
  name: "Bitcoin",
  kind: "crypto",
  precision: 8,
  source: "coingecko",
  ref: "bitcoin",
};

describe("api commodity helpers", () => {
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

  it("lists the account's commodities with prices", async () => {
    fetchMock.mockResolvedValue(jsonResponse(OVERVIEW));

    await expect(api.commoditiesOverview()).resolves.toEqual(OVERVIEW);

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/commodities/overview`);
  });

  it("searches across all sources", async () => {
    fetchMock.mockResolvedValue(jsonResponse([CANDIDATE]));

    await expect(api.searchCommodities("btc")).resolves.toEqual([CANDIDATE]);

    const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/commodities/search?q=btc`);
  });

  it("adds a commodity", async () => {
    fetchMock.mockResolvedValue(jsonResponse(OVERVIEW[0]));

    await api.addCommodity({ ...CANDIDATE });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/commodities`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toMatchObject({ symbol: "BTC", source: "coingecko" });
  });

  it("removes a commodity", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204, headers: { get: () => null } } as unknown as Response);

    await api.removeCommodity("c-usd");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/commodities/c-usd`);
    expect(init.method).toBe("DELETE");
  });

  it("refreshes a single commodity price", async () => {
    fetchMock.mockResolvedValue(jsonResponse(REFRESH));

    await expect(api.refreshCommodityPrice("c-usd")).resolves.toEqual(REFRESH);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/commodities/c-usd/refresh`);
    expect(init.method).toBe("POST");
  });

  it("refreshes every commodity price", async () => {
    const refreshAll: CommodityRefreshAll = { updated: 2, skipped: 1, errors: [] };
    fetchMock.mockResolvedValue(jsonResponse(refreshAll));

    await expect(api.refreshAllCommodityPrices()).resolves.toEqual(refreshAll);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API_BASE_URL}/commodities/refresh`);
    expect(init.method).toBe("POST");
  });
});
