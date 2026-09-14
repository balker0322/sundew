import { describe, expect, it } from "vitest";
import type { BudgetRecord, LocationRecord, TransactionRecord } from "@/lib/types";
import {
  matchesTransactionFilters,
  movementKind,
  paginateTransactions,
  referencedBudgetIds,
  referencedLocationIds,
  sortTransactions,
  type TransactionListContext,
  type TransactionListFilters,
} from "@/lib/transactionList";

const location = (id: string, name: string, type: LocationRecord["type"]): LocationRecord => ({
  id,
  user: "user-1",
  name,
  type,
  liquid: true,
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
});

const budget = (id: string, name: string): BudgetRecord => ({
  id,
  user: "user-1",
  name,
  parent: null,
  created: "2026-01-01T00:00:00.000Z",
  updated: "2026-01-01T00:00:00.000Z",
});

const tx = (
  id: string,
  date: string,
  fields: Partial<TransactionRecord> = {},
): TransactionRecord => ({
  id,
  transaction_date: date,
  amount: "1.00",
  source_commodity: null,
  source_amount: "1.00",
  source_location: "checking",
  source_budget: "budget-a",
  destination_location: "expense",
  destination_budget: "budget-a",
  destination_commodity: null,
  destination_amount: "0.00",
  description: null,
  created: date,
  updated: date,
  ...fields,
  base_amount: fields.base_amount ?? fields.amount ?? "1.00",
});

const LOCATIONS = [
  location("checking", "Checking", "internal"),
  location("savings", "Savings", "internal"),
  location("salary", "Salary", "income"),
  location("expense", "Shops", "expense"),
];

const BUDGETS = [budget("budget-a", "Available"), budget("budget-b", "Food")];

const CONTEXT: TransactionListContext = {
  locationById: new Map(LOCATIONS.map((l) => [l.id, l])),
  budgetById: new Map(BUDGETS.map((b) => [b.id, b])),
};

const DEFAULT_FILTERS: TransactionListFilters = {
  query: "",
  flow: "all",
  locationId: "all",
  budgetId: "all",
  dateFrom: "",
  dateTo: "",
  sort: "newest",
};

describe("movementKind", () => {
  it("detects expense when destination is an expense sink", () => {
    expect(movementKind(tx("1", "2026-01-01"), CONTEXT.locationById)).toBe("expense");
  });

  it("detects income when the source is an income source", () => {
    const t = tx("1", "2026-01-01", {
      source_location: "salary",
      destination_location: "checking",
    });
    expect(movementKind(t, CONTEXT.locationById)).toBe("income");
  });

  it("detects a transfer between internal accounts", () => {
    const t = tx("1", "2026-01-01", {
      source_location: "checking",
      destination_location: "savings",
    });
    expect(movementKind(t, CONTEXT.locationById)).toBe("transfer");
  });
});

