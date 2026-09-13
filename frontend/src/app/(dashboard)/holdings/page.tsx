"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { Card, CardHeader, ErrorBanner, Field, Input, Select } from "@/components/ui/field";
import { api } from "@/lib/api";
import type {
  BudgetRecord,
  CommodityRecord,
  Holding,
  Holdings,
  LocationRecord,
  TradeRecord,
  TradeSide,
} from "@/lib/types";
import { formatDate, formatMoney } from "@/lib/utils";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function SummaryCard({ label, value, hint }: { label: string; value: string; hint?: string }): JSX.Element {
  return (
    <Card>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-slate-100">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{hint}</p> : null}
    </Card>
  );
}

export default function HoldingsPage(): JSX.Element {
  const [holdings, setHoldings] = useState<Holdings | null>(null);
  const [locations, setLocations] = useState<LocationRecord[]>([]);
  const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
  const [commodities, setCommodities] = useState<CommodityRecord[]>([]);
  const [trades, setTrades] = useState<TradeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [location, setLocation] = useState("");
  const [budget, setBudget] = useState("");
  const [commodity, setCommodity] = useState("");
  const [side, setSide] = useState<TradeSide>("buy");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [date, setDate] = useState(today());
  const [saving, setSaving] = useState(false);

  const internalLocations = useMemo(
    () => locations.filter((entry) => entry.type === "internal"),
    [locations],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, l, b, c, t] = await Promise.all([
        api.holdings(),
        api.listLocations(),
        api.listBudgets(),
        api.listCommodities(),
        api.listTrades(),
      ]);
      setHoldings(h);
      setLocations(l);
      setBudgets(b);
      setCommodities(c);
      setTrades(t);
      setLocation((current) => current || l.find((entry) => entry.type === "internal")?.id || "");
      setBudget((current) => current || b[0]?.id || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load holdings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const submitTrade = async (event: FormEvent) => {
    event.preventDefault();
    if (!location || !budget || !commodity || !quantity || !price) {
      setError("Fill in every trade field.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.createTrade({
        date: `${date}T00:00:00.000Z`,
        location,
        budget,
        commodity,
        side,
        quantity,
        price,
      });
      setQuantity("");
      setPrice("");
      const [h, t] = await Promise.all([api.holdings(), api.listTrades()]);
      setHoldings(h);
      setTrades(t);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record trade");
    } finally {
      setSaving(false);
    }
  };

  const removeTrade = async (trade: TradeRecord) => {
    if (!window.confirm(`Delete this ${trade.side} of ${trade.quantity} ${trade.symbol}?`)) return;
    try {
      await api.deleteTrade(trade.id);
      const [h, t] = await Promise.all([api.holdings(), api.listTrades()]);
      setHoldings(h);
      setTrades(t);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete trade");
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-24 text-slate-400">
        <Spinner className="h-6 w-6" />
      </div>
    );
  }

  const base = holdings?.base_currency ?? "USD";
  const grouped = (holdings?.holdings ?? []).reduce<Record<string, Holding[]>>((acc, holding) => {
    (acc[holding.location_name] ??= []).push(holding);
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Holdings</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Commodities held per account, valued in {base}. Unpriced holdings are shown but excluded from totals.
        </p>
      </div>

      <ErrorBanner message={error} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <SummaryCard label={`Net worth (${base})`} value={formatMoney(holdings?.net_worth ?? "0")} />
        <SummaryCard label={`Available (${base})`} value={formatMoney(holdings?.available ?? "0")} />
        <SummaryCard label={`Assets (${base})`} value={formatMoney(holdings?.assets ?? "0")} />
        <SummaryCard label={`Liabilities (${base})`} value={formatMoney(holdings?.liabilities ?? "0")} />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader title="Record a trade" />
          <form className="space-y-4" onSubmit={submitTrade}>
            <Field label="Account" htmlFor="trade_location">
              <Select id="trade_location" value={location} onChange={(event) => setLocation(event.target.value)}>
                {internalLocations.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Budget" htmlFor="trade_budget">
              <Select id="trade_budget" value={budget} onChange={(event) => setBudget(event.target.value)}>
                {budgets.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Side" htmlFor="trade_side">
                <Select id="trade_side" value={side} onChange={(event) => setSide(event.target.value as TradeSide)}>
                  <option value="buy">Buy</option>
                  <option value="sell">Sell</option>
                </Select>
              </Field>
              <Field label="Commodity" htmlFor="trade_commodity">
                <Select
                  id="trade_commodity"
                  value={commodity}
                  onChange={(event) => setCommodity(event.target.value)}
                >
                  <option value="">Select…</option>
                  {commodities.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.symbol}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Quantity" htmlFor="trade_quantity">
                <Input
                  id="trade_quantity"
                  inputMode="decimal"
                  placeholder="0"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </Field>
              <Field label={`Price (${base})`} htmlFor="trade_price">
                <Input
                  id="trade_price"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                />
              </Field>
            </div>
            <Field label="Date" htmlFor="trade_date">
              <Input id="trade_date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            </Field>
            <Button type="submit" loading={saving}>
              Record trade
            </Button>
          </form>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Holdings by account" />
          {Object.keys(grouped).length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-400">No holdings yet.</p>
          ) : (
            <div className="space-y-5">
              {Object.entries(grouped).map(([name, items]) => (
                <div key={name}>
                  <p className="mb-1 text-sm font-medium text-slate-700 dark:text-slate-300">{name}</p>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">
                        <th className="py-1 font-medium">Commodity</th>
                        <th className="py-1 text-right font-medium">Quantity</th>
                        <th className="py-1 text-right font-medium">Price</th>
                        <th className="py-1 text-right font-medium">Value ({base})</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((holding) => (
                        <tr key={`${holding.location_id}-${holding.commodity_id ?? "base"}`} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="py-1.5 font-medium text-slate-800 dark:text-slate-200">{holding.symbol}</td>
                          <td className="py-1.5 text-right tabular-nums text-slate-600 dark:text-slate-300">{holding.quantity}</td>
                          <td className="py-1.5 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            {holding.price ?? "—"}
                          </td>
                          <td className="py-1.5 text-right tabular-nums text-slate-800 dark:text-slate-200">
                            {holding.value !== null ? formatMoney(holding.value) : (
                              <span className="text-xs text-amber-600 dark:text-amber-400">no price</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Recent trades" />
        {trades.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">No trades yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {trades.slice(0, 20).map((trade) => (
              <li key={trade.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="flex items-center gap-3">
                  <span
                    className={
                      trade.side === "buy"
                        ? "rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300"
                        : "rounded-full bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"
                    }
                  >
                    {trade.side}
                  </span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {trade.quantity} {trade.symbol}
                  </span>
                  <span className="text-xs text-slate-400 dark:text-slate-500">
                    @ {trade.price} · {formatMoney(trade.base_amount)} · {formatDate(trade.date)}
                  </span>
                </div>
                <button
                  className="text-xs font-medium text-slate-400 transition hover:text-red-600 dark:text-slate-500 dark:hover:text-red-400"
                  onClick={() => void removeTrade(trade)}
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
