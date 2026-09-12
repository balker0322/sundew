import { describe, expect, it } from "vitest";
import {
  averageOfLast,
  budgetExpenseTrend,
  cashFlowTrend,
  rollingAverages,
  runwayMonths,
} from "@/lib/networthReport";
import type { CategoryNode } from "@/lib/expenseReport";
import type { CashFlowBucket } from "@/lib/types";

const bucket = (period: string, income: string, expense: string): CashFlowBucket => {
  const net = (Number(income) || 0) - (Number(expense) || 0);
  return { period, income, expense, net: net.toFixed(2) };
};

const node = (budgetId: string, name: string, amount: number, count = 1): CategoryNode => ({
  budgetId,
  name,
  amount,
  count,
  children: [],
});

describe("rollingAverages", () => {
  it("uses a trailing window and partial windows at the start", () => {
    expect(rollingAverages([1, 2, 3, 4], 2)).toEqual([1, 1.5, 2.5, 3.5]);
  });

  it("handles an empty series and a window larger than the data", () => {
    expect(rollingAverages([], 12)).toEqual([]);
    expect(rollingAverages([2, 4], 12)).toEqual([2, 3]);
  });
});

describe("averageOfLast", () => {
  it("averages only the requested tail", () => {
    expect(averageOfLast([1, 2, 3, 4], 2)).toBe(3.5);
    expect(averageOfLast([5], 12)).toBe(5);
    expect(averageOfLast([], 12)).toBe(0);
  });
});

describe("cashFlowTrend", () => {
  it("adds trailing averages and derives the savings rate from them", () => {
    const trend = cashFlowTrend(
      [bucket("2026-01", "1000.00", "500.00"), bucket("2026-02", "2000.00", "500.00")],
      12,
    );
    expect(trend[0].savingsRate).toBeCloseTo(50, 5);
    expect(trend[1].savingsRate).toBeCloseTo(75, 5);
    // 12-month window still partial: January average is January; February is the mean.
    expect(trend[1].incomeAvg).toBe(1500);
    expect(trend[1].expenseAvg).toBe(500);
    expect(trend[1].savingsRateAvg).toBeCloseTo((1500 - 500) / 1500 * 100, 5);
  });

  it("reports a zero savings rate when there is no income", () => {
    const trend = cashFlowTrend([bucket("2026-01", "0.00", "500.00")]);
    expect(trend[0].savingsRate).toBe(0);
    expect(trend[0].savingsRateAvg).toBe(0);
  });
});

describe("runwayMonths", () => {
  it("divides available cash by the average monthly expense", () => {
    expect(runwayMonths(600, 200)).toBe(3);
  });

  it("returns null when there is no spending to divide by", () => {
    expect(runwayMonths(600, 0)).toBeNull();
    expect(runwayMonths(0, 0)).toBeNull();
  });
});

describe("budgetExpenseTrend", () => {
  it("computes per-month averages, share and change vs the previous window", () => {
    const rows = budgetExpenseTrend(
      [node("food", "Food", 600, 6), node("rent", "Rent", 400, 4)],
      [node("food", "Food", 300, 3)],
      6,
      6,
    );
    expect(rows.map((row) => row.budgetId)).toEqual(["food", "rent"]);
    expect(rows[0].avgPerMonth).toBe(100);
    expect(rows[0].previousAvgPerMonth).toBe(50);
    expect(rows[0].delta).toBeCloseTo(100, 5);
    expect(rows[0].share).toBeCloseTo(60, 5);
    expect(rows[1].previousAvgPerMonth).toBeNull();
    expect(rows[1].delta).toBeNull();
  });
});
