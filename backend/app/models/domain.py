"""
Pure domain models for the double-entry ledger.

These classes are intentionally free of any PocketBase / transport concerns so
that business logic (`services/calculation.py`) operates against a stable,
well-typed vocabulary rather than raw database records.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from enum import Enum


class LocationType(str, Enum):
    """
    Classification of a ledger node.

    - ``internal``: a real, user controlled account (bank account, cash, ...).
    - ``income``  : an external sink from which money can only flow inward.
    - ``expense`` : an external sink to which money can only flow outward.
    """

    INTERNAL = "internal"
    INCOME = "income"
    EXPENSE = "expense"


@dataclass(frozen=True)
class Location:
    """A real account or an external money flow node."""

    id: str
    name: str
    location_type: LocationType
    is_active: bool = True


@dataclass(frozen=True)
class Budget:
    """A virtual allocation / categorisation node.

    ``is_active`` controls whether money parked under this budget counts toward
    the tracked summary (Option-1 visible ledger); inactive budgets are shown
    as off-books.
    """

    id: str
    name: str
    parent_id: str | None = None
    is_active: bool = True


@dataclass(frozen=True)
class LedgerTransaction:
    """
    An atomic double-entry movement.

    Every movement is anchored by four nodes:
    source_location, source_budget, destination_location and destination_budget.
    """

    id: str
    amount: Decimal
    transaction_date: datetime
    source_location_id: str
    source_budget_id: str
    destination_location_id: str
    destination_budget_id: str
    description: str | None = None


@dataclass(frozen=True)
class LocationBalance:
    """Real-time net balance of a single location."""

    location: Location
    balance: Decimal


@dataclass(frozen=True)
class LedgerCell:
    """
    The money parked in a single (location, top-level budget) slot.

    ``tracked`` marks slots whose location is an active internal account and
    whose budget tree is active; every other slot is shown as off-books.
    ``amount`` aggregates the slot across the budget tree's leaves.
    """

    location: Location
    budget: Budget
    amount: Decimal
    tracked: bool


@dataclass(frozen=True)
class VisibleLedgerReport:
    """The Option-1 slot view of the ledger.

    ``Σ tracked location cells == Σ tracked budget cells == tracked_total`` by
    construction; ``hidden_total`` mirrors ``tracked_total`` (closed ledger).
    """

    cells: list[LedgerCell] = field(default_factory=list)
    tracked_total: Decimal = Decimal("0.00")
    hidden_total: Decimal = Decimal("0.00")
    books_balanced: bool = True


@dataclass(frozen=True)
class LocationBalancesReport:
    """Aggregated location balances plus derived net worth."""

    location_balances: list[LocationBalance] = field(default_factory=list)
    net_worth: Decimal = Decimal("0.00")

    def internal_balances(self) -> list[LocationBalance]:
        return [entry for entry in self.location_balances if entry.location.location_type == LocationType.INTERNAL]


@dataclass(frozen=True)
class BudgetTotal:
    """Accumulated money assigned to a single budget node for a cash-flow stream."""

    budget: Budget
    total: Decimal


@dataclass(frozen=True)
class CashFlowReport:
    """
    Money flowing into and out of the internal economy.

    - ``total_income``  : movements originating from an external ``income`` location.
    - ``total_expense`` : movements terminating at an external ``expense`` location.
    - ``income_by_budget``  : income credited to each destination budget.
    - ``expense_by_budget`` : expenses debited from each source budget.
    """

    total_income: Decimal = Decimal("0.00")
    total_expense: Decimal = Decimal("0.00")
    income_by_budget: list[BudgetTotal] = field(default_factory=list)
    expense_by_budget: list[BudgetTotal] = field(default_factory=list)


@dataclass(frozen=True)
class AnalyticsSnapshot:
    """Combined payload delivered to the dashboard."""

    location_balances: LocationBalancesReport
    cash_flow: CashFlowReport
