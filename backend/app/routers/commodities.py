"""Endpoints for a user's commodities: discovery, listing, prices."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query, status

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.domain import PriceSource
from app.models.schemas import (
    CommodityCandidateRead,
    CommodityCreate,
    CommodityOverviewRead,
    CommodityPriceRefreshRead,
    CommodityRead,
    CommodityRefreshAllRead,
)
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/commodities", tags=["commodities"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[CommodityRead], summary="List the account's commodities")
def list_commodities(service: LedgerService = Depends(_service)) -> list[CommodityRead]:
    return service.list_commodities()


@router.get(
    "/overview",
    response_model=list[CommodityOverviewRead],
    summary="The account's commodities with each one's last-known price",
)
def commodities_overview(
    service: LedgerService = Depends(_service),
) -> list[CommodityOverviewRead]:
    return service.commodities_overview()


@router.get(
    "/search",
    response_model=list[CommodityCandidateRead],
    summary="Search commodities to add (all sources unless one is given)",
)
def search_commodities(
    q: str = Query(default="", max_length=64),
    source: PriceSource | None = Query(default=None),
    service: LedgerService = Depends(_service),
) -> list[CommodityCandidateRead]:
    return service.discover_commodities(source, q)


@router.post(
    "",
    response_model=CommodityRead,
    status_code=status.HTTP_201_CREATED,
    summary="Add a commodity (discovered from a source) to the account",
)
def add_commodity(
    payload: CommodityCreate, service: LedgerService = Depends(_service)
) -> CommodityRead:
    return service.add_commodity(payload)


@router.delete(
    "/{commodity_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a commodity from the account",
)
def remove_commodity(commodity_id: str, service: LedgerService = Depends(_service)) -> None:
    service.remove_commodity(commodity_id)


@router.post(
    "/refresh",
    response_model=CommodityRefreshAllRead,
    summary="Fetch current prices for every commodity in the account",
)
def refresh_all_commodity_prices(
    service: LedgerService = Depends(_service),
) -> CommodityRefreshAllRead:
    return service.refresh_all_commodity_prices()


@router.post(
    "/{commodity_id}/refresh",
    response_model=CommodityPriceRefreshRead,
    summary="Fetch one commodity's current price from its source",
)
def refresh_commodity_price(
    commodity_id: str, service: LedgerService = Depends(_service)
) -> CommodityPriceRefreshRead:
    return service.refresh_commodity_price(commodity_id)
