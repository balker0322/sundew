"""Endpoints for stored prices and manual overrides.

Feed refresh is per-commodity and lives on ``/commodities/{id}/refresh``; this
router only reads and writes what has already been stored.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import LatestPriceRead, ManualPriceSet, PriceRead
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/prices", tags=["prices"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[PriceRead], summary="List stored prices")
def list_prices(
    commodity: str | None = Query(default=None),
    service: LedgerService = Depends(_service),
) -> list[PriceRead]:
    return service.list_prices(commodity)


@router.get("/latest", response_model=list[LatestPriceRead], summary="Latest price per commodity")
def latest_prices(service: LedgerService = Depends(_service)) -> list[LatestPriceRead]:
    return service.latest_prices()


@router.put("/manual", response_model=PriceRead, summary="Set a manual price override")
def set_manual_price(
    payload: ManualPriceSet, service: LedgerService = Depends(_service)
) -> PriceRead:
    return service.set_manual_price(payload.commodity, payload.date, payload.price)
