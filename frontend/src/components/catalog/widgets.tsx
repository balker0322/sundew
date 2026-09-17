"use client";

import { Fragment, useMemo, useState } from "react";
import { BalanceSheetChart } from "@/components/charts/BalanceSheetChart";
import { CashFlowChart } from "@/components/charts/CashFlowChart";
import { CategoryDonut } from "@/components/charts/CategoryDonut";
import { ChartCard } from "@/components/charts/ChartCard";
import { ContributionCalendar, parseDateKey, toDateKey, type CalendarDay } from "@/components/charts/ContributionCalendar";
import { ExpenseTrendChart } from "@/components/charts/ExpenseTrendChart";
import { NetWorthChart } from "@/components/charts/NetWorthChart";
import { RankedBars, type RankedBarEntry } from "@/components/charts/RankedBars";
import { RollingTrendChart } from "@/components/charts/RollingTrendChart";
import { MetricCard, type DeltaTone, type MetricTone } from "@/components/dashboard/MetricCard";
import { RangeSelector } from "@/components/dashboard/RangeSelector";
import { SmallBalanceToggle } from "@/components/dashboard/SmallBalanceToggle";
import { Button, Spinner } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  Checkbox,
  ErrorBanner,
  Field,
  Input,
  Select,
  SuccessBanner,
} from "@/components/ui/field";
import {
  netWorthSummary,
  percentChange,
  periodBounds,
  previousWindow,
  rangeCaption,
  sliceByRange,
  totalsFor,
  type DashboardRange,
} from "@/lib/dashboard";
import {
  buildCategoryTree,
  buildExpenseByLocation,
  expenseEntries,
  incomeEntries,
  isExpense,
  isIncome,
  summarize,
  topExpenses,
  type CategoryNode,
} from "@/lib/expenseReport";
import {
  cashFlowTrend,
  monthlyExpenseByBudget,
  orderBudgetOptions,
  rollingValuePoints,
  runwayMonths,
} from "@/lib/networthReport";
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
import { cn, formatDate, formatMoney, formatMonthLabel, formatPercent, formatSignedMoney } from "@/lib/utils";

const SMALL_THRESHOLD = 0.1;

export interface CatalogData {
  baseCurrency: string;
  overview: AnalyticsOverview | null;
  cashflow: CashFlowBucket[];
  networth: NetWorthPoint[];
  entries: EntryRecord[];
  locations: LocationRecord[];
  budgets: BudgetRecord[];
  holdings: Holdings | null;
  trades: TradeRecord[];
  commodities: CommodityRecord[];
  prices: LatestPrice[];
  locationById: Map<string, LocationRecord>;
  budgetById: Map<string, BudgetRecord>;
}

type Renderer = (props: { data: CatalogData }) => JSX.Element;

// --------------------------------------------------------------------------- //
// Shared derivations
// --------------------------------------------------------------------------- //
const signedPercent = (value: number): string =>
  `${value >= 0 ? "+" : "-"}${formatPercent(Math.abs(value))}`;

function trackedLocationRows(data: CatalogData): RankedBarEntry[] {
  const byLocation = new Map<string, RankedBarEntry>();
  for (const cell of data.overview?.cells ?? []) {
    if (!cell.tracked) continue;
    const current = byLocation.get(cell.location_id) ?? {
      id: cell.location_id,
      name: cell.location_name,
      amount: 0,
    };
    current.amount += Number(cell.amount) || 0;
    byLocation.set(cell.location_id, current);
  }
  return [...byLocation.values()].sort((a, b) => b.amount - a.amount);
}

function budgetRows(data: CatalogData): RankedBarEntry[] {
  return (data.overview?.budgets ?? []).map((budget) => ({
    id: budget.id,
    name: budget.name,
    amount: Number(budget.total) || 0,
  }));
}

function rangeBounds(data: CatalogData, range: DashboardRange): { start?: string; end?: string } {
  return periodBounds(sliceByRange(data.cashflow, range)) ?? {};
}

function rangeExpenses(data: CatalogData, range: DashboardRange): EntryRecord[] {
  const { start, end } = rangeBounds(data, range);
  return expenseEntries(data.entries, data.locationById, start, end);
}

function rangeIncome(data: CatalogData, range: DashboardRange): EntryRecord[] {
  const { start, end } = rangeBounds(data, range);
  return incomeEntries(data.entries, data.locationById, start, end);
}

/** First/last calendar day of the selected range, clamped to today. */
function dayBounds(data: CatalogData, range: DashboardRange): { start: string; end: string } {
  const bounds = periodBounds(sliceByRange(data.cashflow, range)) ?? periodBounds(data.cashflow);
  if (!bounds) {
    const today = toDateKey(new Date());
    return { start: today, end: today };
  }
  const [endYear, endMonth] = bounds.end.split("-").map(Number);
  const lastOfMonth = new Date(endYear, endMonth, 0);
  const today = new Date();
  const end = lastOfMonth > today ? toDateKey(today) : toDateKey(lastOfMonth);
  return { start: `${bounds.start}-01`, end };
}

function dailyTotals(
  entries: EntryRecord[],
  start: string,
  end: string,
  valueOf: (entry: EntryRecord) => number,
): CalendarDay[] {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    const key = entry.transaction_date.slice(0, 10);
    if (key < start || key > end) continue;
    totals.set(key, (totals.get(key) ?? 0) + valueOf(entry));
  }
  return [...totals].map(([date, value]) => ({ date, value }));
}

