"""Unit tests for the pure ledger aggregation service."""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

import pytest

from app.models.domain import (
    Budget,
    LedgerPosting,
    LedgerTransaction,
    Location,
    LocationBalancesReport,
    LocationType,
    VisibleLedgerReport,
)
from app.services.calculation import (
    compute_cash_flow,
    compute_cashflow_series,
    compute_location_balances,
    compute_savings_rate,
    compute_valued_networth_series,
    compute_visible_ledger,
)
from app.services.valuation import PriceBook

DAY = datetime(2026, 1, 15, tzinfo=UTC)


def _base_book() -> PriceBook:
    """A base-only price book: every quantity is already in the base currency."""
    return PriceBook(base_symbol="USD", symbol_of={}, points_by_commodity={})


def _to_postings(transactions: list[LedgerTransaction]) -> list[LedgerPosting]:
    """Expand base-currency movements into the two postings the series replays."""
    postings: list[LedgerPosting] = []
    for tx in transactions:
        for suffix, location, qty in (
            ("src", tx.source_location_id, -tx.amount),
            ("dst", tx.destination_location_id, tx.amount),
        ):
            postings.append(
                LedgerPosting(
                    id=f"{tx.id}-{suffix}",
                    entry_id=tx.id,
                    transaction_date=tx.transaction_date,
                    location_id=location,
                    budget_id="bud",
                    commodity=None,
                    qty=qty,
                )
            )
    return postings


def _networth_series(transactions: list[LedgerTransaction], locations: list[Location]):
    return compute_valued_networth_series(_to_postings(transactions), locations, _base_book())


def make_transaction(
    record_id: str,
    amount: str,
    source_location: str,
    destination_location: str,
    source_budget: str = "bud-available",
    destination_budget: str = "bud-available",
) -> LedgerTransaction:
    return LedgerTransaction(
        id=record_id,
        amount=Decimal(amount),
        transaction_date=DAY,
        source_location_id=source_location,
        source_budget_id=source_budget,
        destination_location_id=destination_location,
        destination_budget_id=destination_budget,
        description=None,
    )


@pytest.fixture
def world() -> dict:
    locations = [
        Location("checking", "Checking", LocationType.INTERNAL),
        Location("cash", "Wallet", LocationType.INTERNAL),
        Location("salary", "Salary", LocationType.INCOME),
        Location("shops", "Shops", LocationType.EXPENSE),
    ]
    budgets = [
        Budget("available", "Available"),
        Budget("food", "Food"),
        Budget("orphan-expense", "Unlinked"),
    ]
    return {
        "locations": locations,
        "budgets": budgets,
        "location_map": {location.id: location for location in locations},
        "budget_map": {budget.id: budget for budget in budgets},
    }


def test_empty_ledger_produces_zero_report(world) -> None:
    report = compute_location_balances([], world["locations"])
    assert report.net_worth == Decimal("0.00")
    assert all(entry.balance == Decimal("0.00") for entry in report.location_balances)

    cash_flow = compute_cash_flow([], world["location_map"], world["budget_map"])
    assert cash_flow.total_income == Decimal("0.00")
    assert cash_flow.total_expense == Decimal("0.00")
    assert cash_flow.income_by_budget == []
    assert cash_flow.expense_by_budget == []


