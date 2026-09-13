"""Endpoints for price ingestion, manual overrides and latest-price lookup."""
from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Query

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import (
    LatestPriceRead,
    ManualPriceSet,
    PriceRead,
    PriceRefreshRequest,
    PriceRefreshResult,
)
from app.services import prices as price_feeds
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


@router.post("/refresh", response_model=PriceRefreshResult, summary="Refresh prices from feeds")
def refresh_prices(
    payload: PriceRefreshRequest | None = None,
    service: LedgerService = Depends(_service),
) -> PriceRefreshResult:
    commodities = service.load_commodities()
    base_currency = service.get_base_currency()
    symbols = set(payload.symbols) if payload and payload.symbols else None
    as_of = datetime.now(UTC)
    with price_feeds.default_client() as client:
        batch = price_feeds.build_quotes(commodities, base_currency, symbols, client, as_of)
    updated = 0
    for quote in batch.quotes:
        if service.upsert_price(quote.commodity_id, quote.date, quote.price, quote.source, quote.as_of):
            updated += 1
    skipped = batch.skipped + (len(batch.quotes) - updated)
    return PriceRefreshResult(
        base_currency=base_currency,
        as_of=as_of,
        updated=updated,
        skipped=skipped,
        errors=batch.errors,
    )