function movementsOnDay(entries: EntryRecord[], date: string | null): EntryRecord[] {
  if (!date) return [];
  return entries.filter((entry) => entry.transaction_date.slice(0, 10) === date);
}

function formatDayKey(key: string): string {
  return parseDateKey(key).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** The selected day's transactions, shown under a calendar. */
function DayTransactions({
  date,
  entries,
  locationById,
}: {
  date: string | null;
  entries: EntryRecord[];
  locationById: Map<string, LocationRecord>;
}): JSX.Element {
  if (!date) {
    return (
      <p className="mt-4 text-xs text-slate-400 dark:text-slate-500">
        Select a day to see its transactions.
      </p>
    );
  }
  return (
    <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
      <div className="flex items-center justify-between bg-slate-50 px-3 py-2 dark:bg-slate-800/50">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">{formatDayKey(date)}</span>
        <span className="text-xs tabular-nums text-slate-400 dark:text-slate-500">
          {entries.length} {entries.length === 1 ? "transaction" : "transactions"}
        </span>
      </div>
      {entries.length === 0 ? (
        <p className="px-3 py-4 text-sm text-slate-400 dark:text-slate-500">No transactions on this day.</p>
      ) : (
        <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
          {entries.map((entry) => {
            const source = locationById.get(entry.source_location);
            const destination = locationById.get(entry.destination_location);
            const amount = Math.abs(Number(entry.base_amount ?? entry.amount)) || 0;
            const income = isIncome(entry, locationById);
            const expense = isExpense(entry, locationById);
            return (
              <li key={entry.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate text-slate-700 dark:text-slate-300">{entry.description || "Movement"}</p>
                  <p className="truncate text-xs text-slate-400 dark:text-slate-500">
                    {source?.name ?? "Unknown"}
                    {destination ? ` → ${destination.name}` : ""}
                  </p>
                </div>
                <span
                  className={cn(
                    "shrink-0 font-medium tabular-nums",
                    income
                      ? "text-emerald-600 dark:text-emerald-400"
                      : expense
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-slate-600 dark:text-slate-300",
                  )}
                >
                  {income ? formatSignedMoney(amount) : expense ? formatSignedMoney(-amount) : formatMoney(amount)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ledgerCards(data: CatalogData): { available: number; illiquid: number } {
  const available = Number(data.holdings?.available ?? "0") || 0;
  const netWorth = Number(data.holdings?.net_worth ?? "0") || 0;
  return { available, illiquid: netWorth - available };
}

/** Selected calendar day; clicking the same day again clears the selection. */
function useDaySelection(): { selected: string | null; selectDay: (date: string) => void } {
  const [selected, setSelected] = useState<string | null>(null);
  const selectDay = (date: string) => setSelected((current) => (current === date ? null : date));
  return { selected, selectDay };
}

// --------------------------------------------------------------------------- //
// Metrics
// --------------------------------------------------------------------------- //
function MetricWithRange({
  label,
  tone = "default",
  compute,
}: {
  label: string;
  tone?: MetricTone;
  compute: (range: DashboardRange) => {
    value: string;
    delta?: string | null;
    deltaTone?: DeltaTone;
    hint?: string | null;
  };
}): JSX.Element {
  const [range, setRange] = useState<DashboardRange>("12m");
  const result = compute(range);
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <RangeSelector value={range} onChange={setRange} />
      </div>
      <MetricCard
        label={label}
        tone={tone}
        value={result.value}
        delta={result.delta}
        deltaTone={result.deltaTone ?? "neutral"}
        hint={result.hint}
      />
    </div>
  );
}

const M01: Renderer = ({ data }) => (
  <MetricWithRange
    label="Net worth"
    compute={(range) => {
      const summary = netWorthSummary(data.networth, range);
      return {
        value: formatMoney(summary.latest),
        delta: summary.change !== 0 ? formatSignedMoney(summary.change) : null,
        deltaTone: summary.change >= 0 ? "positive" : "negative",
        hint: rangeCaption(range).toLowerCase(),
      };
    }}
  />
);

const M02: Renderer = ({ data }) => {
  const { available, illiquid } = ledgerCards(data);
  return (
    <MetricCard
      label="Available"
      value={formatMoney(available)}
      tone={available >= 0 ? "default" : "negative"}
      hint={`${formatMoney(Math.abs(illiquid))} not liquid`}
    />
  );
};

const M03: Renderer = ({ data }) => (
  <MetricCard label="Assets" value={formatMoney(data.holdings?.assets ?? "0")} tone="positive" />
);

const M04: Renderer = ({ data }) => (
  <MetricCard label="Liabilities" value={formatMoney(data.holdings?.liabilities ?? "0")} tone="negative" />
);

const M05: Renderer = ({ data }) => (
  <MetricCard label="Illiquid" value={formatMoney(ledgerCards(data).illiquid)} />
);

const M06: Renderer = ({ data }) => (
  <MetricWithRange
    label="Income"
    tone="positive"
    compute={(range) => {
      const current = totalsFor(sliceByRange(data.cashflow, range));
      const previousBuckets = previousWindow(data.cashflow, range);
      const previous = totalsFor(previousBuckets);
      const delta = percentChange(current.income, previous.income);
      return {
        value: formatMoney(current.income),
        delta: delta !== null ? signedPercent(delta) : null,
        deltaTone: (delta ?? 0) >= 0 ? "positive" : "negative",
        hint: previousBuckets.length > 0 ? "vs previous period" : null,
      };
    }}
  />
);

const M07: Renderer = ({ data }) => (
  <MetricWithRange
    label="Expenses"
    tone="negative"
    compute={(range) => {
      const current = totalsFor(sliceByRange(data.cashflow, range));
      const previousBuckets = previousWindow(data.cashflow, range);
      const previous = totalsFor(previousBuckets);
      const delta = percentChange(current.expense, previous.expense);
      return {
        value: formatMoney(current.expense),
        delta: delta !== null ? signedPercent(delta) : null,
        deltaTone: (delta ?? 0) <= 0 ? "positive" : "negative",
        hint: previousBuckets.length > 0 ? "vs previous period" : null,
      };
    }}
  />
);

const M08: Renderer = ({ data }) => (
  <MetricWithRange
    label="Net savings"
    compute={(range) => {
      const current = totalsFor(sliceByRange(data.cashflow, range));
      const previousBuckets = previousWindow(data.cashflow, range);
      const previous = totalsFor(previousBuckets);
      const delta = previousBuckets.length > 0 ? current.net - previous.net : null;
      return {
        value: formatMoney(current.net),
        delta: delta !== null ? formatSignedMoney(delta) : null,
        deltaTone: (delta ?? 0) >= 0 ? "positive" : "negative",
      };
    }}
  />
);

const M09: Renderer = ({ data }) => (
  <MetricWithRange
    label="Savings rate"
    compute={(range) => {
      const current = totalsFor(sliceByRange(data.cashflow, range));
      const previousBuckets = previousWindow(data.cashflow, range);
      const previous = totalsFor(previousBuckets);
      const delta = previousBuckets.length > 0 ? current.savingsRate - previous.savingsRate : null;
      return {
        value: formatPercent(current.savingsRate),
        delta: delta !== null ? `${delta >= 0 ? "+" : "-"}${formatPercent(Math.abs(delta))}` : null,
        deltaTone: (delta ?? 0) >= 0 ? "positive" : "negative",
      };
    }}
  />
);

const M10: Renderer = ({ data }) => (
  <MetricWithRange
    label="Average income / month"
    tone="positive"
    compute={(range) => {
      const buckets = sliceByRange(data.cashflow, range);
      const current = totalsFor(buckets);
      return { value: formatMoney(buckets.length > 0 ? current.income / buckets.length : 0) };
    }}
  />
);

const M11: Renderer = ({ data }) => (
  <MetricWithRange
    label="Average expense / month"
    tone="negative"
    compute={(range) => {
      const buckets = sliceByRange(data.cashflow, range);
      const current = totalsFor(buckets);
      return { value: formatMoney(buckets.length > 0 ? current.expense / buckets.length : 0) };
    }}
  />
);

const M12: Renderer = ({ data }) => (
  <MetricWithRange
    label="Average per entry"
    compute={(range) => ({ value: formatMoney(summarize(rangeExpenses(data, range), []).average) })}
  />
);

const M13: Renderer = ({ data }) => (
  <MetricWithRange label="Entry count" compute={(range) => ({ value: String(rangeExpenses(data, range).length) })} />
);

const M14: Renderer = ({ data }) => (
  <MetricWithRange
    label="Largest expense"
    tone="negative"
    compute={(range) => ({ value: formatMoney(summarize(rangeExpenses(data, range), []).largest) })}
  />
);

const M15: Renderer = ({ data }) => (
  <MetricWithRange
    label="Expense ratio"
    compute={(range) => ({
      value: formatPercent(summarize(rangeExpenses(data, range), rangeIncome(data, range)).expenseRatio),
    })}
  />
);

const M16: Renderer = ({ data }) => (
  <MetricWithRange
    label="Runway"
    compute={(range) => {
      const buckets = sliceByRange(data.cashflow, range);
      const average = buckets.length > 0 ? totalsFor(buckets).expense / buckets.length : 0;
      const months = runwayMonths(ledgerCards(data).available, average);
      return { value: months === null ? "∞" : `${months.toFixed(1)} mo`, hint: "at the range's average burn" };
    }}
  />
);

const M17: Renderer = ({ data }) => (
  <MetricCard
    label="Books status"
    value={data.overview?.books_balanced ? "Balanced" : "Out of balance"}
    tone={data.overview?.books_balanced ? "positive" : "negative"}
    hint={`${data.overview?.entry_count ?? 0} entries`}
  />
);

// --------------------------------------------------------------------------- //
// Charts
// --------------------------------------------------------------------------- //
function useRange(initial: DashboardRange = "12m") {
  return useState<DashboardRange>(initial);
}

const C01: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  return (
    <ChartCard
      title="Cash flow"
      subtitle={`${rangeCaption(range)} · income, expenses and net`}
      action={<RangeSelector value={range} onChange={setRange} />}
    >
      <CashFlowChart buckets={sliceByRange(data.cashflow, range)} />
    </ChartCard>
  );
};

const C02: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  return (
    <ChartCard
      title="Net worth trend"
      subtitle="Internal accounts, month end"
      action={<RangeSelector value={range} onChange={setRange} />}
    >
      <NetWorthChart points={sliceByRange(data.networth, range)} />
    </ChartCard>
  );
};

const C03: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  return (
    <ChartCard title="Balance sheet" subtitle={rangeCaption(range)} action={<RangeSelector value={range} onChange={setRange} />}>
      <BalanceSheetChart points={sliceByRange(data.networth, range)} />
    </ChartCard>
  );
};

const C04: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  return (
    <ChartCard
      title="Monthly spending"
      subtitle={`${rangeCaption(range)} · dashed line is the average`}
      action={<RangeSelector value={range} onChange={setRange} />}
    >
      <ExpenseTrendChart buckets={sliceByRange(data.cashflow, range)} />
    </ChartCard>
  );
};

const C05: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const points = cashFlowTrend(sliceByRange(data.cashflow, range)).map((point) => ({
    label: formatMonthLabel(point.period),
    value: point.income,
    average: point.incomeAvg,
  }));
  return (
    <ChartCard title="Income trend" subtitle="Bars are monthly, dashed line is the 12-month average" action={<RangeSelector value={range} onChange={setRange} />}>
      <RollingTrendChart points={points} color="#10b981" valueName="Income" averageName="12-mo avg" />
    </ChartCard>
  );
};

const C06: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const index = useMemo(
    () => monthlyExpenseByBudget(data.entries, data.locationById, data.budgetById),
    [data],
  );
  const periods = sliceByRange(data.cashflow, range).map((bucket) => bucket.period);
  const options = orderBudgetOptions(
    data.budgets.filter((budget) => !budget.parent),
    index.byBudget,
    periods,
  );
  const [budgetId, setBudgetId] = useState("all");
  const series: Map<string, number> =
    budgetId === "all"
      ? index.total
      : index.byBudget.get(budgetId) ?? new Map<string, number>();
  const points = rollingValuePoints(
    periods,
    periods.map((period) => series.get(period) ?? 0),
    12,
  ).map((point) => ({ label: formatMonthLabel(point.period), value: point.value, average: point.average }));
  const selected = data.budgetById.get(budgetId)?.name ?? "All budgets";
  return (
    <ChartCard
      title="Expense trend"
      subtitle={`${selected} · bars are monthly, dashed line is the 12-month average`}
      action={
        <div className="flex items-center gap-2">
          <RangeSelector value={range} onChange={setRange} />
          <Select value={budgetId} onChange={(event) => setBudgetId(event.target.value)} className="w-36">
            <option value="all">All budgets</option>
            {options.significant.map((option) => (
              <option key={option.budgetId} value={option.budgetId}>
                {option.name}
              </option>
            ))}
            {options.small.length > 0 && options.significant.length > 0 ? (
              <option value="__small__" disabled>
                — Small amounts —
              </option>
            ) : null}
            {options.small.map((option) => (
              <option key={option.budgetId} value={option.budgetId}>
                {option.name}
              </option>
            ))}
          </Select>
        </div>
      }
    >
      <RollingTrendChart points={points} color="#f43f5e" valueName="Expenses" averageName="12-mo avg" />
    </ChartCard>
  );
};

const C07: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const points = cashFlowTrend(sliceByRange(data.cashflow, range)).map((point) => ({
    label: formatMonthLabel(point.period),
    value: point.savingsRate,
    average: point.savingsRateAvg,
  }));
  return (
    <ChartCard title="Savings rate trend" subtitle="Monthly rate vs the 12-month average" action={<RangeSelector value={range} onChange={setRange} />}>
      <RollingTrendChart points={points} color="#6366f1" valueName="Savings rate" averageName="12-mo avg" as="line" percent />
    </ChartCard>
  );
};

const C08: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const trend = cashFlowTrend(data.cashflow);
  const averageByPeriod = new Map(trend.map((point) => [point.period, point.expenseAvg]));
  const points = sliceByRange(data.networth, range);
  const values = points.map((point) =>
    runwayMonths(Number(point.available) || 0, averageByPeriod.get(point.period) ?? 0) ?? 0,
  );
  const rolling = rollingValuePoints(
    points.map((point) => point.period),
    values,
    12,
  ).map((point) => ({ label: formatMonthLabel(point.period), value: point.value, average: point.average }));
  return (
    <ChartCard title="Runway" subtitle="How long available cash covers spending" action={<RangeSelector value={range} onChange={setRange} />}>
      <RollingTrendChart points={rolling} color="#f59e0b" valueName="Runway (mo)" averageName="12-mo avg" as="line" />
    </ChartCard>
  );
};

const C09: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const data2 = buildCategoryTree(rangeExpenses(data, range), data.budgetById, "source_budget").map((node) => ({
    id: node.budgetId,
    name: node.name,
    total: String(node.amount),
  }));
  return (
    <ChartCard title="Expenses by budget" subtitle={rangeCaption(range)} action={<RangeSelector value={range} onChange={setRange} />}>
      <CategoryDonut data={data2} emptyLabel="No expenses recorded." />
    </ChartCard>
  );
};

const C10: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const data2 = buildCategoryTree(rangeIncome(data, range), data.budgetById, "destination_budget").map((node) => ({
    id: node.budgetId,
    name: node.name,
    total: String(node.amount),
  }));
  return (
    <ChartCard title="Income by budget" subtitle={rangeCaption(range)} action={<RangeSelector value={range} onChange={setRange} />}>
      <CategoryDonut data={data2} emptyLabel="No income recorded." />
    </ChartCard>
  );
};