def test_balances_net_worth_and_cash_flows(world) -> None:
    transactions = [
        # Income: salary -> checking.
        make_transaction("t1", "1000.00", "salary", "checking", destination_budget="available"),
        # Expense: checking -> shops (category food).
        make_transaction("t2", "300.00", "checking", "shops", source_budget="food", destination_budget="food"),
        # Expense from cash.
        make_transaction("t3", "50.00", "cash", "shops", source_budget="food", destination_budget="food"),
        # Internal transfer checking -> cash must not count as income/expense.
        make_transaction("t4", "40.00", "checking", "cash"),
    ]

    report = compute_location_balances(transactions, world["locations"])
    balances = {entry.location.id: entry.balance for entry in report.location_balances}
    assert balances["checking"] == Decimal("660.00")  # +1000 -300 -40
    assert balances["cash"] == Decimal("-10.00")  # -50 +40
    assert balances["salary"] == Decimal("-1000.00")
    assert balances["shops"] == Decimal("350.00")
    assert report.net_worth == Decimal("650.00")  # internal accounts only
    assert report.assets == Decimal("660.00")  # positive internal balances
    assert report.liabilities == Decimal("10.00")  # |negative internal balances|

    cash_flow = compute_cash_flow(transactions, world["location_map"], world["budget_map"])
    assert cash_flow.total_income == Decimal("1000.00")
    assert cash_flow.total_expense == Decimal("350.00")
    assert len(cash_flow.income_by_budget) == 1
    assert cash_flow.income_by_budget[0].budget.id == "available"
    assert cash_flow.income_by_budget[0].total == Decimal("1000.00")
    assert len(cash_flow.expense_by_budget) == 1
    assert cash_flow.expense_by_budget[0].budget.id == "food"
    assert cash_flow.expense_by_budget[0].total == Decimal("350.00")


def test_expense_by_budget_is_sorted_descending(world) -> None:
    transactions = [
        make_transaction("t1", "100.00", "checking", "shops", source_budget="food", destination_budget="food"),
        make_transaction("t2", "400.00", "checking", "shops", source_budget="available", destination_budget="available"),
        make_transaction("t3", "250.00", "cash", "shops", source_budget="food", destination_budget="food"),
    ]
    cash_flow = compute_cash_flow(transactions, world["location_map"], world["budget_map"])
    totals = [entry.budget.id for entry in cash_flow.expense_by_budget]
    assert totals == ["available", "food"]  # descending by total
    assert cash_flow.expense_by_budget[0].total == Decimal("400.00")
    assert cash_flow.expense_by_budget[1].total == Decimal("350.00")


def test_transactions_referencing_deleted_nodes_are_skipped_safely(world) -> None:
    transactions = [
        make_transaction("t1", "10.00", "salary", "checking"),
        make_transaction("t2", "99.00", "ghost-location", "checking"),  # unknown source location
    ]
    report = compute_location_balances(transactions, world["locations"])
    # Money still reaches `checking`; the ghost source just cannot be attributed
    # to any known location (it sits in an unreported negative bucket).
    assert report.net_worth == Decimal("109.00")

    cash_flow = compute_cash_flow(transactions, world["location_map"], world["budget_map"])
    assert cash_flow.total_income == Decimal("10.00")  # only the salary-originated one
    assert cash_flow.total_expense == Decimal("0.00")


def test_amounts_are_quantized_to_two_decimal_places(world) -> None:
    transactions = [make_transaction("t1", "10.005", "salary", "checking")]
    report = compute_location_balances(transactions, world["locations"])
    balances = {entry.location.id: entry.balance for entry in report.location_balances}
    assert balances["checking"] == Decimal("10.01")
    assert report.net_worth == Decimal("10.01")


def test_internal_balances_only_feature_in_net_worth(world) -> None:
    transactions = [make_transaction("t1", "500.00", "salary", "checking")]
    report = compute_location_balances(transactions, world["locations"])
    assert isinstance(report, LocationBalancesReport)
    internal_ids = {entry.location.id for entry in report.internal_balances()}
    assert internal_ids == {"checking", "cash"}


def test_available_excludes_illiquid_internal_balances() -> None:
    locations = [
        Location("checking", "Checking", LocationType.INTERNAL),
        Location("locked", "Locked Savings", LocationType.INTERNAL, liquid=False),
        Location("salary", "Salary", LocationType.INCOME),
        Location("shops", "Shops", LocationType.EXPENSE),
    ]
    transactions = [
        make_transaction("t1", "1000.00", "salary", "checking"),
        make_transaction("t2", "400.00", "checking", "locked"),
    ]
    report = compute_location_balances(transactions, locations)
    # The locked account still counts toward net worth, just not available cash.
    assert report.net_worth == Decimal("1000.00")
    assert report.available == Decimal("600.00")
    assert report.assets == Decimal("1000.00")
    assert report.liabilities == Decimal("0.00")
    assert {entry.location.id for entry in report.liquid_balances()} == {"checking"}
    assert {entry.location.id for entry in report.illiquid_balances()} == {"locked"}


