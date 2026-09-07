"""Tests for LedgerService against the in-memory PocketBase double."""
from __future__ import annotations

from datetime import UTC, datetime

import pytest
from fastapi import HTTPException

from app.core.pb_client import AuthenticatedUser
from app.models.schemas import (
    BudgetCreate,
    LocationCreate,
    LocationUpdate,
    TransactionCreate,
    TransactionUpdate,
)
from app.services.pb_service import LedgerService
from tests.fakes import OTHER_USER_ID, USER_ID, FakePBClient, pb_error


@pytest.fixture
def service(pb: FakePBClient, current_user: AuthenticatedUser) -> LedgerService:
    return LedgerService(client=current_user.client, user_id=current_user.user_id)


# --------------------------------------------------------------------------- #
# Locations
# --------------------------------------------------------------------------- #
def test_create_location_scopes_to_current_user(service: LedgerService, pb: FakePBClient) -> None:
    created = service.create_location(LocationCreate(name="Savings", type="internal"))
    assert created.user == USER_ID
    assert created.type.value == "internal"
    assert created.is_active is True
    stored = pb.collection("locations").store[0]
    assert stored["user"] == USER_ID


def test_list_locations_only_returns_own_records(service: LedgerService, pb: FakePBClient) -> None:
    service.create_location(LocationCreate(name="Mine", type="internal"))
    pb.seed("locations", id="foreign", user=OTHER_USER_ID, name="Theirs", type="internal", is_active=True)

    names = [location.name for location in service.list_locations()]
    assert names == ["Mine"]


def test_get_location_of_other_user_returns_404(service: LedgerService, pb: FakePBClient) -> None:
    pb.seed("locations", id="foreign", user=OTHER_USER_ID, name="Theirs", type="internal", is_active=True)
    with pytest.raises(HTTPException) as exc:
        service.get_location("foreign")
    assert exc.value.status_code == 404


def test_update_location_patches_only_provided_fields(service: LedgerService) -> None:
    created = service.create_location(LocationCreate(name="Wallet", type="internal", is_active=True))
    updated = service.update_location(created.id, LocationUpdate(is_active=False))
    assert updated.name == "Wallet"
    assert updated.is_active is False


def test_delete_location_removes_record(service: LedgerService) -> None:
    created = service.create_location(LocationCreate(name="Temp", type="internal"))
    service.delete_location(created.id)
    with pytest.raises(HTTPException) as exc:
        service.get_location(created.id)
    assert exc.value.status_code == 404


def test_delete_missing_location_returns_404(service: LedgerService) -> None:
    with pytest.raises(HTTPException) as exc:
        service.delete_location("does-not-exist")
    assert exc.value.status_code == 404


def test_pocketbase_create_failure_is_translated(service: LedgerService, pb: FakePBClient) -> None:
    pb.collection("locations").fail_next_create = pb_error(400, "invalid data")
    with pytest.raises(HTTPException) as exc:
        service.create_location(LocationCreate(name="Boom", type="internal"))
    assert exc.value.status_code == 400


# --------------------------------------------------------------------------- #
# Budgets
# --------------------------------------------------------------------------- #
def test_budget_parent_must_belong_to_user(service: LedgerService, pb: FakePBClient) -> None:
    pb.seed("budgets", id="foreign-parent", user=OTHER_USER_ID, name="Theirs")
    with pytest.raises(HTTPException) as exc:
        service.create_budget(BudgetCreate(name="Mine", parent="foreign-parent"))
    assert exc.value.status_code == 404


# --------------------------------------------------------------------------- #
# Transactions: ledger validation
# --------------------------------------------------------------------------- #
@pytest.fixture
def ledger(service: LedgerService, pb: FakePBClient) -> dict:
    """Create a minimal valid ledger and return node ids."""
    checking = service.create_location(LocationCreate(name="Checking", type="internal"))
    income = service.create_location(LocationCreate(name="Salary", type="income"))
    expense = service.create_location(LocationCreate(name="Shops", type="expense"))
    available = service.create_budget(BudgetCreate(name="Available"))
    food = service.create_budget(BudgetCreate(name="Food"))
    return {
        "checking": checking.id,
        "income": income.id,
        "expense": expense.id,
        "available": available.id,
        "food": food.id,
    }


