"""Tests for the pydantic schemas that form the API boundary."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.models.domain import LocationType
from app.models.schemas import (
    AnalyticsOverviewResponse,
    BudgetCreate,
    BudgetTotalRead,
    CashFlowResponse,
    LocationBalanceRead,
    LocationBalancesResponse,
    LocationCreate,
    LocationRead,
    TransactionCreate,
    TransactionRead,
    TransactionUpdate,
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
# Locations
# --------------------------------------------------------------------------- #
def test_location_create_accepts_valid_payload() -> None:
    payload = LocationCreate(name="Checking", type="internal")
    assert payload.type == LocationType.INTERNAL
    assert payload.is_active is True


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
            "is_active": True,
            "created": datetime(2026, 1, 1),
            "updated": datetime(2026, 1, 1),
        }
    )
    dumped = location.model_dump(mode="json")
    assert dumped["type"] == "internal"
    assert dumped["is_active"] is True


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
            "destination_location": "loc-b",
            "destination_budget": "bud-b",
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
    balances = LocationBalancesResponse(
        net_worth="650.00",
        location_balances=[LocationBalanceRead(id="l", name="Cash", type="internal", is_active=True, balance="650.00")],
    )
    assert balances.model_dump(mode="json")["net_worth"] == "650.00"

    cash_flow = CashFlowResponse(
        total_income="1000.00",
        total_expense="300.00",
        income_by_budget=[BudgetTotalRead(id="b", name="Available", total="1000.00")],
        expense_by_budget=[],
    )
    assert cash_flow.model_dump(mode="json")["income_by_budget"][0]["total"] == "1000.00"

    overview = AnalyticsOverviewResponse(
        transaction_count=2,
        net_worth="700.00",
        total_income="1000.00",
        total_expense="300.00",
        location_balances=balances.location_balances,
        income_by_budget=cash_flow.income_by_budget,
        expense_by_budget=cash_flow.expense_by_budget,
    )
    assert overview.transaction_count == 2
