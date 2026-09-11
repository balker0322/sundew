import type { CashFlowBucket, NetWorthPoint } from "./types";

export type DashboardRange = "3m" | "6m" | "12m" | "ytd" | "all";

export const RANGE_OPTIONS: { id: DashboardRange; label: string; caption: string }[] = [
  { id: "3m", label: "3M", caption: "Last 3 months" },
  { id: "6m", label: "6M", caption: "Last 6 months" },
  { id: "12m", label: "12M", caption: "Last 12 months" },
  { id: "ytd", label: "YTD", caption: "Year to date" },
  { id: "all", label: "All", caption: "All time" },
];

export function rangeCaption(range: DashboardRange): string {
  return RANGE_OPTIONS.find((option) => option.id === range)?.caption ?? "Selected period";
}

const TRAILING_MONTHS: Record<"3m" | "6m" | "12m", number> = { "3m": 3, "6m": 6, "12m": 12 };

interface Perioded {
  period: string;
}

/** Restrict a month-keyed series to the selected range (chronological input assumed). */
export function sliceByRange<T extends Perioded>(
  items: T[],
  range: DashboardRange,
  now: Date = new Date(),
): T[] {
  if (range === "all") return items;
  if (range === "ytd") {
    const prefix = `${now.getFullYear()}-`;
    const ytd = items.filter((item) => item.period.startsWith(prefix));
    return ytd.length > 0 ? ytd : items.slice(-12);
  }
  return items.slice(-TRAILING_MONTHS[range]);
}

/**
 * The comparable window immediately before the selected one, used for deltas.
 * Returns an empty list when there is no earlier data (e.g. range `all`).
 */
export function previousWindow<T extends Perioded>(
  items: T[],
  range: DashboardRange,
  now: Date = new Date(),
): T[] {
  if (range === "all" || items.length === 0) return [];
  const window = sliceByRange(items, range, now);
  if (window.length === 0) return [];

  if (range === "ytd") {
    const previousYear = Number(window[0].period.slice(0, 4)) - 1;
    const wanted = new Set(window.map((item) => `${previousYear}-${item.period.slice(5)}`));
    return items.filter((item) => wanted.has(item.period));
  }

  const count = window.length;
  const end = items.length - count;
  const start = Math.max(0, items.length - count * 2);
  return end > 0 ? items.slice(start, end) : [];
}

/** First and last `YYYY-MM` keys of a period series, or null when empty. */
export function periodBounds<T extends Perioded>(items: T[]): { start: string; end: string } | null {
  if (items.length === 0) return null;
  return { start: items[0].period, end: items[items.length - 1].period };
}

/** Inclusive number of calendar days between two `YYYY-MM` month keys. */
export function periodDayCount(start?: string, end?: string): number {
  if (!start || !end) return 0;
  const [startYear, startMonth] = start.split("-").map(Number);
  const [endYear, endMonth] = end.split("-").map(Number);
  if (!startYear || !startMonth || !endYear || !endMonth) return 0;
  const firstDay = Date.UTC(startYear, startMonth - 1, 1);
  const lastDay = Date.UTC(endYear, endMonth, 0);
  const days = Math.round((lastDay - firstDay) / 86_400_000) + 1;
  return Math.max(days, 0);
}

/** Number of weeks (fractional) covered by a `YYYY-MM`..`YYYY-MM` window. */
export function periodWeekCount(start?: string, end?: string): number {
  const days = periodDayCount(start, end);
  return days > 0 ? days / 7 : 0;
}

export function sumMoney<T>(items: T[], key: keyof T): number {
  return items.reduce((total, item) => total + (Number(item[key]) || 0), 0);
}

export interface CashFlowTotals {
  income: number;
  expense: number;
  net: number;
  savingsRate: number;
}

export function totalsFor(buckets: CashFlowBucket[]): CashFlowTotals {
  const income = sumMoney(buckets, "income");
  const expense = sumMoney(buckets, "expense");
  const net = income - expense;
  return { income, expense, net, savingsRate: income > 0 ? (net / income) * 100 : 0 };
}

/** Percentage change from `previous` to `current`, or null when there is no base. */
export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return ((current - previous) / Math.abs(previous)) * 100;
}

export interface NetWorthSummary {
  points: NetWorthPoint[];
  latest: number;
  change: number;
}

/** Net worth for the selected window plus its change since just before the window. */
export function netWorthSummary(
  allPoints: NetWorthPoint[],
  range: DashboardRange,
  now: Date = new Date(),
): NetWorthSummary {
  const points = sliceByRange(allPoints, range, now);
  if (points.length === 0) return { points, latest: 0, change: 0 };
  const firstIndex = allPoints.findIndex((point) => point.period === points[0].period);
  const baseline = firstIndex > 0 ? Number(allPoints[firstIndex - 1].net_worth) || 0 : 0;
  const latest = Number(points[points.length - 1].net_worth) || 0;
  return { points, latest, change: latest - baseline };
}