def test_networth_series_includes_illiquid_internal_accounts() -> None:
    locations = [
        Location("checking", "Checking", LocationType.INTERNAL),
        Location("locked", "Locked Savings", LocationType.INTERNAL, liquid=False),
        Location("salary", "Salary", LocationType.INCOME),
    ]
    transactions = [
        _dated("t1", "1000.00", "salary", "checking", datetime(2026, 1, 10, tzinfo=UTC)),
        _dated("t2", "400.00", "checking", "locked", datetime(2026, 1, 20, tzinfo=UTC)),
    ]
    report = _networth_series(transactions, locations)
    assert [point.net_worth for point in report.points] == [Decimal("1000.00")]
    point = report.points[0]
    assert point.assets == Decimal("1000.00")
    assert point.liabilities == Decimal("0.00")
    assert point.available == Decimal("600.00")
    assert point.illiquid == Decimal("400.00")


def test_networth_series_splits_assets_from_liabilities() -> None:
    locations = [
        Location("checking", "Checking", LocationType.INTERNAL),
        Location("card", "Credit Card", LocationType.INTERNAL, liquid=False),
        Location("salary", "Salary", LocationType.INCOME),
        Location("shops", "Shops", LocationType.EXPENSE),
    ]
    transactions = [
        _dated("t1", "1000.00", "salary", "checking", datetime(2026, 1, 10, tzinfo=UTC)),
        # A purchase on a credit card leaves the card with a negative balance.
        _dated("t2", "250.00", "card", "shops", datetime(2026, 1, 20, tzinfo=UTC)),
    ]
    report = _networth_series(transactions, locations)
    point = report.points[0]
    assert point.assets == Decimal("1000.00")
    assert point.liabilities == Decimal("250.00")
    assert point.net_worth == Decimal("750.00")
    assert point.available == Decimal("1000.00")  # card is illiquid
    assert point.illiquid == Decimal("-250.00")


# --------------------------------------------------------------------------- #
# Visible (Option-1) slot view
# --------------------------------------------------------------------------- #
def _tx(record_id: str, amount: str, source_location: str, destination_location: str,
        source_budget: str, destination_budget: str) -> LedgerTransaction:
    return make_transaction(record_id, amount, source_location, destination_location,
                            source_budget=source_budget, destination_budget=destination_budget)


def test_visible_ledger_tracks_internal_slots_and_mirrors_off_books() -> None:
    locations = [
        Location("checking", "Checking", LocationType.INTERNAL),
        Location("system-acct", "System", LocationType.SYSTEM),
        Location("salary", "Salary", LocationType.INCOME),
    ]
    budgets = [Budget("available", "Available")]
    transactions = [
        _tx("t1", "1000.00", "salary", "checking", "available", "available"),
        _tx("t2", "200.00", "checking", "system-acct", "available", "available"),
    ]

    report = compute_visible_ledger(transactions, locations, budgets)
    assert isinstance(report, VisibleLedgerReport)
    assert report.tracked_total == Decimal("800.00")
    assert report.hidden_total == Decimal("-800.00")
    assert report.books_balanced is True

    by_cell = {(c.location.id, c.budget.id, c.tracked): c.amount for c in report.cells}
    assert by_cell[("checking", "available", True)] == Decimal("800.00")
    assert by_cell[("salary", "available", False)] == Decimal("-1000.00")
    assert by_cell[("system-acct", "available", False)] == Decimal("200.00")

    # Row (location) tracked total == column (budget) tracked total.
    location_total = sum(c.amount for c in report.cells if c.tracked and c.location.id == "checking")
    budget_total = sum(c.amount for c in report.cells if c.tracked and c.budget.id == "available")
    assert location_total == budget_total == Decimal("800.00")


