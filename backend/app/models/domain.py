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

    - ``internal``: a real, user controlled account (bank account, cash, ...);
      only money parked in internal locations counts toward tracked balances.
    - ``income``  : a sink from which money can only flow inward.
    - ``expense`` : a sink to which money can only flow outward.
    - ``system``  : any off-books node owned by the ledger itself (a reconciler,
      an adjustment account, ...). It behaves like the old per-location
      "excluded" flag: money there never appears in the tracked balances and
      its flows are not income/expense.
    """

    INTERNAL = "internal"
    INCOME = "income"
    EXPENSE = "expense"
    SYSTEM = "system"


class CommodityKind(str, Enum):
    """The broad class a commodity belongs to (for grouping / formatting)."""

    CURRENCY = "currency"
    CRYPTO = "crypto"
    STOCK = "stock"
    OTHER = "other"


class TradeSide(str, Enum):
    """Direction of a commodity trade: acquiring (buy) or disposing (sell)."""

    BUY = "buy"
    SELL = "sell"


@dataclass(frozen=True)
class Commodity:
    """A unit money can be held in: a fiat currency, crypto, or a security.

    ``precision`` is the number of decimal places the unit is quoted to
    (``2`` for USD, ``0`` for JPY, ``8`` for BTC). Commodities are global
    (not owned by a user) and form the third axis of the ledger, alongside
    locations and budgets.
    """

    id: str
    symbol: str
    name: str
    kind: CommodityKind
    precision: int
    source: PriceSource | None = None
    ref: str | None = None


class PriceSource(str, Enum):
    """Where an observed price came from (``manual`` always wins)."""

    MANUAL = "manual"
    FRANKFURTER = "frankfurter"
    OPEN_ER_API = "open_er_api"
    COINGECKO = "coingecko"
    YAHOO = "yahoo"
    NASDAQ = "nasdaq"


@dataclass(frozen=True)
class CommodityCandidate:
    """A commodity offered by a source's discovery API, before it is added.

    ``ref`` is the source's own identifier (a currency code, a CoinGecko coin
    id, a ticker) and is what a later price fetch uses.
    """

    symbol: str
    name: str
    kind: CommodityKind
    precision: int
    source: PriceSource | None = None
    ref: str | None = None


@dataclass(frozen=True)
class PricePoint:
    """One observed price for a commodity, in the user's base currency.

    ``date`` is the day the price applies to; ``as_of`` is when the quote was
    actually observed (feeds publish with a lag). The value is the price of a
    single unit of the commodity in the base currency.
    """

    commodity_id: str
    date: datetime
    price: Decimal
    source: PriceSource
    as_of: datetime | None = None


@dataclass(frozen=True)
class LedgerPosting:
    """A single leg of an entry: signed quantity of one commodity at a slot.

    ``commodity`` is the commodity id, or ``None`` for the user's base
    currency. A movement entry holds two ordered postings; a trade or any
    multi-leg entry holds as many as it needs.
    """

    id: str
    entry_id: str
    transaction_date: datetime
    location_id: str
    budget_id: str
    commodity: str | None
    qty: Decimal


@dataclass(frozen=True)
class Holding:
    """A quantity of one commodity held at one location, with its base value."""

    location: Location
    commodity_id: str | None
    symbol: str
    quantity: Decimal
    price: Decimal | None
    value: Decimal | None


@dataclass(frozen=True)
class HoldingsReport:
    """Per-location commodity holdings plus the valued balance sheet.

    ``holdings`` includes unpriced rows (``value is None``); ``net_worth`` and
    the asset/liability/available splits only count priced rows, so an unknown
    price never silently becomes zero.
    """

    holdings: list[Holding] = field(default_factory=list)
    net_worth: Decimal = Decimal("0.00")
    available: Decimal = Decimal("0.00")
    assets: Decimal = Decimal("0.00")
    liabilities: Decimal = Decimal("0.00")

    def unpriced(self) -> list[Holding]:
        return [entry for entry in self.holdings if entry.value is None]


@dataclass(frozen=True)
class Location:
    """A real account or a system money flow node.

    ``liquid`` marks whether an ``internal`` account's balance counts as
    readily available money. It only has meaning for ``internal`` locations
    (every other type is treated as liquid by construction) and defaults to
    ``True`` so existing accounts keep counting toward available cash.
    """

    id: str
    name: str
    location_type: LocationType
    liquid: bool = True


@dataclass(frozen=True)
class Budget:
    """A virtual allocation / categorisation node.

    Every budget is always included in the tracked summary; there is no
    per-budget exclude flag.
    """

    id: str
    name: str
    parent_id: str | None = None


@dataclass(frozen=True)
class LedgerMovement:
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
    commodity: str | None = None


@dataclass(frozen=True)
class LocationBalance:
    """Real-time net balance of a single location."""

    location: Location
    balance: Decimal


@dataclass(frozen=True)
class LedgerCell:
    """
    The money parked in a single (location, top-level budget) slot.

    ``tracked`` marks slots whose location is an ``internal`` account; every
    other slot (income / expense / system) is shown as off-books. Budgets are
    always included, so no slot is ever excluded on the budget axis.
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
    """Aggregated location balances plus derived net worth.

    ``net_worth`` sums every ``internal`` balance (liquid or not) while
    ``available`` sums only the liquid internal balances. ``assets`` and
    ``liabilities`` split net worth by sign: assets are the positive internal
    balances, liabilities the absolute value of the negative ones. Locked
    savings and debts therefore still move net worth but are excluded from
    spendable cash. ``liquid`` only applies to ``internal`` locations.
    """

    location_balances: list[LocationBalance] = field(default_factory=list)
    net_worth: Decimal = Decimal("0.00")
    available: Decimal = Decimal("0.00")
    assets: Decimal = Decimal("0.00")
    liabilities: Decimal = Decimal("0.00")

    def internal_balances(self) -> list[LocationBalance]:
        return [entry for entry in self.location_balances if entry.location.location_type == LocationType.INTERNAL]

    def liquid_balances(self) -> list[LocationBalance]:
        return [entry for entry in self.internal_balances() if entry.location.liquid]

    def illiquid_balances(self) -> list[LocationBalance]:
        return [entry for entry in self.internal_balances() if not entry.location.liquid]


