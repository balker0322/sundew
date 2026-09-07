"""CRUD endpoints for ``transactions`` (atomic double-entry ledger entries)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, status

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import TransactionCreate, TransactionRead, TransactionUpdate
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/transactions", tags=["transactions"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[TransactionRead], summary="List transactions owned by the current user")
def list_transactions(service: LedgerService = Depends(_service)) -> list[TransactionRead]:
    return service.list_transactions()


@router.post(
    "",
    response_model=TransactionRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a double-entry transaction",
)
def create_transaction(
    payload: TransactionCreate, service: LedgerService = Depends(_service)
) -> TransactionRead:
    return service.create_transaction(payload)


@router.get("/{transaction_id}", response_model=TransactionRead, summary="Fetch a single transaction")
def get_transaction(transaction_id: str, service: LedgerService = Depends(_service)) -> TransactionRead:
    return service.get_transaction(transaction_id)


@router.patch("/{transaction_id}", response_model=TransactionRead, summary="Update a transaction")
def update_transaction(
    transaction_id: str, payload: TransactionUpdate, service: LedgerService = Depends(_service)
) -> TransactionRead:
    return service.update_transaction(transaction_id, payload)


@router.delete("/{transaction_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a transaction")
def delete_transaction(transaction_id: str, service: LedgerService = Depends(_service)) -> None:
    service.delete_transaction(transaction_id)
