"""
Pure ledger aggregation services.

All arithmetic is performed with ``Decimal``; the values returned here are the
single source of truth for every balance / cash-flow payload served to the UI.

Two views are produced:

* ``compute_location_balances`` — the classic net-worth view over internal
  locations, plus the liquid subset ("available" cash).
* ``compute_visible_ledger`` — the Option-1 slot view where money lives at
  ``(location, budget)`` slots. A slot is **tracked** when its location is an
  ``internal`` account (budgets are always included); money in any other slot
  (income / expense / system) is **off-books**. By construction ``Σ tracked
  location cells == Σ tracked budget cells == tracked_total``.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")

from app.models.domain import (
    Budget,
    BudgetTotal,
    CashFlowBucket,
    CashFlowReport,
    CashFlowSeriesReport,
    LedgerCell,
    LedgerPosting,
    LedgerTransaction,
    Location,
    LocationBalance,
    LocationBalancesReport,
    LocationType,
    NetWorthPoint,
    NetWorthSeriesReport,
    VisibleLedgerReport,
)
from app.services.valuation import PriceBook

ZERO = Decimal("0.00")


def _quantize(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


# --------------------------------------------------------------------------- #
# Classic net-worth view (internal locations only)
# --------------------------------------------------------------------------- #
def compute_location_balances(
    transactions: list[LedgerTransaction],
    locations: list[Location],
) -> LocationBalancesReport:
    """
    Compute the real-time net balance of every location.

    Rule: money arriving at ``destination_location`` increases its balance,
    money leaving ``source_location`` decreases its balance. Net worth is the
    sum over internal locations only; available cash additionally excludes
    internal locations flagged as non-liquid (lock-ups, debts, ...). Assets and
    liabilities split the internal balances by sign.
    """
    balances: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for tx in transactions:
        balances[tx.source_location_id] -= tx.amount
        balances[tx.destination_location_id] += tx.amount

    location_balances = [
        LocationBalance(location=location, balance=_quantize(balances[location.id])) for location in locations
    ]

    internal = [entry for entry in location_balances if entry.location.location_type == LocationType.INTERNAL]
    assets = _quantize(sum((entry.balance for entry in internal if entry.balance > ZERO), ZERO))
    liabilities = _quantize(-sum((entry.balance for entry in internal if entry.balance < ZERO), ZERO))
    net_worth = _quantize(sum((entry.balance for entry in internal), ZERO))
    available = _quantize(sum((entry.balance for entry in internal if entry.location.liquid), ZERO))
    return LocationBalancesReport(
        location_balances=location_balances,
        net_worth=net_worth,
        available=available,
        assets=assets,
        liabilities=liabilities,
    )


# --------------------------------------------------------------------------- #
# Active / hierarchy helpers
# --------------------------------------------------------------------------- #
def top_level_of(budgets: list[Budget]) -> dict[str, str]:
    """Map budget id -> its top-level ancestor id (itself when it is a root)."""
    by_id = {budget.id: budget for budget in budgets}
    root_of: dict[str, str] = {}

    def root(budget_id: str) -> str:
        if budget_id in root_of:
            return root_of[budget_id]
        budget = by_id.get(budget_id)
        if budget is None or not budget.parent_id or budget.parent_id == budget_id or budget.parent_id not in by_id:
            root_of[budget_id] = budget_id
            return budget_id
        return root(budget.parent_id)

    for budget in budgets:
        root_of[budget.id] = root(budget.id)
    return root_of


# --------------------------------------------------------------------------- #
# Visible (Option-1) slot view
# --------------------------------------------------------------------------- #
def compute_visible_ledger(
    transactions: list[LedgerTransaction],
    locations: list[Location],
    budgets: list[Budget],
) -> VisibleLedgerReport:
    """
    Aggregate money into (location, top-level budget) cells.

    A cell is ``tracked`` when the location is an ``internal`` account. Money in
    any other slot (income / expense / system locations) is returned as an
    off-books cell so no peso ever disappears from the report. Budgets are
    always included.
    """
    location_map = {location.id: location for location in locations}
    budget_map = {budget.id: budget for budget in budgets}
    root_id_of = top_level_of(budgets)

    # Slots: (location_id, budget_id) -> amount.
    slots: dict[tuple[str, str], Decimal] = defaultdict(lambda: ZERO)
    for tx in transactions:
        if tx.source_location_id in location_map and tx.source_budget_id in budget_map:
            slots[(tx.source_location_id, tx.source_budget_id)] -= tx.amount
        if tx.destination_location_id in location_map and tx.destination_budget_id in budget_map:
            slots[(tx.destination_location_id, tx.destination_budget_id)] += tx.amount

    cells: dict[tuple[str, str, bool], Decimal] = defaultdict(lambda: ZERO)
    for (location_id, budget_id), amount in slots.items():
        location = location_map[location_id]
        root_id = root_id_of[budget_id]
        tracked = location.location_type == LocationType.INTERNAL
        cells[(location_id, root_id, tracked)] += amount

    report_cells: list[LedgerCell] = [
        LedgerCell(
            location=location_map[location_id],
            budget=budget_map[root_id],
            amount=_quantize(amount),
            tracked=tracked,
        )
        for (location_id, root_id, tracked), amount in cells.items()
    ]

    tracked_total = _quantize(sum((cell.amount for cell in report_cells if cell.tracked), ZERO))
    hidden_total = _quantize(sum((cell.amount for cell in report_cells if not cell.tracked), ZERO))

    return VisibleLedgerReport(
        cells=report_cells,
        tracked_total=tracked_total,
        hidden_total=hidden_total,
        books_balanced=tracked_total == -hidden_total,
    )


# --------------------------------------------------------------------------- #
# Cash flow across the tracked economy
# --------------------------------------------------------------------------- #
def _roll_to_roots(
    accumulator: dict[str, Decimal],
    budgets: list[Budget],
    root_id_of: dict[str, str],
) -> list[BudgetTotal]:
    """Aggregate leaf budget totals onto their top-level roots."""
    by_id = {budget.id: budget for budget in budgets}
    rolled: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for budget_id, total in accumulator.items():
        root_id = root_id_of.get(budget_id, budget_id)
        rolled[root_id] += total
    return [
        BudgetTotal(budget=by_id[root_id], total=_quantize(total))
        for root_id, total in rolled.items()
        if root_id in by_id
    ]


def compute_cash_flow(
    transactions: list[LedgerTransaction],
    locations: dict[str, Location],
    budgets: dict[str, Budget],
) -> CashFlowReport:
    """
    Summarise money flowing into / out of the internal economy.

    Income = transactions originating at an ``income`` location. Expense =
    transactions terminating at an ``expense`` location. Totals are rolled up
    onto top-level budgets, so income/expense charts are grouped by the budget
    roots the user manages. Money moving to/from a ``system`` location is
    neither income nor expense.
    """
    budget_list = list(budgets.values())
    root_id_of = top_level_of(budget_list)

    total_income = ZERO
    total_expense = ZERO
    income_by_leaf: dict[str, Decimal] = defaultdict(lambda: ZERO)
    expense_by_leaf: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for tx in transactions:
        source_location = locations.get(tx.source_location_id)
        destination_location = locations.get(tx.destination_location_id)
        source_budget = budgets.get(tx.source_budget_id)
        destination_budget = budgets.get(tx.destination_budget_id)

        # Budget attribution is optional (a deleted budget is skipped
        # defensively); a system counterparty never counts as income/expense.
        if source_location is not None and source_location.location_type == LocationType.INCOME:
            total_income += tx.amount
            if destination_budget is not None:
                income_by_leaf[tx.destination_budget_id] += tx.amount

        if destination_location is not None and destination_location.location_type == LocationType.EXPENSE:
            total_expense += tx.amount
            if source_budget is not None:
                expense_by_leaf[tx.source_budget_id] += tx.amount

    def ordered(entries: list[BudgetTotal]) -> list[BudgetTotal]:
        return sorted(entries, key=lambda item: item.total, reverse=True)

    return CashFlowReport(
        total_income=_quantize(total_income),
        total_expense=_quantize(total_expense),
        income_by_budget=ordered(_roll_to_roots(income_by_leaf, budget_list, root_id_of)),
        expense_by_budget=ordered(_roll_to_roots(expense_by_leaf, budget_list, root_id_of)),
    )


# --------------------------------------------------------------------------- #
# Time series (month buckets) & derived ratios
# --------------------------------------------------------------------------- #
def _month_period(value: datetime) -> str:
    """Render a datetime as its calendar-month key, ``YYYY-MM``."""
    return f"{value.year:04d}-{value.month:02d}"


def _shift_month(period: str, delta: int) -> str:
    """Offset a ``YYYY-MM`` key by ``delta`` months."""
    year, month = (int(part) for part in period.split("-"))
    index = year * 12 + (month - 1) + delta
    return f"{index // 12:04d}-{index % 12 + 1:02d}"


def _month_span(start: str, end: str) -> list[str]:
    """Inclusive list of ``YYYY-MM`` keys from ``start`` to ``end``."""
    periods: list[str] = []
    current = start
    while current <= end:
        periods.append(current)
        current = _shift_month(current, 1)
    return periods


def compute_cashflow_series(
    transactions: list[LedgerTransaction],
    locations: list[Location],
) -> CashFlowSeriesReport:
    """
    Bucket income and expense by calendar month.

    Uses the same type-based rules as ``compute_cash_flow``: income is money
    originating at an ``income`` location, expense is money terminating at an
    ``expense`` location, and flows through ``system`` nodes are neither.
    Consecutive months with no activity are filled with zeros so charts have an
    unbroken axis.
    """
    location_map = {location.id: location for location in locations}
    income: dict[str, Decimal] = defaultdict(lambda: ZERO)
    expense: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for tx in transactions:
        period = _month_period(tx.transaction_date)
        source = location_map.get(tx.source_location_id)
        destination = location_map.get(tx.destination_location_id)
        if source is not None and source.location_type == LocationType.INCOME:
            income[period] += tx.amount
        if destination is not None and destination.location_type == LocationType.EXPENSE:
            expense[period] += tx.amount

    present = sorted(set(income) | set(expense))
    buckets = [
        CashFlowBucket(
            period=period,
            income=_quantize(income[period]),
            expense=_quantize(expense[period]),
        )
        for period in (_month_span(present[0], present[-1]) if present else [])
    ]
    return CashFlowSeriesReport(
        buckets=buckets,
        total_income=_quantize(sum(income.values(), ZERO)),
        total_expense=_quantize(sum(expense.values(), ZERO)),
    )


def compute_networth_series(
    transactions: list[LedgerTransaction],
    locations: list[Location],
) -> NetWorthSeriesReport:
    """
    Replay the ledger chronologically and snapshot the balance sheet monthly.

    Only ``internal`` locations are tracked. At each month end the running
    per-location balances are split into positive (``assets``) and negative
    (``liabilities``) totals, plus ``available``/``illiquid`` by the location's
    ``liquid`` flag. Months with no activity carry the previous snapshot
    forward, so ``net_worth == assets - liabilities`` throughout.
    """
    internal = {location.id: location for location in locations if location.location_type == LocationType.INTERNAL}
    ordered = sorted(transactions, key=lambda tx: (tx.transaction_date, tx.id))

    running: dict[str, Decimal] = defaultdict(lambda: ZERO)
    snapshot_at_month: dict[str, dict[str, Decimal]] = {}

    def snapshot() -> dict[str, Decimal]:
        assets = ZERO
        liabilities = ZERO
        available = ZERO
        for location_id, balance in running.items():
            if balance > ZERO:
                assets += balance
            elif balance < ZERO:
                liabilities += -balance
            if internal[location_id].liquid:
                available += balance
        net_worth = assets - liabilities
        return {
            "net_worth": net_worth,
            "assets": assets,
            "liabilities": liabilities,
            "available": available,
            "illiquid": net_worth - available,
        }

    for tx in ordered:
        if tx.destination_location_id in internal:
            running[tx.destination_location_id] += tx.amount
        if tx.source_location_id in internal:
            running[tx.source_location_id] -= tx.amount
        snapshot_at_month[_month_period(tx.transaction_date)] = snapshot()

    present = sorted(snapshot_at_month)
    points: list[NetWorthPoint] = []
    if present:
        carried: dict[str, Decimal] = {}
        for period in _month_span(present[0], present[-1]):
            if period in snapshot_at_month:
                carried = snapshot_at_month[period]
            points.append(
                NetWorthPoint(
                    period=period,
                    net_worth=_quantize(carried["net_worth"]),
                    assets=_quantize(carried["assets"]),
                    liabilities=_quantize(carried["liabilities"]),
                    available=_quantize(carried["available"]),
                    illiquid=_quantize(carried["illiquid"]),
                )
            )

    return NetWorthSeriesReport(points=points)


def _month_end(period: str) -> date:
    """Last calendar day of a ``YYYY-MM`` key."""
    year, month = (int(part) for part in period.split("-"))
    return date(year, 12, 31) if month == 12 else date(year, month + 1, 1) - timedelta(days=1)


def compute_valued_networth_series(
    postings: list[LedgerPosting],
    locations: list[Location],
    price_book: PriceBook,
) -> NetWorthSeriesReport:
    """Running net worth by month end, revaluing every commodity at that date.

    Postings are replayed chronologically keeping a per``(location, commodity)``
    quantity; at each month end the internal holdings are valued with the price
    known by then, so an appreciating crypto balance lifts net worth even
    without a new transaction. Unpriced holdings are excluded from the totals
    rather than counted as zero.
    """
    internal = {location.id: location for location in locations if location.location_type == LocationType.INTERNAL}
    ordered = sorted(postings, key=lambda posting: (posting.transaction_date, posting.id))

    running: dict[tuple[str, str | None], Decimal] = defaultdict(lambda: ZERO)
    snapshot_at_month: dict[str, dict[str, Decimal]] = {}

    def snapshot(period: str) -> dict[str, Decimal]:
        target = _month_end(period)
        location_value: dict[str, Decimal] = defaultdict(lambda: ZERO)
        for (location_id, commodity), quantity in running.items():
            if location_id not in internal or quantity == ZERO:
                continue
            _, _, value = price_book.value(commodity, quantity, target)
            if value is None:
                continue
            location_value[location_id] += value
        assets = sum((value for value in location_value.values() if value > ZERO), ZERO)
        liabilities = -sum((value for value in location_value.values() if value < ZERO), ZERO)
        available = sum(
            (value for location_id, value in location_value.items() if internal[location_id].liquid), ZERO
        )
        net_worth = assets - liabilities
        return {
            "net_worth": net_worth,
            "assets": assets,
            "liabilities": liabilities,
            "available": available,
            "illiquid": net_worth - available,
        }

    for posting in ordered:
        if posting.location_id in internal:
            running[(posting.location_id, posting.commodity)] += posting.qty
        period = _month_period(posting.transaction_date)
        snapshot_at_month[period] = snapshot(period)

    present = sorted(snapshot_at_month)
    points: list[NetWorthPoint] = []
    if present:
        carried: dict[str, Decimal] = {}
        for period in _month_span(present[0], present[-1]):
            if period in snapshot_at_month:
                carried = snapshot_at_month[period]
            points.append(
                NetWorthPoint(
                    period=period,
                    net_worth=_quantize(carried["net_worth"]),
                    assets=_quantize(carried["assets"]),
                    liabilities=_quantize(carried["liabilities"]),
                    available=_quantize(carried["available"]),
                    illiquid=_quantize(carried["illiquid"]),
                )
            )

    return NetWorthSeriesReport(points=points)


def compute_savings_rate(total_income: Decimal, total_expense: Decimal) -> Decimal:
    """Net cash flow as a percentage of income (``0.00`` when income is zero)."""
    if total_income == ZERO:
        return ZERO
    return _quantize((total_income - total_expense) / total_income * 100)