@dataclass(frozen=True)
class BudgetTotal:
    """Accumulated money assigned to a single budget node for a cash-flow stream."""

    budget: Budget
    total: Decimal


@dataclass(frozen=True)
class CashFlowReport:
    """
    Money flowing into and out of the internal economy.

    - ``total_income``  : movements originating from an ``income`` location.
    - ``total_expense`` : movements terminating at an ``expense`` location.
    - ``income_by_budget``  : income credited to each destination budget.
    - ``expense_by_budget`` : expenses debited from each source budget.
    """

    total_income: Decimal = Decimal("0.00")
    total_expense: Decimal = Decimal("0.00")
    income_by_budget: list[BudgetTotal] = field(default_factory=list)
    expense_by_budget: list[BudgetTotal] = field(default_factory=list)


@dataclass(frozen=True)
class CashFlowBucket:
    """Income/expense totals for a single calendar month (``period`` = YYYY-MM)."""

    period: str
    income: Decimal = Decimal("0.00")
    expense: Decimal = Decimal("0.00")

    @property
    def net(self) -> Decimal:
        return self.income - self.expense


@dataclass(frozen=True)
class CashFlowSeriesReport:
    """Month-by-month income vs expense, with no empty gaps between buckets."""

    buckets: list[CashFlowBucket] = field(default_factory=list)
    total_income: Decimal = Decimal("0.00")
    total_expense: Decimal = Decimal("0.00")


@dataclass(frozen=True)
class NetWorthPoint:
    """Balance-sheet snapshot at the end of a calendar month.

    ``net_worth`` is the running sum of internal balances; ``assets`` and
    ``liabilities`` split it by sign, while ``available``/``illiquid`` split the
    internal balances by the location's ``liquid`` flag. All values are for
    internal locations only, so ``net_worth == assets - liabilities``.
    """

    period: str
    net_worth: Decimal = Decimal("0.00")
    assets: Decimal = Decimal("0.00")
    liabilities: Decimal = Decimal("0.00")
    available: Decimal = Decimal("0.00")
    illiquid: Decimal = Decimal("0.00")


@dataclass(frozen=True)
class NetWorthSeriesReport:
    """Running net-worth history, one point per month with gaps carried forward."""

    points: list[NetWorthPoint] = field(default_factory=list)


@dataclass(frozen=True)
class AnalyticsSnapshot:
    """Combined payload delivered to the dashboard."""

    location_balances: LocationBalancesReport
    cash_flow: CashFlowReport