def test_budgets_are_always_included_and_roll_to_top_level_roots() -> None:
    locations = [Location("checking", "Checking", LocationType.INTERNAL)]
    budgets = [
        Budget("a", "General"),
        Budget("b", "Available", parent_id="a"),
        Budget("c", "Savings", parent_id="a"),
        Budget("d", "Retired"),
        Budget("e", "Old", parent_id="d"),
    ]
    transactions = [
        _tx("t1", "500.00", "income-src", "checking", "b", "b"),
        _tx("t2", "100.00", "income-src", "checking", "c", "c"),
        _tx("t3", "40.00", "income-src", "checking", "e", "e"),
    ]
    # The income source location isn't declared, so only the checking side is
    # attributed; add a real income location to keep money flowing in.
    locations.append(Location("income-src", "Income", LocationType.INCOME))

    report = compute_visible_ledger(transactions, locations, budgets)
    tracked = {(c.budget.id, c.tracked): c.amount for c in report.cells}
    # Money parked under any budget (leaf or subtree, active or not) is tracked
    # once its location is internal, and every slot rolls up to its root.
    assert tracked[("a", True)] == Decimal("600.00")  # leaf 'b' + leaf 'c'
    assert tracked[("d", True)] == Decimal("40.00")  # whole root 'd'
    assert report.tracked_total == Decimal("640.00")
    assert report.hidden_total == Decimal("-640.00")
    assert report.books_balanced is True


def test_cash_flow_ignores_budgets_and_excludes_system_nodes() -> None:
    locations = {
        "income": Location("income", "Salary", LocationType.INCOME),
        "system-in": Location("system-in", "System In", LocationType.SYSTEM),
        "expense": Location("expense", "Shops", LocationType.EXPENSE),
        "system-out": Location("system-out", "System Out", LocationType.SYSTEM),
        "checking": Location("checking", "Checking", LocationType.INTERNAL),
    }
    budgets = {
        "available": Budget("available", "Available"),
        "hidden-bud": Budget("hidden-bud", "Hidden"),
    }
    transactions = [
        _tx("t1", "1000.00", "income", "checking", "available", "available"),
        _tx("t2", "500.00", "system-in", "checking", "available", "available"),
        _tx("t3", "300.00", "checking", "expense", "available", "available"),
        _tx("t4", "200.00", "checking", "system-out", "available", "available"),
        _tx("t5", "50.00", "income", "checking", "hidden-bud", "hidden-bud"),
    ]
    report = compute_cash_flow(transactions, locations, budgets)
    # Every income/expense node counts (budgets are always included), while
    # flows to/from system nodes are neither income nor expense.
    assert report.total_income == Decimal("1050.00")  # t2/t4 are system flows
    assert report.total_expense == Decimal("300.00")
    by_budget = {entry.budget.id: entry.total for entry in report.income_by_budget}
    assert by_budget == {"available": Decimal("1000.00"), "hidden-bud": Decimal("50.00")}


# --------------------------------------------------------------------------- #
# Time series & derived ratios
# --------------------------------------------------------------------------- #
def _dated(
    record_id: str,
    amount: str,
    source_location: str,
    destination_location: str,
    when: datetime,
    source_budget: str = "available",
    destination_budget: str = "available",
) -> LedgerTransaction:
    return LedgerTransaction(
        id=record_id,
        amount=Decimal(amount),
        transaction_date=when,
        source_location_id=source_location,
        source_budget_id=source_budget,
        destination_location_id=destination_location,
        destination_budget_id=destination_budget,
        description=None,
    )


