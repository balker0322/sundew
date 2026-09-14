import { describe, expect, it } from "vitest";
import {
  averageOfLast,
  budgetExpenseTrend,
  cashFlowTrend,
  monthlyExpenseByBudget,
  orderBudgetOptions,
  rollingAverages,
  rollingValuePoints,
  runwayMonths,
} from "@/lib/networthReport";
import type { CategoryNode } from "@/lib/expenseReport";
import type { BudgetRecord, CashFlowBucket, LocationRecord, TransactionRecord } from "@/lib/types";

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

const location = (id: string, name: string, type: LocationRecord["type"]): LocationRecord => ({
  id,
  user: "user-1",
  name,
  type,
  liquid: true,
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
});

const budgetRecord = (id: string, name: string, parent: string | null = null): BudgetRecord => ({
  id,
  user: "user-1",
  name,
  parent,
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
});

const transaction = (overrides: Partial<TransactionRecord>): TransactionRecord => ({
  id: "tx",
  transaction_date: "2026-01-15T12:00:00.000Z",
  amount: "0.00",
  source_commodity: null,
  source_amount: "0.00",
  source_location: "checking",
  source_budget: "food",
  destination_location: "shops",
  destination_budget: "food",
  destination_commodity: null,
  destination_amount: "0.00",
  description: null,
  created: "2026-01-15T12:00:00.000Z",
  updated: "2026-01-15T12:00:00.000Z",
  ...overrides,
  base_amount: overrides.base_amount ?? overrides.amount ?? "0.00",
});

describe("rollingValuePoints", () => {
  it("pairs periods with their value and trailing average", () => {
    expect(rollingValuePoints(["2026-01", "2026-02"], [10, 20], 12)).toEqual([
      { period: "2026-01", value: 10, average: 10 },
      { period: "2026-02", value: 20, average: 15 },
    ]);
  });
});

describe("monthlyExpenseByBudget", () => {
  const locationById = new Map<string, LocationRecord>([
    ["checking", location("checking", "Checking", "internal")],
    ["cash", location("cash", "Cash", "internal")],
    ["salary", location("salary", "Salary", "income")],
    ["shops", location("shops", "Shops", "expense")],
  ]);
  const budgetById = new Map<string, BudgetRecord>([
    ["general", budgetRecord("general", "General")],
    ["food", budgetRecord("food", "Food", "general")],
    ["rent", budgetRecord("rent", "Rent")],
  ]);
  const transactions = [
    transaction({
      id: "e1",
      amount: "100.00",
      source_budget: "food",
      transaction_date: "2026-01-05T00:00:00.000Z",
    }),
    transaction({
      id: "e2",
      amount: "200.00",
      source_location: "cash",
      source_budget: "rent",
      transaction_date: "2026-02-10T00:00:00.000Z",
    }),
    transaction({
      id: "i1",
      amount: "1000.00",
      source_location: "salary",
      destination_location: "checking",
      transaction_date: "2026-01-01T00:00:00.000Z",
    }),
  ];

  it("indexes expenses by month, overall and rolled up to the top-level budget", () => {
    const index = monthlyExpenseByBudget(transactions, locationById, budgetById);
    expect(index.total.get("2026-01")).toBe(100);
    expect(index.total.get("2026-02")).toBe(200);
    expect(index.byBudget.get("general")?.get("2026-01")).toBe(100);
    expect(index.byBudget.get("general")?.get("2026-02")).toBeUndefined();
    expect(index.byBudget.get("rent")?.get("2026-02")).toBe(200);
  });

  it("ignores income movements", () => {
    const index = monthlyExpenseByBudget([transactions[2]], locationById, budgetById);
    expect(index.total.size).toBe(0);
  });
});

describe("orderBudgetOptions", () => {
  const budgets = [
    budgetRecord("rent", "Rent"),
    budgetRecord("food", "Food"),
    budgetRecord("misc", "Misc"),
    budgetRecord("empty", "Empty"),
  ];
  const byBudget = new Map<string, Map<string, number>>([
    ["rent", new Map([["2026-01", 900]])],
    ["food", new Map([["2026-01", 300], ["2026-02", 100]])],
    ["misc", new Map([["2026-01", 0.05]])],
  ]);

  it("sorts by spend and splits negligible budgets to the bottom", () => {
    const { significant, small } = orderBudgetOptions(budgets, byBudget, ["2026-01", "2026-02"]);
    expect(significant.map((option) => option.budgetId)).toEqual(["rent", "food"]);
    expect(significant.map((option) => option.amount)).toEqual([900, 400]);
    expect(small.map((option) => option.budgetId)).toEqual(["misc", "empty"]);
  });

  it("only counts the given window periods", () => {
    const { significant } = orderBudgetOptions(budgets, byBudget, ["2026-02"]);
    expect(significant.map((option) => option.budgetId)).toEqual(["food"]);
  });
});
