export type LocationType = "internal" | "income" | "expense";

export interface AuthUser {
  id: string;
  email: string;
  username?: string | null;
  verified: boolean;
  created: string;
  updated: string;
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
  is_active: boolean;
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

export interface TransactionRecord {
  id: string;
  transaction_date: string;
  amount: string;
  source_location: string;
  source_budget: string;
  destination_location: string;
  destination_budget: string;
  description: string | null;
  created: string;
  updated: string;
}

export interface LocationBalance {
  id: string;
  name: string;
  type: LocationType;
  is_active: boolean;
  balance: string;
}

export interface BudgetTotal {
  id: string;
  name: string;
  total: string;
}

export interface AnalyticsOverview {
  transaction_count: number;
  net_worth: string;
  total_income: string;
  total_expense: string;
  location_balances: LocationBalance[];
  income_by_budget: BudgetTotal[];
  expense_by_budget: BudgetTotal[];
}

export interface LocationPayload {
  name: string;
  type: LocationType;
  is_active?: boolean;
}

export interface BudgetPayload {
  name: string;
  parent?: string | null;
}

export interface TransactionPayload {
  transaction_date: string;
  amount: string;
  source_location: string;
  source_budget: string;
  destination_location: string;
  destination_budget: string;
  description?: string | null;
}