describe("matchesTransactionFilters", () => {
  const rows = [
    tx("income-1", "2026-01-10", {
      source_location: "salary",
      destination_location: "checking",
      description: "January salary",
    }),
    tx("expense-1", "2026-01-12", {
      source_location: "checking",
      destination_location: "expense",
      description: "Grocery run",
      destination_budget: "budget-b",
    }),
    tx("transfer-1", "2026-01-15", {
      source_location: "checking",
      destination_location: "savings",
      description: "move to savings",
    }),
  ];

  it("keeps every row when no filters are set", () => {
    expect(rows.every((row) => matchesTransactionFilters(row, DEFAULT_FILTERS, CONTEXT))).toBe(true);
  });

  it("filters by flow", () => {
    const incomeOnly = rows.filter((row) =>
      matchesTransactionFilters(row, { ...DEFAULT_FILTERS, flow: "income" }, CONTEXT),
    );
    expect(incomeOnly.map((row) => row.id)).toEqual(["income-1"]);
  });

  it("filters by a participating location", () => {
    const checkingOnly = rows.filter((row) =>
      matchesTransactionFilters(row, { ...DEFAULT_FILTERS, locationId: "checking" }, CONTEXT),
    );
    expect(checkingOnly.map((row) => row.id)).toEqual(["income-1", "expense-1", "transfer-1"]);
  });

  it("filters by an income-source location", () => {
    const salaryOnly = rows.filter((row) =>
      matchesTransactionFilters(row, { ...DEFAULT_FILTERS, locationId: "salary" }, CONTEXT),
    );
    expect(salaryOnly.map((row) => row.id)).toEqual(["income-1"]);
  });

  it("filters by a participating budget", () => {
    const food = rows.filter((row) =>
      matchesTransactionFilters(row, { ...DEFAULT_FILTERS, budgetId: "budget-b" }, CONTEXT),
    );
    expect(food.map((row) => row.id)).toEqual(["expense-1"]);
  });

  it("searches description and account/budget names case-insensitively", () => {
    const matches = (query: string) =>
      rows.filter((row) => matchesTransactionFilters(row, { ...DEFAULT_FILTERS, query }, CONTEXT));
    expect(matches("grocery").map((row) => row.id)).toEqual(["expense-1"]);
    expect(matches("GROCERY").map((row) => row.id)).toEqual(["expense-1"]);
    expect(matches("savings").map((row) => row.id)).toEqual(["transfer-1"]);
    expect(matches("food").map((row) => row.id)).toEqual(["expense-1"]);
    expect(matches("nothing here")).toEqual([]);
  });

  it("combines search and flow filters", () => {
    const matched = rows.filter((row) =>
      matchesTransactionFilters(row, { ...DEFAULT_FILTERS, query: "checking", flow: "income" }, CONTEXT),
    );
    expect(matched.map((row) => row.id)).toEqual(["income-1"]);
  });

  it("filters to an inclusive date range", () => {
    const matched = rows.filter((row) =>
      matchesTransactionFilters(row, { ...DEFAULT_FILTERS, dateFrom: "2026-01-11", dateTo: "2026-01-14" }, CONTEXT),
    );
    expect(matched.map((row) => row.id)).toEqual(["expense-1"]);
  });

  it("honours only the lower or upper date bound", () => {
    const after = rows.filter((row) =>
      matchesTransactionFilters(row, { ...DEFAULT_FILTERS, dateFrom: "2026-01-13" }, CONTEXT),
    );
    expect(after.map((row) => row.id)).toEqual(["transfer-1"]);

    const before = rows.filter((row) =>
      matchesTransactionFilters(row, { ...DEFAULT_FILTERS, dateTo: "2026-01-11" }, CONTEXT),
    );
    expect(before.map((row) => row.id)).toEqual(["income-1"]);
  });

  it("matches on the local calendar date of each transaction", () => {
    const t = tx("late-evening", "2026-01-10T23:30:00.000Z", {
      source_location: "checking",
      destination_location: "expense",
    });
    const filters: TransactionListFilters = { ...DEFAULT_FILTERS, dateFrom: "2026-01-10", dateTo: "2026-01-10" };
    expect(matchesTransactionFilters(t, filters, CONTEXT)).toBe(true);
  });
});

describe("sortTransactions", () => {
  const rows = [
    tx("old", "2026-01-01T00:00:00.000Z"),
    tx("mid", "2026-06-01T00:00:00.000Z"),
    tx("new", "2026-12-01T00:00:00.000Z"),
  ];

  it("sorts newest first by default", () => {
    expect(sortTransactions(rows, "newest").map((row) => row.id)).toEqual(["new", "mid", "old"]);
  });

  it("sorts oldest first when requested", () => {
    expect(sortTransactions(rows, "oldest").map((row) => row.id)).toEqual(["old", "mid", "new"]);
  });

  it("does not mutate the input array", () => {
    const copy = [...rows];
    sortTransactions(rows, "newest");
    expect(rows).toEqual(copy);
  });
});

describe("paginateTransactions", () => {
  const rows = Array.from({ length: 25 }, (_, index) => tx(`tx-${index}`, "2026-01-01T00:00:00.000Z"));

  it("returns the requested slice and totals", () => {
    const result = paginateTransactions(rows, 2, 10);
    expect(result.total).toBe(25);
    expect(result.pageCount).toBe(3);
    expect(result.pageStart).toBe(10);
    expect(result.pageEnd).toBe(20);
    expect(result.rows).toHaveLength(10);
  });

  it("clamps out-of-range pages", () => {
    expect(paginateTransactions(rows, 99, 10).page).toBe(3);
    expect(paginateTransactions(rows, 0, 10).page).toBe(1);
  });

  it("handles an empty collection", () => {
    const result = paginateTransactions([], 1, 10);
    expect(result.total).toBe(0);
    expect(result.pageCount).toBe(1);
    expect(result.rows).toEqual([]);
  });
});

describe("referenced ids", () => {
  it("collects unique location and budget ids", () => {
    const rows = [
      tx("1", "2026-01-01", {
        source_location: "checking",
        destination_location: "savings",
        destination_budget: "budget-b",
      }),
      tx("2", "2026-01-02", { destination_budget: "budget-b" }),
    ];
    expect(referencedLocationIds(rows).sort()).toEqual(["checking", "expense", "savings"]);
    expect(referencedBudgetIds(rows).sort()).toEqual(["budget-a", "budget-b"]);
  });
});