function useSmallBars(rows: RankedBarEntry[]) {
  const [shown, setShown] = useState(false);
  const visible = shown ? rows : rows.filter((entry) => Math.abs(entry.amount) >= SMALL_THRESHOLD);
  return { shown, setShown, visible };
}

const C11: Renderer = ({ data }) => {
  const rows = trackedLocationRows(data);
  const { shown, setShown, visible } = useSmallBars(rows);
  return (
    <ChartCard
      title="Accounts"
      subtitle="Tracked balances"
      action={<SmallBalanceToggle shown={shown} onToggle={() => setShown((current) => !current)} />}
    >
      <RankedBars data={visible} color="indigo" signed emptyLabel="No tracked balances yet." />
    </ChartCard>
  );
};

const C12: Renderer = ({ data }) => {
  const rows = budgetRows(data);
  const { shown, setShown, visible } = useSmallBars(rows);
  return (
    <ChartCard
      title="Budget report"
      subtitle="Money per top-level budget"
      action={<SmallBalanceToggle shown={shown} onToggle={() => setShown((current) => !current)} />}
    >
      <RankedBars data={visible} color="indigo" signed emptyLabel="No budgets yet." />
    </ChartCard>
  );
};

const C13: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const rows = buildCategoryTree(rangeExpenses(data, range), data.budgetById, "source_budget").map((node) => ({
    id: node.budgetId,
    name: node.name,
    amount: node.amount,
  }));
  return (
    <ChartCard title="Top categories" subtitle={rangeCaption(range)} action={<RangeSelector value={range} onChange={setRange} />}>
      <RankedBars data={rows} color="rose" emptyLabel="No expenses recorded." />
    </ChartCard>
  );
};

