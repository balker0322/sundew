"""Unit tests for the pure ledger aggregation service."""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

import pytest

from app.models.domain import (
    Budget,
    LedgerTransaction,
    Location,
    LocationBalancesReport,
    LocationType,
    VisibleLedgerReport,
)
from app.services.calculation import (
    compute_cash_flow,
    compute_location_balances,
    compute_visible_ledger,
)

DAY = datetime(2026, 1, 15, tzinfo=UTC)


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


# --------------------------------------------------------------------------- #
# Visible (Option-1) slot view
# --------------------------------------------------------------------------- #
def _tx(record_id: str, amount: str, source_location: str, destination_location: str,
        source_budget: str, destination_budget: str) -> LedgerTransaction:
    return make_transaction(record_id, amount, source_location, destination_location,
                            source_budget=source_budget, destination_budget=destination_budget)


def test_visible_ledger_tracks_only_active_internal_slots_and_mirrors_off_books() -> None:
    locations = [
        Location("checking", "Checking", LocationType.INTERNAL, is_active=True),
        Location("hidden-acct", "Hidden", LocationType.INTERNAL, is_active=False),
        Location("salary", "Salary", LocationType.INCOME, is_active=True),
    ]
    budgets = [Budget("available", "Available")]
    transactions = [
        _tx("t1", "1000.00", "salary", "checking", "available", "available"),
        _tx("t2", "200.00", "checking", "hidden-acct", "available", "available"),
    ]

    report = compute_visible_ledger(transactions, locations, budgets)
    assert isinstance(report, VisibleLedgerReport)
    assert report.tracked_total == Decimal("800.00")
    assert report.hidden_total == Decimal("-800.00")
    assert report.books_balanced is True

    by_cell = {(c.location.id, c.budget.id, c.tracked): c.amount for c in report.cells}
    assert by_cell[("checking", "available", True)] == Decimal("800.00")
    assert by_cell[("salary", "available", False)] == Decimal("-1000.00")
    assert by_cell[("hidden-acct", "available", False)] == Decimal("200.00")

    # Row (location) tracked total == column (budget) tracked total.
    location_total = sum(c.amount for c in report.cells if c.tracked and c.location.id == "checking")
    budget_total = sum(c.amount for c in report.cells if c.tracked and c.budget.id == "available")
    assert location_total == budget_total == Decimal("800.00")


def test_budget_subtree_rolls_to_top_and_inactive_roots_are_off_books() -> None:
    locations = [Location("checking", "Checking", LocationType.INTERNAL)]
    budgets = [
        Budget("a", "General", is_active=True),
        Budget("b", "Available", parent_id="a", is_active=True),
        Budget("c", "Savings", parent_id="a", is_active=False),
        Budget("d", "Retired", is_active=False),
        Budget("e", "Old", parent_id="d", is_active=True),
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
    assert tracked[("a", True)] == Decimal("500.00")  # active leaf 'b' under active root 'a'
    assert tracked[("a", False)] == Decimal("100.00")  # inactive leaf 'c' -> off-books under same root
    assert tracked[("d", False)] == Decimal("40.00")  # whole inactive root 'd' -> off-books
    assert report.tracked_total == Decimal("500.00")
    assert report.hidden_total == Decimal("-500.00")


def test_cash_flow_excludes_inactive_income_expense_nodes_and_inactive_budgets() -> None:
    locations = {
        "active-income": Location("active-income", "Salary", LocationType.INCOME),
        "hidden-income": Location("hidden-income", "Hidden", LocationType.INCOME, is_active=False),
        "active-expense": Location("active-expense", "Shops", LocationType.EXPENSE),
        "hidden-expense": Location("hidden-expense", "Hidden", LocationType.EXPENSE, is_active=False),
        "checking": Location("checking", "Checking", LocationType.INTERNAL),
    }
    budgets = {
        "available": Budget("available", "Available"),
        "hidden-bud": Budget("hidden-bud", "Hidden", is_active=False),
    }
    transactions = [
        _tx("t1", "1000.00", "active-income", "checking", "available", "available"),
        _tx("t2", "500.00", "hidden-income", "checking", "available", "available"),
        _tx("t3", "300.00", "checking", "active-expense", "available", "available"),
        _tx("t4", "200.00", "checking", "hidden-expense", "available", "available"),
        _tx("t5", "50.00", "active-income", "checking", "hidden-bud", "hidden-bud"),
    ]
    report = compute_cash_flow(transactions, locations, budgets)
    assert report.total_income == Decimal("1000.00")  # t5 hits an inactive budget
    assert report.total_expense == Decimal("300.00")  # t4 hits an inactive expense node
