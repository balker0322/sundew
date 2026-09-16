"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CatalogItem } from "@/components/catalog/CatalogItem";
import { WIDGET_RENDERERS, type CatalogData } from "@/components/catalog/widgets";
import { Button, Spinner } from "@/components/ui/button";
import { Card, ErrorBanner, Input } from "@/components/ui/field";
import { useAuth } from "@/hooks/useAuth";
import { api } from "@/lib/api";
import type {
  AnalyticsOverview,
  BudgetRecord,
  CashFlowBucket,
  CommodityRecord,
  EntryRecord,
  Holdings,
  LatestPrice,
  LocationRecord,
  NetWorthPoint,
  TradeRecord,
} from "@/lib/types";
import { CATALOG_GROUPS, WIDGET_CATALOG } from "@/lib/widgetCatalog";

interface Loaded {
  overview: AnalyticsOverview;
  cashflow: CashFlowBucket[];
  networth: NetWorthPoint[];
  entries: EntryRecord[];
  locations: LocationRecord[];
  budgets: BudgetRecord[];
  holdings: Holdings;
  trades: TradeRecord[];
  commodities: CommodityRecord[];
  prices: LatestPrice[];
}

export default function CatalogPage(): JSX.Element {
  const { user } = useAuth();
  const [state, setState] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [
        overview,
        cashflow,
        networth,
        entries,
        locations,
        budgets,
        holdings,
        trades,
        commodities,
        prices,
      ] = await Promise.all([
        api.overview(),
        api.cashflowSeries(),
        api.networthSeries(),
        api.listEntries(),
        api.listLocations(),
        api.listBudgets(),
        api.holdings(),
        api.listTrades(),
        api.listCommodities(),
        api.latestPrices(),
      ]);
      setState({
        overview,
        cashflow: cashflow.buckets,
        networth: networth.points,
        entries,
        locations,
        budgets,
        holdings,
        trades,
        commodities,
        prices,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the catalog");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const catalogData = useMemo<CatalogData | null>(() => {
    if (!state) return null;
    return {
      baseCurrency: user?.base_currency ?? "USD",
      overview: state.overview,
      cashflow: state.cashflow,
      networth: state.networth,
      entries: state.entries,
      locations: state.locations,
      budgets: state.budgets,
      holdings: state.holdings,
      trades: state.trades,
      commodities: state.commodities,
      prices: state.prices,
      locationById: new Map(state.locations.map((location) => [location.id, location])),
      budgetById: new Map(state.budgets.map((budget) => [budget.id, budget])),
    };
  }, [state, user]);

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return CATALOG_GROUPS.map((group) => ({
      group,
      items: WIDGET_CATALOG.filter((item) => item.group === group.id).filter((item) => {
        if (!needle) return true;
        return (
          item.id.toLowerCase().includes(needle) ||
          item.code.toLowerCase().includes(needle) ||
          item.name.toLowerCase().includes(needle)
        );
      }),
    })).filter((entry) => entry.items.length > 0);
  }, [query]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300">
              CAT
            </span>
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              catalog
            </code>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Dashboard catalog</h1>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Every widget, chart, table and control, rendered live. Quote a widget by its{" "}
            <code className="rounded bg-slate-100 px-1 py-0.5 text-xs dark:bg-slate-800">id</code> or its code badge
            when building a dashboard.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by id, code or name…"
            aria-label="Filter widgets"
            className="w-64"
          />
          <Button variant="secondary" size="sm" onClick={() => void load()}>
            Refresh
          </Button>
        </div>
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      {loading && !catalogData ? (
        <div className="flex justify-center py-24 text-slate-400 dark:text-slate-500">
          <Spinner className="h-6 w-6" />
        </div>
      ) : null}

      {!loading && !catalogData && !error ? (
        <Card>
          <p className="text-sm text-slate-500 dark:text-slate-400">Nothing to show yet.</p>
        </Card>
      ) : null}

      {catalogData
        ? groups.map(({ group, items }) => (
            <section key={group.id} id={`group-${group.id}`} className="scroll-mt-24 space-y-6">
              <div className="border-b border-slate-200 pb-2 dark:border-slate-800">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{group.label}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">{group.description}</p>
              </div>
              <div className="space-y-10">
                {items.map((item) => {
                  const Renderer = WIDGET_RENDERERS[item.id];
                  return (
                    <CatalogItem key={item.id} item={item}>
                      {Renderer ? <Renderer data={catalogData} /> : null}
                    </CatalogItem>
                  );
                })}
              </div>
            </section>
          ))
        : null}

      {catalogData && groups.length === 0 ? (
        <Card>
          <p className="text-sm text-slate-500 dark:text-slate-400">No widgets match “{query}”.</p>
        </Card>
      ) : null}
    </div>
  );
}
