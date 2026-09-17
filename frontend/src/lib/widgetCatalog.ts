/**
 * The dashboard widget catalog: a single source of identifiers for every
 * metric, chart, table, composed report block and control the app can render.
 *
 * Each item carries a stable kebab-case ``id`` (used as the in-page anchor and
 * the thing you quote when requesting a widget) and a short ``code`` shown as a
 * badge. The catalog page (`/catalog`) renders these live; keeping the registry
 * here means identifiers never drift from the page.
 */
export type CatalogGroup = "metrics" | "charts" | "tables" | "reports" | "controls";

export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  group: CatalogGroup;
  description: string;
}

export const CATALOG_GROUPS: Array<{ id: CatalogGroup; label: string; description: string }> = [
  { id: "metrics", label: "Metrics", description: "Single-number cards with optional tone, delta and hint." },
  { id: "charts", label: "Charts", description: "Time series, distributions and ranked bars." },
  { id: "tables", label: "Tables & lists", description: "Row-oriented views over the ledger." },
  { id: "reports", label: "Report blocks", description: "Composed panels combining several widgets." },
  { id: "controls", label: "Controls & primitives", description: "Inputs, buttons, banners and layout primitives." },
];

export const WIDGET_CATALOG: CatalogItem[] = [
  // ---- Metrics -----------------------------------------------------------
  { id: "metric-net-worth", code: "M-01", name: "Net worth", group: "metrics", description: "Latest net worth with the change over the selected range." },
  { id: "metric-available", code: "M-02", name: "Available", group: "metrics", description: "Liquid internal balance, with the illiquid remainder as a hint." },
  { id: "metric-assets", code: "M-03", name: "Assets", group: "metrics", description: "Sum of positive internal balances." },
  { id: "metric-liabilities", code: "M-04", name: "Liabilities", group: "metrics", description: "Sum of negative internal balances, as a positive figure." },
  { id: "metric-illiquid", code: "M-05", name: "Illiquid", group: "metrics", description: "Net worth minus available cash." },
  { id: "metric-income", code: "M-06", name: "Income", group: "metrics", description: "Income in the selected range with a period-over-period delta." },
  { id: "metric-expenses", code: "M-07", name: "Expenses", group: "metrics", description: "Expenses in the selected range with a period-over-period delta." },
  { id: "metric-net-savings", code: "M-08", name: "Net savings", group: "metrics", description: "Income minus expenses for the selected range." },
  { id: "metric-savings-rate", code: "M-09", name: "Savings rate", group: "metrics", description: "Net savings as a percentage of income." },
  { id: "metric-avg-income", code: "M-10", name: "Average income / month", group: "metrics", description: "Mean monthly income across the range." },
  { id: "metric-avg-expense", code: "M-11", name: "Average expense / month", group: "metrics", description: "Mean monthly expense across the range." },
  { id: "metric-avg-entry", code: "M-12", name: "Average per entry", group: "metrics", description: "Mean size of an expense entry." },
  { id: "metric-entry-count", code: "M-13", name: "Entry count", group: "metrics", description: "Number of expense entries in the range." },
  { id: "metric-largest-expense", code: "M-14", name: "Largest expense", group: "metrics", description: "Biggest single expense in the range." },
  { id: "metric-expense-ratio", code: "M-15", name: "Expense ratio", group: "metrics", description: "Expenses as a percentage of income." },
  { id: "metric-runway", code: "M-16", name: "Runway", group: "metrics", description: "Months of spending covered by available cash." },
  { id: "metric-books-status", code: "M-17", name: "Books status", group: "metrics", description: "Whether the ledger's debits and credits balance." },

  // ---- Charts ------------------------------------------------------------
  { id: "chart-cashflow", code: "C-01", name: "Cash flow", group: "charts", description: "Monthly income, expenses and net." },
  { id: "chart-networth-trend", code: "C-02", name: "Net worth trend", group: "charts", description: "Month-end net worth as an area." },
  { id: "chart-balance-sheet", code: "C-03", name: "Balance sheet", group: "charts", description: "Assets, liabilities and net worth over time." },
  { id: "chart-monthly-spending", code: "C-04", name: "Monthly spending", group: "charts", description: "Expense bars with an average reference line." },
  { id: "chart-income-trend", code: "C-05", name: "Income trend", group: "charts", description: "Monthly income with a rolling average." },
  { id: "chart-expense-trend", code: "C-06", name: "Expense trend", group: "charts", description: "Monthly expense with a rolling average, filterable by budget." },
  { id: "chart-savings-rate-trend", code: "C-07", name: "Savings rate trend", group: "charts", description: "Monthly savings rate against its rolling average." },
  { id: "chart-runway-trend", code: "C-08", name: "Runway trend", group: "charts", description: "Available cash measured in months of spending." },
  { id: "chart-expenses-by-budget", code: "C-09", name: "Expenses by budget", group: "charts", description: "Donut of expense totals per top-level budget." },
  { id: "chart-income-by-budget", code: "C-10", name: "Income by budget", group: "charts", description: "Donut of income totals per top-level budget." },
  { id: "chart-accounts-bars", code: "C-11", name: "Accounts", group: "charts", description: "Tracked location balances as ranked bars." },
  { id: "chart-budgets-bars", code: "C-12", name: "Budget report", group: "charts", description: "Money per top-level budget as ranked bars." },
  { id: "chart-top-categories", code: "C-13", name: "Top categories", group: "charts", description: "Largest expense categories as ranked bars." },
  { id: "chart-spending-by-account", code: "C-14", name: "Spending by account", group: "charts", description: "Expenses grouped by the account they left." },
  { id: "chart-activity-calendar", code: "C-15", name: "Activity calendar", group: "charts", description: "Daily entry counts as a GitHub-style contribution grid." },
  { id: "chart-spending-calendar", code: "C-16", name: "Spending calendar", group: "charts", description: "Daily spending as a contribution grid." },
  { id: "chart-cashflow-calendar", code: "C-17", name: "Cash flow calendar", group: "charts", description: "Daily net cash flow (income minus expenses) as a signed grid." },

  // ---- Tables & lists ----------------------------------------------------
  { id: "table-recent-movements", code: "T-01", name: "Recent movements", group: "tables", description: "Latest entries with account, date and signed amount." },
  { id: "table-largest-expenses", code: "T-02", name: "Largest expenses", group: "tables", description: "Top expenses in the range." },
  { id: "table-expense-entries", code: "T-03", name: "Expense entries", group: "tables", description: "Every expense row with date, budget, account and amount." },
  { id: "table-budget-breakdown", code: "T-04", name: "Budget breakdown", group: "tables", description: "Expense totals rolled up through the budget tree." },
  { id: "table-holdings", code: "T-05", name: "Holdings", group: "tables", description: "Per-commodity positions with price and base value." },
  { id: "table-trades", code: "T-06", name: "Trades", group: "tables", description: "Recorded buys and sells with their cash value." },

  // ---- Report blocks -----------------------------------------------------
  { id: "report-overview-summary", code: "R-01", name: "Overview summary", group: "reports", description: "The dashboard's metric row: net worth, cash flow and savings." },
  { id: "report-cashflow-panel", code: "R-02", name: "Cash flow panel", group: "reports", description: "Cash-flow chart plus the expense/income donuts." },
  { id: "report-balance-sheet-panel", code: "R-03", name: "Balance sheet panel", group: "reports", description: "Net-worth and balance-sheet charts together." },
  { id: "report-expenses-block", code: "R-04", name: "Expenses report block", group: "reports", description: "Expense summary metrics, monthly trend and top categories." },
  { id: "report-networth-block", code: "R-05", name: "Net worth report block", group: "reports", description: "Balance-sheet metrics with the income and expense trends." },

  // ---- Controls & primitives --------------------------------------------
  { id: "control-range-selector", code: "U-01", name: "Range selector", group: "controls", description: "3M / 6M / 12M / YTD / All time-range switch." },
  { id: "control-small-balance-toggle", code: "U-02", name: "Small balance toggle", group: "controls", description: "Show or hide negligible balances." },
  { id: "control-budget-filter", code: "U-03", name: "Budget filter", group: "controls", description: "Select grouping all budgets or a single one." },
  { id: "control-buttons", code: "U-04", name: "Buttons", group: "controls", description: "Primary, secondary, danger and ghost variants in two sizes." },
  { id: "control-fields", code: "U-05", name: "Form fields", group: "controls", description: "Labelled inputs, selects and checkboxes." },
  { id: "control-banners", code: "U-06", name: "Banners", group: "controls", description: "Error and success inline messages." },
  { id: "control-cards", code: "U-07", name: "Cards", group: "controls", description: "The base surface and its header." },
  { id: "control-spinner", code: "U-08", name: "Spinner", group: "controls", description: "Loading indicator." },
];

export const CATALOG_ITEM_BY_ID: Record<string, CatalogItem> = Object.fromEntries(
  WIDGET_CATALOG.map((item) => [item.id, item]),
);
