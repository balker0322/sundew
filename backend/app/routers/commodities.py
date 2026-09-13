"""Read-only endpoints for the global commodity catalogue."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import CommodityRead
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/commodities", tags=["commodities"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[CommodityRead], summary="List the available commodities")
def list_commodities(service: LedgerService = Depends(_service)) -> list[CommodityRead]:
    return service.list_commodities()