const C14: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const rows = buildExpenseByLocation(rangeExpenses(data, range), data.locationById).map((entry) => ({
    id: entry.id,
    name: entry.name,
    amount: entry.amount,
  }));
  return (
    <ChartCard title="Spending by account" subtitle={rangeCaption(range)} action={<RangeSelector value={range} onChange={setRange} />}>
      <RankedBars data={rows} color="amber" emptyLabel="No expenses recorded." />
    </ChartCard>
  );
};

const C15: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const { selected, selectDay } = useDaySelection();
  const { start, end } = dayBounds(data, range);
  const days = dailyTotals(data.entries, start, end, () => 1);
  const total = days.reduce((sum, day) => sum + day.value, 0);
  const dayEntries = movementsOnDay(data.entries, selected);
  return (
    <ChartCard
      title="Activity calendar"
      subtitle={`${rangeCaption(range)} · ${total} entries`}
      action={<RangeSelector value={range} onChange={setRange} />}
    >
      <ContributionCalendar
        days={days}
        start={start}
        end={end}
        color="emerald"
        metricLabel="entries"
        valueFormat={(value) => `${value} ${value === 1 ? "entry" : "entries"}`}
        selectedDate={selected}
        onSelectDay={selectDay}
      />
      <DayTransactions date={selected} entries={dayEntries} locationById={data.locationById} />
    </ChartCard>
  );
};