def transaction_payload(ledger: dict, **overrides) -> TransactionCreate:
    defaults = {
        "transaction_date": datetime(2026, 1, 15, tzinfo=UTC),
        "amount": "100.00",
        "source_location": ledger["income"],
        "source_budget": ledger["available"],
        "destination_location": ledger["checking"],
        "destination_budget": ledger["available"],
    }
    defaults.update(overrides)
    return TransactionCreate(**defaults)


def test_create_transaction_maps_money_and_dates(service: LedgerService, ledger: dict) -> None:
    created = service.create_transaction(transaction_payload(ledger))
    assert created.amount == "100.00"
    assert created.source_location == ledger["income"]
    assert created.transaction_date.tzinfo is not None


def test_create_negative_amount_refund_is_allowed(service: LedgerService, ledger: dict) -> None:
    refund = service.create_transaction(transaction_payload(ledger, amount="-50.00"))
    assert refund.amount == "-50.00"


def test_create_transaction_requires_known_nodes(service: LedgerService, ledger: dict) -> None:
    with pytest.raises(HTTPException) as exc:
        service.create_transaction(transaction_payload(ledger, destination_budget="missing-budget"))
    assert exc.value.status_code == 400
    assert "Unknown ledger node" in exc.value.detail


def test_create_transaction_rejects_external_to_external(service: LedgerService, ledger: dict) -> None:
    with pytest.raises(HTTPException) as exc:
        service.create_transaction(
            transaction_payload(
                ledger,
                source_location=ledger["income"],
                destination_location=ledger["expense"],
            )
        )
    assert exc.value.status_code == 400
    assert "at least one internal location" in exc.value.detail


def test_create_transaction_rejects_no_op(service: LedgerService, ledger: dict) -> None:
    with pytest.raises(HTTPException) as exc:
        service.create_transaction(
            transaction_payload(
                ledger,
                source_location=ledger["checking"],
                destination_location=ledger["checking"],
            )
        )
    assert exc.value.status_code == 400
    assert "differ in at least one dimension" in exc.value.detail


def test_create_transaction_allows_internal_transfer_with_different_budget(service: LedgerService, ledger: dict) -> None:
    created = service.create_transaction(
        transaction_payload(
            ledger,
            source_location=ledger["checking"],
            destination_location=ledger["checking"],
            destination_budget=ledger["food"],
        )
    )
    assert created.id


def test_update_transaction_revalidates_full_node_set(service: LedgerService, ledger: dict) -> None:
    created = service.create_transaction(transaction_payload(ledger))
    # Changing the destination location to another external node is invalid.
    with pytest.raises(HTTPException) as exc:
        service.update_transaction(
            created.id,
            TransactionUpdate(destination_location=ledger["expense"]),
        )
    assert exc.value.status_code == 400


def test_update_transaction_partial_amount_keeps_other_nodes(service: LedgerService, ledger: dict) -> None:
    created = service.create_transaction(transaction_payload(ledger, amount="50.00"))
    updated = service.update_transaction(created.id, TransactionUpdate(amount="75.50"))
    assert updated.amount == "75.50"
    assert updated.source_location == ledger["income"]


def test_delete_transaction(service: LedgerService, ledger: dict) -> None:
    created = service.create_transaction(transaction_payload(ledger))
    service.delete_transaction(created.id)
    with pytest.raises(HTTPException) as exc:
        service.get_transaction(created.id)
    assert exc.value.status_code == 404


def test_transaction_list_is_tenant_scoped(service: LedgerService, pb: FakePBClient, ledger: dict) -> None:
    service.create_transaction(transaction_payload(ledger))
    pb.seed(
        "transactions",
        id="foreign-tx",
        user=OTHER_USER_ID,
        amount=1.0,
        transaction_date="2026-01-15 00:00:00.000Z",
        source_location=ledger["income"],
        source_budget=ledger["available"],
        destination_location=ledger["checking"],
        destination_budget=ledger["available"],
        description=None,
    )
    transactions = service.list_transactions()
    assert len(transactions) == 1
    assert transactions[0].amount == "100.00"
