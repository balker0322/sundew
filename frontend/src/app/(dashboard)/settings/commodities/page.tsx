"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, ErrorBanner, Input, Select, SuccessBanner } from "@/components/ui/field";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api";
import type {
  CommodityCandidate,
  CommodityKind,
  CommodityOverview,
  PriceSource,
} from "@/lib/types";
import { formatDate } from "@/lib/utils";

const KIND_OPTIONS: Array<{ value: CommodityKind | "all"; label: string }> = [
  { value: "all", label: "All kinds" },
  { value: "currency", label: "Currency" },
  { value: "crypto", label: "Crypto" },
  { value: "stock", label: "Stock" },
  { value: "other", label: "Other" },
];

// Discovery runs across every source; results are labelled with their kind and
// source, so there is no source picker.
const FEEDABLE: CommodityKind[] = ["currency", "crypto", "stock"];

const SOURCE_LABELS: Record<PriceSource, string> = {
  manual: "manual",
  frankfurter: "frankfurter",
  open_er_api: "open.er-api",
  coingecko: "coingecko",
  yahoo: "yahoo",
  nasdaq: "nasdaq",
};

export default function CommoditiesPage(): JSX.Element {
  const { user } = useAuth();
  const base = user?.base_currency ?? "USD";

  const [rows, setRows] = useState<CommodityOverview[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<CommodityKind | "all">("all");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [fetchingAll, setFetchingAll] = useState(false);
  const [bulkMsg, setBulkMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<CommodityCandidate[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await api.commoditiesOverview());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load commodities");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (kind !== "all" && row.kind !== kind) return false;
      if (!needle) return true;
      return row.symbol.toLowerCase().includes(needle) || row.name.toLowerCase().includes(needle);
    });
  }, [rows, query, kind]);

  const fetchPrice = async (row: CommodityOverview) => {
    setBusyId(row.id);
    setRowErrors((current) => ({ ...current, [row.id]: "" }));
    try {
      const result = await api.refreshCommodityPrice(row.id);
      setRows((current) => current.map((item) => (item.id === row.id ? result.commodity : item)));
      if (result.errors.length > 0) {
        setRowErrors((current) => ({ ...current, [row.id]: result.errors.join("; ") }));
      }
    } catch (err) {
      setRowErrors((current) => ({
        ...current,
        [row.id]: err instanceof Error ? err.message : "Fetch failed",
      }));
    } finally {
      setBusyId(null);
    }
  };

  const removeRow = async (row: CommodityOverview) => {
    setBusyId(row.id);
    setRowErrors((current) => ({ ...current, [row.id]: "" }));
    try {
      await api.removeCommodity(row.id);
      setRows((current) => current.filter((item) => item.id !== row.id));
    } catch (err) {
      setRowErrors((current) => ({
        ...current,
        [row.id]: err instanceof Error ? err.message : "Remove failed",
      }));
    } finally {
      setBusyId(null);
    }
  };

  const fetchAll = async () => {
    setFetchingAll(true);
    setBulkMsg(null);
    setRowErrors({});
    try {
      const result = await api.refreshAllCommodityPrices();
      setRows(await api.commoditiesOverview());
      setBulkMsg({
        type: result.errors.length > 0 ? "err" : "ok",
        text:
          result.errors.length > 0
            ? `Updated ${result.updated} price(s). ${result.errors.join("; ")}`
            : `Updated ${result.updated} price(s), skipped ${result.skipped}.`,
      });
    } catch (err) {
      setBulkMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Fetch all failed",
      });
    } finally {
      setFetchingAll(false);
    }
  };

  const runSearch = async () => {
    setSearching(true);
    setSearchError(null);
    try {
      setResults(await api.searchCommodities(search.trim()));
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "Search failed");
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const addCandidate = async (candidate: CommodityCandidate) => {
    setBusyId(candidate.symbol);
    setSearchError(null);
    try {
      await api.addCommodity({
        symbol: candidate.symbol,
        name: candidate.name,
        kind: candidate.kind,
        precision: candidate.precision,
        source: candidate.source,
        ref: candidate.ref,
      });
      setResults((current) => current.filter((item) => item.symbol !== candidate.symbol));
      await load();
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "Could not add commodity");
    } finally {
      setBusyId(null);
    }
  };

  const priced = rows.filter((row) => row.price !== null).length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Commodities</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          The commodities this account uses. Add one from a live source and its price is fetched
          from that source in {base}.
        </p>
      </div>

      <ErrorBanner message={error} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Card>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Commodities
          </p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{rows.length}</p>
        </Card>
        <Card>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
            With a price
          </p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{priced}</p>
        </Card>
        <Card>
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Base currency
          </p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{base}</p>
        </Card>
      </div>

      <Card>
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <Input
              aria-label="Search commodities"
              placeholder="Search symbol or name…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <div className="w-40">
            <Select
              aria-label="Filter by kind"
              value={kind}
              onChange={(event) => setKind(event.target.value as CommodityKind | "all")}
            >
              {KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
          <Button
            variant="secondary"
            onClick={() => void fetchAll()}
            loading={fetchingAll}
            disabled={loading || fetchingAll || busyId !== null || rows.length === 0}
            title="Fetch prices for every commodity"
          >
            Fetch all
          </Button>
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            Reload
          </Button>
        </div>

        {bulkMsg ? (
          bulkMsg.type === "ok" ? (
            <SuccessBanner message={bulkMsg.text} />
          ) : (
            <ErrorBanner message={bulkMsg.text} />
          )
        ) : null}

        {loading ? (
          <div className="flex justify-center py-16 text-slate-400">
            <Spinner className="h-6 w-6" />
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-400">
            No commodities yet. Add one below.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">
                  <th className="py-2 font-medium">Symbol</th>
                  <th className="py-2 font-medium">Name</th>
                  <th className="py-2 font-medium">Kind</th>
                  <th className="py-2 font-medium">Source</th>
                  <th className="py-2 text-right font-medium">Price ({base})</th>
                  <th className="py-2 font-medium">Via</th>
                  <th className="py-2 font-medium">Updated</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => {
                  const feedable = FEEDABLE.includes(row.kind);
                  return (
                    <tr
                      key={row.id}
                      className="border-t border-slate-100 align-top dark:border-slate-800"
                    >
                      <td className="py-2 font-medium text-slate-800 dark:text-slate-200">{row.symbol}</td>
                      <td className="py-2 text-slate-600 dark:text-slate-300">{row.name}</td>
                      <td className="py-2">
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium capitalize text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {row.kind}
                        </span>
                      </td>
                      <td className="py-2 text-slate-500 dark:text-slate-400">
                        {row.source ? SOURCE_LABELS[row.source] : "—"}
                      </td>
                      <td className="py-2 text-right tabular-nums text-slate-800 dark:text-slate-200">
                        {row.price ?? <span className="text-slate-400 dark:text-slate-500">—</span>}
                      </td>
                      <td className="py-2 text-slate-500 dark:text-slate-400">
                        {row.price_source ? SOURCE_LABELS[row.price_source] : "—"}
                      </td>
                      <td className="py-2 text-slate-500 dark:text-slate-400">
                        {row.as_of ? formatDate(row.as_of) : "—"}
                      </td>
                      <td className="py-2 text-right">
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={!feedable || busyId !== null}
                              title={feedable ? "Fetch this commodity's price" : "No feed for this kind"}
                              loading={busyId === row.id}
                              onClick={() => void fetchPrice(row)}
                            >
                              Fetch
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busyId !== null}
                              onClick={() => void removeRow(row)}
                            >
                              Remove
                            </Button>
                          </div>
                          {rowErrors[row.id] ? (
                            <span className="max-w-[16rem] text-right text-xs text-red-600 dark:text-red-400">
                              {rowErrors[row.id]}
                            </span>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card>
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Add a commodity</h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Search every source at once — currencies, crypto and stocks. Results show their kind and
          source; exact symbol matches come first.
        </p>

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <Input
              aria-label="Search commodities"
              placeholder="e.g. peso, bitcoin, apple"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch();
              }}
            />
          </div>
          <Button onClick={() => void runSearch()} loading={searching} disabled={searching || !search.trim()}>
            Search
          </Button>
        </div>

        {searchError ? (
          <p className="mt-3 text-sm text-red-600 dark:text-red-400">{searchError}</p>
        ) : null}

        {results.length > 0 ? (
          <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {results.map((candidate) => (
              <li
                key={`${candidate.source}-${candidate.ref ?? candidate.symbol}`}
                className="flex items-center justify-between gap-3 py-2"
              >
                <div>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    {candidate.symbol} — {candidate.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {candidate.kind} · {SOURCE_LABELS[candidate.source ?? "manual"]} ·
                    precision {candidate.precision}
                    {candidate.ref ? ` · ${candidate.ref}` : ""}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyId === candidate.symbol}
                  disabled={busyId !== null}
                  onClick={() => void addCandidate(candidate)}
                >
                  Add
                </Button>
              </li>
            ))}
          </ul>
        ) : null}

        <p className="mt-4 text-xs text-slate-400 dark:text-slate-500">
          Adding a commodity only links it to your account; use Fetch to store a price. Removing is
          blocked while a commodity is your base currency or is used by entries — its stored prices
          are deleted with it.
        </p>
      </Card>
    </div>
  );
}