const C16: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const { selected, selectDay } = useDaySelection();
  const bounds = rangeBounds(data, range);
  const { start, end } = dayBounds(data, range);
  const expenses = expenseEntries(data.entries, data.locationById, bounds.start, bounds.end);
  const days = dailyTotals(expenses, start, end, (entry) => Math.abs(Number(entry.base_amount ?? entry.amount)) || 0);
  const dayEntries = movementsOnDay(data.entries, selected).filter((entry) => isExpense(entry, data.locationById));
  return (
    <ChartCard
      title="Spending calendar"
      subtitle={`${rangeCaption(range)} · darker means more spent`}
      action={<RangeSelector value={range} onChange={setRange} />}
    >
      <ContributionCalendar
        days={days}
        start={start}
        end={end}
        color="rose"
        metricLabel="spending"
        valueFormat={(value) => formatMoney(value)}
        selectedDate={selected}
        onSelectDay={selectDay}
      />
      <DayTransactions date={selected} entries={dayEntries} locationById={data.locationById} />
    </ChartCard>
  );
};

const C17: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const { selected, selectDay } = useDaySelection();
  const bounds = rangeBounds(data, range);
  const { start, end } = dayBounds(data, range);
  const income = incomeEntries(data.entries, data.locationById, bounds.start, bounds.end);
  const expenses = expenseEntries(data.entries, data.locationById, bounds.start, bounds.end);

  const totals = new Map<string, { income: number; expense: number }>();
  const bump = (entries: EntryRecord[], field: "income" | "expense") => {
    for (const entry of entries) {
      const key = entry.transaction_date.slice(0, 10);
      if (key < start || key > end) continue;
      const amount = Math.abs(Number(entry.base_amount ?? entry.amount)) || 0;
      const current = totals.get(key) ?? { income: 0, expense: 0 };
      current[field] += amount;
      totals.set(key, current);
    }
  };
  bump(income, "income");
  bump(expenses, "expense");

  const days: CalendarDay[] = [...totals].map(([date, total]) => ({
    date,
    value: total.income - total.expense,
    meta: `in ${formatMoney(total.income)} / out ${formatMoney(total.expense)}`,
  }));

  const dayEntries = movementsOnDay(data.entries, selected).filter(
    (entry) => isIncome(entry, data.locationById) || isExpense(entry, data.locationById),
  );

  return (
    <ChartCard
      title="Cash flow calendar"
      subtitle={`${rangeCaption(range)} · green is a net gain, red a net loss`}
      action={<RangeSelector value={range} onChange={setRange} />}
    >
      <ContributionCalendar
        days={days}
        start={start}
        end={end}
        signed
        metricLabel="net"
        valueFormat={(value) => formatSignedMoney(value)}
        selectedDate={selected}
        onSelectDay={selectDay}
      />
      <DayTransactions date={selected} entries={dayEntries} locationById={data.locationById} />
    </ChartCard>
  );
};

