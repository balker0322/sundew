import { describe, expect, it } from "vitest";
import {
  buildCategoryTree,
  buildExpenseByLocation,
  expenseTransactions,
  flattenCategories,
  inMonthRange,
  summarize,
  topExpenses,
  utcMonthKey,
} from "@/lib/expenseReport";
import type { BudgetRecord, LocationRecord, TransactionRecord } from "@/lib/types";

const location = (id: string, name: string, type: LocationRecord["type"]): LocationRecord => ({
  id,
  user: "user-1",
  name,
  type,
  liquid: true,
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
});

const budget = (id: string, name: string, parent: string | null = null): BudgetRecord => ({
  id,
  user: "user-1",
  name,
  parent,
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
});

const transaction = (overrides: Partial<TransactionRecord>): TransactionRecord => ({
  id: "tx",
  transaction_date: "2026-09-15T12:00:00.000Z",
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
  created: "2026-09-15T12:00:00.000Z",
  updated: "2026-09-15T12:00:00.000Z",
  ...overrides,
  base_amount: overrides.base_amount ?? overrides.amount ?? "0.00",
});

const locationById = new Map<string, LocationRecord>([
  ["checking", location("checking", "Checking", "internal")],
  ["cash", location("cash", "Cash", "internal")],
  ["bank", location("bank", "Bank", "internal")],
  ["salary", location("salary", "Salary", "income")],
  ["shops", location("shops", "Shops", "expense")],
]);

const budgetById = new Map<string, BudgetRecord>([
  ["general", budget("general", "General")],
  ["food", budget("food", "Food", "general")],
  ["travel", budget("travel", "Travel", "general")],
  ["rent", budget("rent", "Rent")],
]);

const expenses = [
  transaction({ id: "e1", amount: "100.00", source_location: "checking", source_budget: "food" }),
  transaction({ id: "e2", amount: "50.00", source_location: "cash", source_budget: "travel" }),
  transaction({ id: "e3", amount: "200.00", source_location: "bank", source_budget: "rent" }),
];

const income = [
  transaction({
    id: "i1",
    amount: "1000.00",
    source_location: "salary",
    destination_location: "checking",
    source_budget: "general",
    destination_budget: "general",
  }),
];

describe("month helpers", () => {
  it("extracts the UTC month key", () => {
    expect(utcMonthKey("2026-09-01T04:00:00.000Z")).toBe("2026-09");
    expect(utcMonthKey("garbage")).toBe("garbage");
  });

  it("checks month range membership", () => {
    expect(inMonthRange("2026-09", "2026-01", "2026-09")).toBe(true);
    expect(inMonthRange("2025-12", "2026-01", "2026-09")).toBe(false);
    expect(inMonthRange("2026-10", "2026-01", "2026-09")).toBe(false);
    expect(inMonthRange("2026-03")).toBe(true);
  });
});

describe("expenseTransactions", () => {
  const all = [...expenses, ...income, transaction({ id: "t1", source_location: "checking", destination_location: "cash" })];

  it("keeps only expenses", () => {
    expect(expenseTransactions(all, locationById).map((entry) => entry.id)).toEqual(["e1", "e2", "e3"]);
  });

  it("filters by month window", () => {
    const older = transaction({
      id: "old",
      amount: "10.00",
      transaction_date: "2025-01-10T00:00:00.000Z",
    });
    expect(expenseTransactions([...all, older], locationById, "2026-01", "2026-12").map((e) => e.id)).toEqual([
      "e1",
      "e2",
      "e3",
    ]);
  });
});

describe("summarize", () => {
  it("computes totals, average, largest and expense ratio", () => {
    const summary = summarize(expenses, income);
    expect(summary.expense).toBe(350);
    expect(summary.income).toBe(1000);
    expect(summary.count).toBe(3);
    expect(summary.average).toBeCloseTo(350 / 3, 5);
    expect(summary.largest).toBe(200);
    expect(summary.expenseRatio).toBeCloseTo(35, 5);
  });

  it("reports a zero ratio without income", () => {
    expect(summarize(expenses, []).expenseRatio).toBe(0);
  });
});

describe("buildCategoryTree", () => {
  it("rolls sub-budgets into their parent and nests them", () => {
    const roots = buildCategoryTree(expenses, budgetById, "source_budget");
    expect(roots.map((node) => node.name)).toEqual(["Rent", "General"]);

    const general = roots[1];
    expect(general.amount).toBe(150);
    expect(general.count).toBe(2);
    expect(general.children.map((child) => child.name)).toEqual(["Food", "Travel"]);
    expect(general.children[0].amount).toBe(100);
    expect(general.children[1].amount).toBe(50);
  });
});

describe("buildExpenseByLocation", () => {
  it("groups expenses by the paying account, largest first", () => {
    const totals = buildExpenseByLocation(expenses, locationById);
    expect(totals.map((entry) => entry.name)).toEqual(["Bank", "Checking", "Cash"]);
    expect(totals.map((entry) => entry.amount)).toEqual([200, 100, 50]);
  });
});

describe("topExpenses", () => {
  it("returns the largest expenses first", () => {
    expect(topExpenses(expenses, 2).map((entry) => entry.id)).toEqual(["e3", "e1"]);
  });
});

describe("flattenCategories", () => {
  it("hides collapsed children and reveals expanded ones", () => {
    const roots = buildCategoryTree(expenses, budgetById, "source_budget");
    expect(flattenCategories(roots, new Set()).map((row) => row.node.name)).toEqual(["Rent", "General"]);
    expect(flattenCategories(roots, new Set(["general"])).map((row) => row.node.name)).toEqual([
      "Rent",
      "General",
      "Food",
      "Travel",
    ]);
    expect(flattenCategories(roots, new Set(["general"]))[1].hasChildren).toBe(true);
    expect(flattenCategories(roots, new Set(["general"]))[2].depth).toBe(1);
  });
});
