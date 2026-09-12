import { describe, expect, it } from "vitest";
import {
  netWorthSummary,
  percentChange,
  periodDayCount,
  periodWeekCount,
  previousWindow,
  rangeCaption,
  sliceByRange,
  totalsFor,
} from "@/lib/dashboard";
import type { CashFlowBucket, NetWorthPoint } from "@/lib/types";

const bucket = (period: string, income = "0.00", expense = "0.00"): CashFlowBucket => ({
  period,
  income,
  expense,
  net: (Number(income) - Number(expense)).toFixed(2),
});

const monthly: CashFlowBucket[] = [
  bucket("2025-01", "1000.00", "400.00"),
  bucket("2025-02", "1000.00", "300.00"),
  bucket("2025-03", "1000.00", "500.00"),
  bucket("2026-01", "2000.00", "600.00"),
  bucket("2026-02", "2000.00", "800.00"),
  bucket("2026-03", "2000.00", "1000.00"),
];

describe("sliceByRange", () => {
  it("takes the trailing N months", () => {
    expect(sliceByRange(monthly, "3m").map((item) => item.period)).toEqual([
      "2026-01",
      "2026-02",
      "2026-03",
    ]);
    expect(sliceByRange(monthly, "6m")).toHaveLength(6);
  });

  it("returns everything for the all-time range", () => {
    expect(sliceByRange(monthly, "all")).toHaveLength(6);
  });

  it("keeps only the current year for YTD", () => {
    const ytd = sliceByRange(monthly, "ytd", new Date("2026-05-01"));
    expect(ytd.map((item) => item.period)).toEqual(["2026-01", "2026-02", "2026-03"]);
  });

  it("falls back to the trailing year when the current year is empty", () => {
    expect(sliceByRange(monthly, "ytd", new Date("2027-01-01"))).toHaveLength(6);
  });
});

describe("previousWindow", () => {
  it("returns the comparable earlier window", () => {
    expect(previousWindow(monthly, "3m").map((item) => item.period)).toEqual([
      "2025-01",
      "2025-02",
      "2025-03",
    ]);
  });

  it("returns nothing when there is no earlier data", () => {
    expect(previousWindow(monthly, "6m")).toEqual([]);
    expect(previousWindow(monthly, "all")).toEqual([]);
  });

  it("compares YTD against the same months of the prior year", () => {
    const previous = previousWindow(monthly, "ytd", new Date("2026-05-01"));
    expect(previous.map((item) => item.period)).toEqual(["2025-01", "2025-02", "2025-03"]);
  });
});

describe("totalsFor", () => {
  it("sums income and expense and derives the savings rate", () => {
    const totals = totalsFor(sliceByRange(monthly, "3m"));
    expect(totals.income).toBe(6000);
    expect(totals.expense).toBe(2400);
    expect(totals.net).toBe(3600);
    expect(totals.savingsRate).toBeCloseTo(60, 5);
  });

  it("reports a zero savings rate without income", () => {
    expect(totalsFor([bucket("2026-01", "0.00", "100.00")]).savingsRate).toBe(0);
  });
});

describe("percentChange", () => {
  it("computes growth against the previous value", () => {
    expect(percentChange(150, 100)).toBeCloseTo(50);
    expect(percentChange(50, 100)).toBeCloseTo(-50);
  });

  it("returns null when there is no base", () => {
    expect(percentChange(100, 0)).toBeNull();
  });
});

describe("netWorthSummary", () => {
  const points: NetWorthPoint[] = [
    { period: "2025-01", net_worth: "500.00", assets: "500.00", liabilities: "0.00", available: "500.00", illiquid: "0.00" },
    { period: "2026-01", net_worth: "900.00", assets: "900.00", liabilities: "0.00", available: "900.00", illiquid: "0.00" },
    { period: "2026-02", net_worth: "1100.00", assets: "1100.00", liabilities: "0.00", available: "1100.00", illiquid: "0.00" },
    { period: "2026-03", net_worth: "1300.00", assets: "1300.00", liabilities: "0.00", available: "1300.00", illiquid: "0.00" },
  ];

  it("measures the change since just before the window", () => {
    const summary = netWorthSummary(points, "3m");
    expect(summary.latest).toBe(1300);
    expect(summary.change).toBe(800);
    expect(summary.points).toHaveLength(3);
  });

  it("measures from zero across the whole history", () => {
    expect(netWorthSummary(points, "all").change).toBe(1300);
  });

  it("handles an empty series", () => {
    expect(netWorthSummary([], "3m")).toEqual({ points: [], latest: 0, change: 0 });
  });
});

describe("periodDayCount and periodWeekCount", () => {
  it("counts inclusive days across a month window", () => {
    expect(periodDayCount("2026-01", "2026-01")).toBe(31);
    expect(periodDayCount("2026-02", "2026-02")).toBe(28);
    expect(periodDayCount("2026-01", "2026-03")).toBe(90);
  });

  it("converts the window to fractional weeks", () => {
    expect(periodWeekCount("2026-01", "2026-01")).toBeCloseTo(31 / 7, 5);
  });

  it("returns zero without bounds", () => {
    expect(periodDayCount(undefined, "2026-01")).toBe(0);
    expect(periodWeekCount(undefined, undefined)).toBe(0);
  });
});

describe("rangeCaption", () => {
  it("describes each range", () => {
    expect(rangeCaption("12m")).toBe("Last 12 months");
    expect(rangeCaption("all")).toBe("All time");
  });
});
