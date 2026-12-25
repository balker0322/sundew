export type LocationType = "internal" | "income" | "expense" | "system";

export type CommodityKind = "currency" | "crypto" | "stock" | "other";

export type PriceSource = "manual" | "frankfurter" | "open_er_api" | "coingecko" | "yahoo" | "nasdaq";

export interface CommodityRecord {
  id: string;
  symbol: string;
  name: string;
  kind: CommodityKind;
  precision: number;
  source: PriceSource | null;
  ref: string | null;
  created: string;
  updated: string;
}

/** A commodity offered by a source's discovery API, before it is added. */
export interface CommodityCandidate {
  symbol: string;
  name: string;
  kind: CommodityKind;
  precision: number;
  source: PriceSource | null;
  ref: string | null;
}

/** Payload for adding a discovered commodity to the account. */
export interface CommodityCreatePayload {
  symbol: string;
  name: string;
  kind: CommodityKind;
  precision: number;
  source?: PriceSource | null;
  ref?: string | null;
}

export interface PriceRecord {
  id: string;
  commodity: string;
  symbol: string;
  date: string;
  price: string;
  source: PriceSource;
  as_of: string;
  created: string;
  updated: string;
}

export interface LatestPrice {
  commodity: string;
  symbol: string;
  date: string | null;
  price: string | null;
  source: PriceSource | null;
  as_of?: string | null;
}

/** An account commodity plus its last-known price in the user's base. */
export interface CommodityOverview {
  id: string;
  symbol: string;
  name: string;
  kind: CommodityKind;
  precision: number;
  source: PriceSource | null;
  ref: string | null;
  price: string | null;
  price_source: PriceSource | null;
  as_of: string | null;
}

/** Result of fetching one commodity's price from its feed. */
export interface CommodityPriceRefresh {
  updated: boolean;
  commodity: CommodityOverview;
  errors: string[];
}

/** Result of fetching prices for every commodity in the account. */
export interface CommodityRefreshAll {
  updated: number;
  skipped: number;
  errors: string[];
}

export type TradeSide = "buy" | "sell";

export interface TradeRecord {
  id: string;
  date: string;
  note: string | null;
  location: string;
  budget: string;
  commodity: string;
  symbol: string;
  side: TradeSide;
  quantity: string;
  price: string;
  base_amount: string;
}

export interface TradePayload {
  date: string;
  note?: string | null;
  location: string;
  budget: string;
  commodity: string;
  side: TradeSide;
  quantity: string;
  price: string;
}

export interface Holding {
  location_id: string;
  location_name: string;
  location_type: LocationType;
  liquid: boolean;
  commodity_id: string | null;
  symbol: string;
  quantity: string;
  price: string | null;
  value: string | null;
}

export interface Holdings {
  base_currency: string;
  net_worth: string;
  available: string;
  assets: string;
  liabilities: string;
  holdings: Holding[];
}

export interface AuthUser {
  id: string;
  email: string;
  username?: string | null;
  base_currency: string;
  verified: boolean;
  created: string;
  updated: string;
  reconcile_location?: string | null;
  reconcile_budget?: string | null;
  reconcile_date?: string | null;
  coingecko_api_key_set: boolean;
  is_admin: boolean;
}

export interface AdminConfig {
  public_url: string;
  variables: Record<string, string>;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
}

export interface LocationRecord {
  id: string;
  user: string;
  name: string;
  type: LocationType;
  liquid: boolean;
  created: string;
  updated: string;
}

export interface BudgetRecord {
  id: string;
  user: string;
  name: string;
  parent: string | null;
  created: string;
  updated: string;
}

export interface EntryRecord {
  id: string;
  transaction_date: string;
  amount: string;
  base_amount: string | null;
  source_location: string;
  source_budget: string;
  source_commodity: string | null;
  source_amount: string;
  destination_location: string;
  destination_budget: string;
  destination_commodity: string | null;
  destination_amount: string;
  description: string | null;
  created: string;
  updated: string;
}

export interface LedgerCell {
  location_id: string;
  location_name: string;
  location_type: LocationType;
  budget_id: string;
  budget_name: string;
  amount: string;
  tracked: boolean;
}

export interface BudgetTotal {
  id: string;
  name: string;
  total: string;
}

export interface AnalyticsBalances {
  tracked_total: string;
  hidden_total: string;
  books_balanced: boolean;
  cells: LedgerCell[];
  budgets: BudgetTotal[];
}