// --------------------------------------------------------------------------- //
// Tables & lists
// --------------------------------------------------------------------------- //
const T01: Renderer = ({ data }) => {
  const recent = data.entries.slice(0, 6);
  return (
    <Card>
      <CardHeader title="Recent movements" />
      {recent.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No movements yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {recent.map((entry) => {
            const source = data.locationById.get(entry.source_location);
            const destination = data.locationById.get(entry.destination_location);
            const isIncome = source?.type === "income";
            const isExpense = destination?.type === "expense";
            const amount = Math.abs(Number(entry.base_amount ?? entry.amount)) || 0;
            return (
              <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                    {entry.description || "Movement"}
                  </p>
                  <p className="truncate text-xs text-slate-400 dark:text-slate-500">
                    {formatDate(entry.transaction_date)}
                    {source ? ` · ${source.name}` : ""}
                    {destination ? ` → ${destination.name}` : ""}
                  </p>
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                  {isIncome ? formatSignedMoney(amount) : isExpense ? formatSignedMoney(-amount) : formatMoney(amount)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
};

const T02: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const rows = topExpenses(rangeExpenses(data, range), 6);
  return (
    <Card>
      <CardHeader title="Largest expenses" action={<RangeSelector value={range} onChange={setRange} />} />
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No expenses recorded.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0 truncate text-slate-700 dark:text-slate-300">
                {entry.description || "Expense"}
                <span className="ml-2 text-xs text-slate-400 dark:text-slate-500">
                  {formatDate(entry.transaction_date)}
                </span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {formatMoney(Math.abs(Number(entry.base_amount ?? entry.amount)) || 0)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};

const T03: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const rows = rangeExpenses(data, range).slice(0, 12);
  return (
    <Card>
      <CardHeader title="Expense entries" action={<RangeSelector value={range} onChange={setRange} />} />
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No expenses recorded.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">
                <th className="py-2 pr-4 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium">Budget</th>
                <th className="py-2 pr-4 font-medium">Account</th>
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((entry) => (
                <tr key={entry.id}>
                  <td className="whitespace-nowrap py-2 pr-4 text-slate-600 dark:text-slate-400">
                    {formatDate(entry.transaction_date)}
                  </td>
                  <td className="py-2 pr-4 text-slate-700 dark:text-slate-300">
                    {data.budgetById.get(entry.source_budget)?.name ?? "Unknown"}
                  </td>
                  <td className="py-2 pr-4 text-slate-600 dark:text-slate-400">
                    {data.locationById.get(entry.source_location)?.name ?? "Unknown"}
                  </td>
                  <td className="py-2 text-right font-medium tabular-nums text-rose-600 dark:text-rose-400">
                    {formatMoney(Math.abs(Number(entry.base_amount ?? entry.amount)) || 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
};

function CategoryRows({ nodes, depth = 0 }: { nodes: CategoryNode[]; depth?: number }): JSX.Element {
  return (
    <>
      {nodes.map((node) => (
        <Fragment key={node.budgetId}>
          <tr>
            <td className="py-2 pr-4 text-slate-700 dark:text-slate-300" style={{ paddingLeft: `${depth * 16}px` }}>
              {node.name}
            </td>
            <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-400">{node.count}</td>
            <td className="py-2 text-right font-medium tabular-nums text-slate-800 dark:text-slate-100">
              {formatMoney(node.amount)}
            </td>
          </tr>
          {node.children.length > 0 ? <CategoryRows nodes={node.children} depth={depth + 1} /> : null}
        </Fragment>
      ))}
    </>
  );
}

const T04: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const nodes = buildCategoryTree(rangeExpenses(data, range), data.budgetById, "source_budget");
  return (
    <Card>
      <CardHeader title="Budget breakdown" action={<RangeSelector value={range} onChange={setRange} />} />
      {nodes.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No expenses recorded.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">
              <th className="py-2 pr-4 font-medium">Budget</th>
              <th className="py-2 pr-4 text-right font-medium">Entries</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            <CategoryRows nodes={nodes} />
          </tbody>
        </table>
      )}
    </Card>
  );
};

const T05: Renderer = ({ data }) => {
  const rows = data.holdings?.holdings ?? [];
  return (
    <Card>
      <CardHeader title="Holdings" />
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No holdings yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">
                <th className="py-2 pr-4 font-medium">Account</th>
                <th className="py-2 pr-4 font-medium">Commodity</th>
                <th className="py-2 pr-4 text-right font-medium">Quantity</th>
                <th className="py-2 pr-4 text-right font-medium">Price</th>
                <th className="py-2 text-right font-medium">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((holding) => (
                <tr key={`${holding.location_id}-${holding.commodity_id ?? "base"}`}>
                  <td className="py-2 pr-4 text-slate-700 dark:text-slate-300">{holding.location_name}</td>
                  <td className="py-2 pr-4 text-slate-600 dark:text-slate-400">{holding.symbol}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-400">
                    {holding.quantity}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-400">
                    {holding.price ?? "—"}
                  </td>
                  <td className="py-2 text-right font-medium tabular-nums text-slate-800 dark:text-slate-100">
                    {holding.value !== null ? formatMoney(holding.value) : "Unpriced"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
};

const T06: Renderer = ({ data }) => {
  const rows = data.trades;
  return (
    <Card>
      <CardHeader title="Trades" />
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400 dark:text-slate-500">No trades yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-slate-400 dark:text-slate-500">
                <th className="py-2 pr-4 font-medium">Date</th>
                <th className="py-2 pr-4 font-medium">Commodity</th>
                <th className="py-2 pr-4 font-medium">Side</th>
                <th className="py-2 pr-4 text-right font-medium">Quantity</th>
                <th className="py-2 text-right font-medium">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((trade) => (
                <tr key={trade.id}>
                  <td className="whitespace-nowrap py-2 pr-4 text-slate-600 dark:text-slate-400">{trade.date}</td>
                  <td className="py-2 pr-4 text-slate-700 dark:text-slate-300">{trade.symbol}</td>
                  <td className="py-2 pr-4 capitalize text-slate-600 dark:text-slate-400">{trade.side}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-slate-600 dark:text-slate-400">
                    {trade.quantity}
                  </td>
                  <td className="py-2 text-right font-medium tabular-nums text-slate-800 dark:text-slate-100">
                    {formatMoney(trade.base_amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
};

// --------------------------------------------------------------------------- //
// Report blocks
// --------------------------------------------------------------------------- //
const R01: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const buckets = sliceByRange(data.cashflow, range);
  const previous = previousWindow(data.cashflow, range);
  const current = totalsFor(buckets);
  const prior = totalsFor(previous);
  const netWorth = netWorthSummary(data.networth, range);
  const { available, illiquid } = ledgerCards(data);
  const incomeDelta = percentChange(current.income, prior.income);
  const expenseDelta = percentChange(current.expense, prior.expense);
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <RangeSelector value={range} onChange={setRange} />
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <MetricCard
          label="Net worth"
          value={formatMoney(netWorth.latest)}
          delta={netWorth.change !== 0 ? formatSignedMoney(netWorth.change) : null}
          deltaTone={netWorth.change >= 0 ? "positive" : "negative"}
          hint={rangeCaption(range).toLowerCase()}
        />
        <MetricCard label="Available" value={formatMoney(available)} hint={`${formatMoney(Math.abs(illiquid))} not liquid`} />
        <MetricCard
          label="Income"
          value={formatMoney(current.income)}
          tone="positive"
          delta={incomeDelta !== null ? signedPercent(incomeDelta) : null}
          deltaTone={(incomeDelta ?? 0) >= 0 ? "positive" : "negative"}
        />
        <MetricCard
          label="Expenses"
          value={formatMoney(current.expense)}
          tone="negative"
          delta={expenseDelta !== null ? signedPercent(expenseDelta) : null}
          deltaTone={(expenseDelta ?? 0) <= 0 ? "positive" : "negative"}
        />
        <MetricCard label="Net savings" value={formatMoney(current.net)} tone={current.net >= 0 ? "positive" : "negative"} />
        <MetricCard label="Savings rate" value={formatPercent(current.savingsRate)} tone={current.savingsRate >= 0 ? "positive" : "negative"} />
      </div>
    </div>
  );
};

const R02: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const expenseCategories = buildCategoryTree(rangeExpenses(data, range), data.budgetById, "source_budget").map((node) => ({
    id: node.budgetId,
    name: node.name,
    total: String(node.amount),
  }));
  const incomeCategories = buildCategoryTree(rangeIncome(data, range), data.budgetById, "destination_budget").map((node) => ({
    id: node.budgetId,
    name: node.name,
    total: String(node.amount),
  }));
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <RangeSelector value={range} onChange={setRange} />
      </div>
      <CashFlowChart buckets={sliceByRange(data.cashflow, range)} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <CategoryDonut data={expenseCategories} emptyLabel="No expenses recorded." />
        <CategoryDonut data={incomeCategories} emptyLabel="No income recorded." />
      </div>
    </div>
  );
};

const R03: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const points = sliceByRange(data.networth, range);
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <RangeSelector value={range} onChange={setRange} />
      </div>
      <NetWorthChart points={points} />
      <BalanceSheetChart points={points} />
    </div>
  );
};

const R04: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const expenses = rangeExpenses(data, range);
  const summary = summarize(expenses, rangeIncome(data, range));
  const buckets = sliceByRange(data.cashflow, range);
  const byCategory = buildCategoryTree(expenses, data.budgetById, "source_budget").map((node) => ({
    id: node.budgetId,
    name: node.name,
    amount: node.amount,
  }));
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <RangeSelector value={range} onChange={setRange} />
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <MetricCard label="Total expenses" value={formatMoney(summary.expense)} tone="negative" />
        <MetricCard label="Avg / month" value={formatMoney(buckets.length > 0 ? summary.expense / buckets.length : 0)} />
        <MetricCard label="Avg / entry" value={formatMoney(summary.average)} />
        <MetricCard label="Entries" value={String(summary.count)} />
        <MetricCard label="Largest expense" value={formatMoney(summary.largest)} tone="negative" />
        <MetricCard label="Expense ratio" value={formatPercent(summary.expenseRatio)} />
      </div>
      <ExpenseTrendChart buckets={buckets} />
      <RankedBars data={byCategory} color="rose" emptyLabel="No expenses recorded." />
    </div>
  );
};

const R05: Renderer = ({ data }) => {
  const [range, setRange] = useRange();
  const netWorth = netWorthSummary(data.networth, range);
  const { available, illiquid } = ledgerCards(data);
  const trend = cashFlowTrend(sliceByRange(data.cashflow, range));
  const incomePoints = trend.map((point) => ({ label: formatMonthLabel(point.period), value: point.income, average: point.incomeAvg }));
  const expensePoints = trend.map((point) => ({ label: formatMonthLabel(point.period), value: point.expense, average: point.expenseAvg }));
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <RangeSelector value={range} onChange={setRange} />
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <MetricCard label="Net worth" value={formatMoney(netWorth.latest)} tone={netWorth.latest >= 0 ? "positive" : "negative"} />
        <MetricCard label="Assets" value={formatMoney(data.holdings?.assets ?? "0")} tone="positive" />
        <MetricCard label="Liabilities" value={formatMoney(data.holdings?.liabilities ?? "0")} tone="negative" />
        <MetricCard label="Available" value={formatMoney(available)} />
        <MetricCard label="Illiquid" value={formatMoney(illiquid)} />
      </div>
      <RollingTrendChart points={incomePoints} color="#10b981" valueName="Income" averageName="12-mo avg" />
      <RollingTrendChart points={expensePoints} color="#f43f5e" valueName="Expenses" averageName="12-mo avg" />
    </div>
  );
};

// --------------------------------------------------------------------------- //
// Controls & primitives
// --------------------------------------------------------------------------- //
const U01: Renderer = () => {
  const [range, setRange] = useRange();
  return <RangeSelector value={range} onChange={setRange} />;
};

const U02: Renderer = () => {
  const [shown, setShown] = useState(false);
  return <SmallBalanceToggle shown={shown} onToggle={() => setShown((current) => !current)} />;
};

const U03: Renderer = ({ data }) => {
  const [budgetId, setBudgetId] = useState("all");
  return (
    <Select value={budgetId} onChange={(event) => setBudgetId(event.target.value)} className="w-56">
      <option value="all">All budgets</option>
      {data.budgets.map((budget) => (
        <option key={budget.id} value={budget.id}>
          {budget.name}
        </option>
      ))}
    </Select>
  );
};

const U04: Renderer = () => (
  <div className="flex flex-wrap items-center gap-3">
    <Button>Primary</Button>
    <Button variant="secondary">Secondary</Button>
    <Button variant="danger">Danger</Button>
    <Button variant="ghost">Ghost</Button>
    <Button size="sm" variant="secondary">
      Small
    </Button>
    <Button loading>Loading</Button>
  </div>
);

const U05: Renderer = () => (
  <div className="grid max-w-xl grid-cols-1 gap-4 sm:grid-cols-2">
    <Field label="Amount" htmlFor="catalog-amount" hint="A hint sits under the input.">
      <Input id="catalog-amount" type="number" placeholder="0.00" />
    </Field>
    <Field label="Commodity" htmlFor="catalog-commodity">
      <Select id="catalog-commodity">
        <option>USD</option>
        <option>PHP</option>
        <option>BTC</option>
      </Select>
    </Field>
    <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
      <Checkbox defaultChecked />
      Include small balances
    </label>
  </div>
);

const U06: Renderer = () => (
  <div className="max-w-xl space-y-3">
    <ErrorBanner message="Something went wrong while saving." />
    <SuccessBanner message="Entry saved successfully." />
  </div>
);

const U07: Renderer = () => (
  <Card className="max-w-md">
    <CardHeader title="Card header" action={<Button size="sm" variant="secondary">Action</Button>} />
    <p className="text-sm text-slate-600 dark:text-slate-400">
      A card is the base surface for every panel, chart and table.
    </p>
  </Card>
);

const U08: Renderer = () => (
  <div className="flex items-center gap-3 text-slate-400 dark:text-slate-500">
    <Spinner className="h-6 w-6" />
    <span className="text-sm">Loading…</span>
  </div>
);

// --------------------------------------------------------------------------- //
// Registry: id -> renderer
// --------------------------------------------------------------------------- //
export const WIDGET_RENDERERS: Record<string, Renderer> = {
  "metric-net-worth": M01,
  "metric-available": M02,
  "metric-assets": M03,
  "metric-liabilities": M04,
  "metric-illiquid": M05,
  "metric-income": M06,
  "metric-expenses": M07,
  "metric-net-savings": M08,
  "metric-savings-rate": M09,
  "metric-avg-income": M10,
  "metric-avg-expense": M11,
  "metric-avg-entry": M12,
  "metric-entry-count": M13,
  "metric-largest-expense": M14,
  "metric-expense-ratio": M15,
  "metric-runway": M16,
  "metric-books-status": M17,
  "chart-cashflow": C01,
  "chart-networth-trend": C02,
  "chart-balance-sheet": C03,
  "chart-monthly-spending": C04,
  "chart-income-trend": C05,
  "chart-expense-trend": C06,
  "chart-savings-rate-trend": C07,
  "chart-runway-trend": C08,
  "chart-expenses-by-budget": C09,
  "chart-income-by-budget": C10,
  "chart-accounts-bars": C11,
  "chart-budgets-bars": C12,
  "chart-top-categories": C13,
  "chart-spending-by-account": C14,
  "chart-activity-calendar": C15,
  "chart-spending-calendar": C16,
  "chart-cashflow-calendar": C17,
  "table-recent-movements": T01,
  "table-largest-expenses": T02,
  "table-expense-entries": T03,
  "table-budget-breakdown": T04,
  "table-holdings": T05,
  "table-trades": T06,
  "report-overview-summary": R01,
  "report-cashflow-panel": R02,
  "report-balance-sheet-panel": R03,
  "report-expenses-block": R04,
  "report-networth-block": R05,
  "control-range-selector": U01,
  "control-small-balance-toggle": U02,
  "control-budget-filter": U03,
  "control-buttons": U04,
  "control-fields": U05,
  "control-banners": U06,
  "control-cards": U07,
  "control-spinner": U08,
};
