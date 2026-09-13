"""Tests for the pydantic schemas that form the API boundary."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.models.domain import LocationType
from app.models.schemas import (
    AnalyticsBalancesResponse,
    AnalyticsOverviewResponse,
    BudgetCreate,
    BudgetTotalRead,
    BudgetUpdate,
    CashFlowResponse,
    LedgerCellRead,
    LocationCreate,
    LocationRead,
    LocationUpdate,
    TransactionCreate,
    TransactionRead,
    TransactionUpdate,
    clean_name,
    format_money,
)


# --------------------------------------------------------------------------- #
# format_money
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("1234.5", "1234.50"),
        (1234.5, "1234.50"),
        (Decimal("12.345"), "12.35"),  # half-up rounding
        ("0", "0.00"),
        ("-42.009", "-42.01"),
    ],
)
def test_format_money_rounds_to_two_decimals(value, expected) -> None:
    assert format_money(value) == expected


# --------------------------------------------------------------------------- #
# Name cleaning (locations & budgets)
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("BPI Credit Card", "BPI Credit Card"),
        ("  Gcash  ", "Gcash"),
        ("Wigo   Recurring  Budget", "Wigo Recurring Budget"),
        ("Splitwise!!", "Splitwise"),
        ("BPI - Credit / Card", "BPI Credit Card"),
        ("\tPayroll\t\n", "Payroll"),
        ("café", "caf"),  # ASCII-only: non-ASCII letters are dropped
        ("Cash\tSplitwise", "Cash Splitwise"),
    ],
)
def test_clean_name_normalises(raw: str, expected: str) -> None:
    assert clean_name(raw) == expected


@pytest.mark.parametrize("raw", ["", "   ", "!!!", "---", "ééé"])
def test_clean_name_can_leave_value_empty(raw: str) -> None:
    assert clean_name(raw) == ""


def test_location_create_cleans_name() -> None:
    assert LocationCreate(name="  BPI   Credit Card  ", type="internal").name == "BPI Credit Card"


def test_location_update_cleans_name() -> None:
    assert LocationUpdate(name="  Checking  ").name == "Checking"
    assert LocationUpdate(name=None).name is None


def test_budget_create_cleans_name() -> None:
    assert BudgetCreate(name="  Weekly   Budget  ").name == "Weekly Budget"


def test_budget_update_cleans_name() -> None:
    assert BudgetUpdate(name="  Payroll ").name == "Payroll"
    assert BudgetUpdate(name=None).name is None


def test_name_that_cleans_to_empty_is_rejected() -> None:
    with pytest.raises(ValidationError, match="no valid characters"):
        LocationCreate(name="!!!", type="internal")
    with pytest.raises(ValidationError, match="no valid characters"):
        BudgetCreate(name="   ")
    with pytest.raises(ValidationError, match="no valid characters"):
        LocationUpdate(name="---")
    with pytest.raises(ValidationError, match="no valid characters"):
        BudgetUpdate(name="\t ")


# --------------------------------------------------------------------------- #
# Locations
# --------------------------------------------------------------------------- #
def test_location_create_accepts_valid_payload() -> None:
    payload = LocationCreate(name="Checking", type="internal")
    assert payload.type == LocationType.INTERNAL
    assert LocationCreate(name="Off-books vault", type="system").type == LocationType.SYSTEM


def test_location_liquid_defaults_true_and_accepts_override() -> None:
    # Default liquid so existing accounts keep counting toward available cash.
    assert LocationCreate(name="Savings", type="internal").liquid is True
    assert LocationCreate(name="Time deposit", type="internal", liquid=False).liquid is False
    # Read model tolerates records created before the field existed.
    legacy = LocationRead.model_validate(
        {
            "id": "loc-1",
            "user": "user-1",
            "name": "Savings",
            "type": "internal",
            "created": datetime(2026, 1, 1),
            "updated": datetime(2026, 1, 1),
        }
    )
    assert legacy.liquid is True


def test_location_create_rejects_unknown_type() -> None:
    with pytest.raises(ValidationError):
        LocationCreate(name="Broken", type="vault")  # type: ignore[arg-type]


def test_location_create_rejects_blank_name() -> None:
    with pytest.raises(ValidationError):
        LocationCreate(name="", type="internal")


def test_location_read_serialises_as_snake_case() -> None:
    location = LocationRead.model_validate(
        {
            "id": "loc-1",
            "user": "user-1",
            "name": "Checking",
            "type": "internal",
            "created": datetime(2026, 1, 1),
            "updated": datetime(2026, 1, 1),
        }
    )
    dumped = location.model_dump(mode="json")
    assert dumped["type"] == "internal"
    assert dumped["name"] == "Checking"


# --------------------------------------------------------------------------- #
# Budgets
# --------------------------------------------------------------------------- #
def test_budget_create_optional_parent() -> None:
    assert BudgetCreate(name="Food").parent is None
    assert BudgetCreate(name="Food", parent="bud-1").parent == "bud-1"


# --------------------------------------------------------------------------- #
# Transactions
# --------------------------------------------------------------------------- #
def test_transaction_create_allows_positive_and_negative_amounts() -> None:
    base = {
        "transaction_date": datetime(2026, 1, 1),
        "source_location": "loc-a",
        "source_budget": "bud-a",
        "destination_location": "loc-b",
        "destination_budget": "bud-b",
    }
    TransactionCreate(amount="12.34", **base)
    refund = TransactionCreate(amount="-5.00", **base)
    assert refund.amount == Decimal("-5.00")
    with pytest.raises(ValidationError):
        TransactionCreate(amount="0.00", **base)


def test_transaction_update_rejects_zero_amount() -> None:
    assert TransactionUpdate(amount="-3.00").amount == Decimal("-3.00")
    with pytest.raises(ValidationError):
        TransactionUpdate(amount="0")


def test_transaction_create_requires_all_four_nodes() -> None:
    with pytest.raises(ValidationError):
        TransactionCreate(
            transaction_date=datetime(2026, 1, 1),
            amount="1.00",
            source_location="loc-a",
            source_budget="bud-a",
            destination_location="loc-b",
        )  # missing destination_budget


def test_transaction_read_carries_money_as_string() -> None:
    transaction = TransactionRead.model_validate(
        {
            "id": "tx-1",
            "transaction_date": datetime(2026, 1, 1),
            "amount": "100.00",
            "source_location": "loc-a",
            "source_budget": "bud-a",
            "source_amount": "100",
            "destination_location": "loc-b",
            "destination_budget": "bud-b",
            "destination_amount": "100",
            "description": None,
            "created": datetime(2026, 1, 1),
            "updated": datetime(2026, 1, 1),
        }
    )
    assert isinstance(transaction.amount, str)
    assert transaction.amount == "100.00"


# --------------------------------------------------------------------------- #
# Analytics responses
# --------------------------------------------------------------------------- #
def test_analytics_response_models_serialise() -> None:
    cell = LedgerCellRead(
        location_id="loc-1",
        location_name="Checking",
        location_type="internal",
        budget_id="bud-1",
        budget_name="Available",
        amount="650.00",
        tracked=True,
    )
    balances = AnalyticsBalancesResponse(
        tracked_total="650.00",
        hidden_total="-650.00",
        books_balanced=True,
        cells=[cell],
        budgets=[BudgetTotalRead(id="bud-1", name="Available", total="650.00")],
    )
    assert balances.model_dump(mode="json")["tracked_total"] == "650.00"
    assert balances.cells[0].amount == "650.00"

    cash_flow = CashFlowResponse(
        total_income="1000.00",
        total_expense="300.00",
        income_by_budget=[BudgetTotalRead(id="b", name="Available", total="1000.00")],
        expense_by_budget=[],
    )
    assert cash_flow.model_dump(mode="json")["income_by_budget"][0]["total"] == "1000.00"

    overview = AnalyticsOverviewResponse(
        transaction_count=2,
        tracked_total="700.00",
        hidden_total="-700.00",
        books_balanced=True,
        total_income="1000.00",
        total_expense="300.00",
        net_worth="700.00",
        available="700.00",
        illiquid="0.00",
        assets="700.00",
        liabilities="0.00",
        net="700.00",
        savings_rate="70.00",
        cells=[cell],
        budgets=[],
        income_by_budget=cash_flow.income_by_budget,
        expense_by_budget=cash_flow.expense_by_budget,
    )
    assert overview.transaction_count == 2
    assert overview.hidden_total == "-700.00"
    assert overview.net_worth == "700.00"
    assert overview.available == "700.00"
    assert overview.savings_rate == "70.00"
