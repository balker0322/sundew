"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Button, Spinner } from "@/components/ui/button";
import { MetricCard } from "@/components/dashboard/MetricCard";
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
      <div className="flex justify-center py-24 text-ink-muted">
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
    <div className="space-y-6">
      <header>
        <p className="text-[13px] font-medium text-dew-deep">What you hold</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-[-0.03em] text-ink sm:text-4xl">Holdings</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-soft">
          Commodities held per account, valued in {base}. Unpriced holdings are shown but excluded from totals.
        </p>
      </header>

      <ErrorBanner message={error} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <MetricCard label="Net worth" value={formatMoney(holdings?.net_worth ?? "0")} />
        <MetricCard label="Available" value={formatMoney(holdings?.available ?? "0")} tone="positive" />
        <MetricCard label="Assets" value={formatMoney(holdings?.assets ?? "0")} />
        <MetricCard label="Liabilities" value={formatMoney(holdings?.liabilities ?? "0")} tone="negative" />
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
            <p className="py-10 text-center text-sm text-ink-muted">No holdings yet.</p>
          ) : (
            <div className="space-y-6">
              {Object.entries(grouped).map(([name, items]) => (
                <div key={name}>
                  <p className="mb-2 text-sm font-medium text-ink-soft">{name}</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-ink-muted">
                          <th className="py-1.5 font-medium">Commodity</th>
                          <th className="py-1.5 text-right font-medium">Quantity</th>
                          <th className="py-1.5 text-right font-medium">Price</th>
                          <th className="py-1.5 text-right font-medium">Value ({base})</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((holding) => (
                          <tr key={`${holding.location_id}-${holding.commodity_id ?? "base"}`} className="border-t border-line">
                            <td className="py-2 font-medium text-ink">{holding.symbol}</td>
                            <td className="py-2 text-right tabular-nums text-ink-soft">{holding.quantity}</td>
                            <td className="py-2 text-right tabular-nums text-ink-muted">
                              {holding.price ?? "—"}
                            </td>
                            <td className="py-2 text-right tabular-nums text-ink">
                              {holding.value !== null ? (
                                formatMoney(holding.value)
                              ) : (
                                <span className="text-xs text-dew-deep">no price</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Recent trades" />
        {trades.length === 0 ? (
          <p className="py-6 text-center text-sm text-ink-muted">No trades yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {trades.slice(0, 20).map((trade) => (
              <li key={trade.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <span
                    className={
                      trade.side === "buy"
                        ? "rounded-full bg-up-soft px-2.5 py-0.5 text-xs font-medium capitalize text-up"
                        : "rounded-full bg-down-soft px-2.5 py-0.5 text-xs font-medium capitalize text-down"
                    }
                  >
                    {trade.side}
                  </span>
                  <span className="font-medium text-ink">
                    {trade.quantity} {trade.symbol}
                  </span>
                  <span className="text-xs text-ink-muted">
                    @ {trade.price} · {formatMoney(trade.base_amount)} · {formatDate(trade.date)}
                  </span>
                </div>
                <button
                  className="text-xs font-medium text-ink-muted transition hover:text-down"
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