export interface AnalyticsOverview extends AnalyticsBalances {
  entry_count: number;
  total_income: string;
  total_expense: string;
  net_worth: string;
  available: string;
  illiquid: string;
  assets: string;
  liabilities: string;
  net: string;
  savings_rate: string;
  income_by_budget: BudgetTotal[];
  expense_by_budget: BudgetTotal[];
}

export interface CashFlowBucket {
  period: string;
  income: string;
  expense: string;
  net: string;
}

export interface CashFlowSeries {
  buckets: CashFlowBucket[];
}

export interface NetWorthPoint {
  period: string;
  net_worth: string;
  assets: string;
  liabilities: string;
  available: string;
  illiquid: string;
}

export interface NetWorthSeries {
  points: NetWorthPoint[];
}

export interface AnalyticsDashboard {
  overview: AnalyticsOverview;
  cashflow_series: CashFlowSeries;
  networth_series: NetWorthSeries;
  entries: EntryRecord[];
  locations: LocationRecord[];
  budgets: BudgetRecord[];
}

export interface LocationPayload {
  name: string;
  type: LocationType;
  liquid?: boolean;
}

export interface BudgetPayload {
  name: string;
  parent?: string | null;
}

export interface EntryPayload {
  transaction_date: string;
  source_location: string;
  source_budget: string;
  source_commodity: string | null;
  source_amount: string;
  destination_location: string;
  destination_budget: string;
  destination_commodity: string | null;
  destination_amount: string;
  description?: string | null;
}

// ---- File import (Money Manager) ------------------------------------------
export interface CsvRowIssue {
  row_number: number;
  reason: string;
}

export interface ExistingLocationPlan {
  name: string;
  type: LocationType;
}

export interface NewLocationPlan {
  name: string;
  suggested_type: LocationType;
}

export interface ImportPreview {
  file_name: string;
  total_rows: number;
  rows_to_create: number;
  rows_to_skip_duplicates: number;
  rows_to_skip_before_last: number;
  rows_to_skip_zero: number;
  last_transaction_date: string | null;
  commodity: string;
  invalid_rows: CsvRowIssue[];
  existing_locations: ExistingLocationPlan[];
  new_locations: NewLocationPlan[];
  budgets_to_create: string[];
}

export interface ImportResult {
  created: number;
  skipped_duplicates: number;
  skipped_before_last: number;
  skipped_zero: number;
  failed: CsvRowIssue[];
  created_locations: string[];
  created_budgets: string[];
  last_transaction_date: string | null;
  commodity: string;
}

/** Live progress emitted while a large import streams from the server. */
export interface ImportProgress {
  done: number;
  total: number;
}

// ---- Full-account backup / restore ----------------------------------------
export interface BackupCounts {
  entries: number;
  locations: number;
  budgets: number;
  commodities: number;
  prices: number;
}

export interface BackupPreview {
  format: string;
  format_version: number;
  app_version: string;
  exported_at: string;
  backup: BackupCounts;
  current: BackupCounts;
  base_currency: string | null;
  feed_api_keys: string[];
  missing_commodities: string[];
}

export interface BackupRestoreResult {
  created_entries: number;
  created_locations: number;
  created_budgets: number;
  created_prices: number;
  failed: CsvRowIssue[];
}

// ---- Account settings ------------------------------------------------------
export interface FeedConnection {
  ok: boolean;
  detail: string;
}

export interface ProfilePayload {
  username?: string | null;
  base_currency?: string | null;
  reconcile_location?: string | null;
  reconcile_budget?: string | null;
  reconcile_date?: string | null;
  coingecko_api_key?: string | null;
}

/** Force a ``(location, budget, commodity)`` slot to a target quantity. */
export interface SlotAdjustPayload {
  location: string;
  commodity?: string | null;
  target_amount: string;
}

export interface SlotAdjustResult {
  adjusted: boolean;
  entry: EntryRecord | null;
  previous: string;
  target: string;
  message: string;
}

export interface PasswordChangePayload {
  current_password: string;
  new_password: string;
  password_confirm: string;
}

export interface ApiTokenRecord {
  id: string;
  label: string;
  created: string;
  last_used_at: string | null;
}

export interface ApiTokenIssued extends ApiTokenRecord {
  token: string;
}

export interface McpEndpointRecord {
  id: string;
  label: string;
  slug: string;
  url: string;
  allow_write: boolean;
  created: string;
  last_used_at: string | null;
}

export interface McpEndpointCreatePayload {
  label: string;
  allow_write?: boolean;
}

export interface McpEndpointUpdatePayload {
  label?: string;
  allow_write?: boolean;
}
