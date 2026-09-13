"""Endpoints for commodity trades (buy/sell) recorded as journal entries."""
from __future__ import annotations

from fastapi import APIRouter, Depends, status

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import TradeCreate, TradeRead
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/trades", tags=["trades"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[TradeRead], summary="List recorded trades")
def list_trades(service: LedgerService = Depends(_service)) -> list[TradeRead]:
    return service.list_trades()


@router.post(
    "",
    response_model=TradeRead,
    status_code=status.HTTP_201_CREATED,
    summary="Record a buy or sell",
)
def create_trade(payload: TradeCreate, service: LedgerService = Depends(_service)) -> TradeRead:
    return service.create_trade(payload)


@router.delete("/{trade_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a trade")
def delete_trade(trade_id: str, service: LedgerService = Depends(_service)) -> None:
    service.delete_transaction(trade_id)
