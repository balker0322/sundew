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
)
from app.services.calculation import compute_cash_flow, compute_location_balances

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