def test_cashflow_series_buckets_income_and_expense_by_month(world) -> None:
    transactions = [
        _dated("t1", "1000.00", "salary", "checking", datetime(2026, 1, 15, tzinfo=UTC)),
        _dated("t2", "200.00", "checking", "shops", datetime(2026, 1, 20, tzinfo=UTC)),
        _dated("t3", "500.00", "salary", "checking", datetime(2026, 3, 5, tzinfo=UTC)),
        _dated("t4", "100.00", "checking", "shops", datetime(2026, 3, 8, tzinfo=UTC)),
    ]
    report = compute_cashflow_series(transactions, world["locations"])
    # February has no activity but is still present so the axis is unbroken.
    assert [bucket.period for bucket in report.buckets] == ["2026-01", "2026-02", "2026-03"]
    jan, feb, mar = report.buckets
    assert (jan.income, jan.expense, jan.net) == (Decimal("1000.00"), Decimal("200.00"), Decimal("800.00"))
    assert (feb.income, feb.expense, feb.net) == (Decimal("0.00"), Decimal("0.00"), Decimal("0.00"))
    assert (mar.income, mar.expense) == (Decimal("500.00"), Decimal("100.00"))
    assert report.total_income == Decimal("1500.00")
    assert report.total_expense == Decimal("300.00")


def test_cashflow_series_excludes_system_and_internal_transfers() -> None:
    locations = [
        Location("checking", "Checking", LocationType.INTERNAL),
        Location("wallet", "Wallet", LocationType.INTERNAL),
        Location("salary", "Salary", LocationType.INCOME),
        Location("shops", "Shops", LocationType.EXPENSE),
        Location("ext", "System", LocationType.SYSTEM),
    ]
    transactions = [
        _dated("t1", "1000.00", "salary", "checking", datetime(2026, 2, 1, tzinfo=UTC)),
        _dated("t2", "400.00", "checking", "ext", datetime(2026, 2, 2, tzinfo=UTC)),  # system
        _dated("t3", "100.00", "checking", "shops", datetime(2026, 2, 3, tzinfo=UTC)),
        _dated("t4", "50.00", "checking", "wallet", datetime(2026, 2, 4, tzinfo=UTC)),  # transfer
    ]
    report = compute_cashflow_series(transactions, locations)
    bucket = report.buckets[0]
    assert bucket.income == Decimal("1000.00")
    assert bucket.expense == Decimal("100.00")  # system + internal transfer excluded
    assert report.total_income == Decimal("1000.00")
    assert report.total_expense == Decimal("100.00")


def test_networth_series_snapshots_running_internal_balance(world) -> None:
    transactions = [
        _dated("t1", "1000.00", "salary", "checking", datetime(2026, 1, 10, tzinfo=UTC)),
        _dated("t2", "300.00", "checking", "shops", datetime(2026, 1, 20, tzinfo=UTC)),
        _dated("t3", "500.00", "salary", "checking", datetime(2026, 3, 5, tzinfo=UTC)),
    ]
    report = _networth_series(transactions, world["locations"])
    assert [point.period for point in report.points] == ["2026-01", "2026-02", "2026-03"]
    by_period = {point.period: point.net_worth for point in report.points}
    assert by_period["2026-01"] == Decimal("700.00")
    assert by_period["2026-02"] == Decimal("700.00")  # carried forward
    assert by_period["2026-03"] == Decimal("1200.00")


def test_networth_series_ignores_internal_transfers(world) -> None:
    transactions = [_dated("t1", "100.00", "checking", "cash", datetime(2026, 1, 5, tzinfo=UTC))]
    report = _networth_series(transactions, world["locations"])
    assert report.points[0].net_worth == Decimal("0.00")


def test_series_are_empty_for_empty_ledger(world) -> None:
    assert compute_cashflow_series([], world["locations"]).buckets == []
    assert _networth_series([], world["locations"]).points == []


def test_savings_rate_is_net_over_income_percent() -> None:
    assert compute_savings_rate(Decimal("1000.00"), Decimal("400.00")) == Decimal("60.00")
    assert compute_savings_rate(Decimal("1000.00"), Decimal("1300.00")) == Decimal("-30.00")
    assert compute_savings_rate(Decimal("0.00"), Decimal("50.00")) == Decimal("0.00")
