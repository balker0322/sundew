"""CRUD endpoints for the ``locations`` ledger nodes."""
from __future__ import annotations

from fastapi import APIRouter, Depends, status

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import LocationCreate, LocationRead, LocationUpdate
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/locations", tags=["locations"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[LocationRead], summary="List locations owned by the current user")
def list_locations(service: LedgerService = Depends(_service)) -> list[LocationRead]:
    return service.list_locations()


@router.post("", response_model=LocationRead, status_code=status.HTTP_201_CREATED, summary="Create a location")
def create_location(
    payload: LocationCreate, service: LedgerService = Depends(_service)
) -> LocationRead:
    return service.create_location(payload)


@router.get("/{location_id}", response_model=LocationRead, summary="Fetch a single location")
def get_location(location_id: str, service: LedgerService = Depends(_service)) -> LocationRead:
    return service.get_location(location_id)


@router.patch("/{location_id}", response_model=LocationRead, summary="Update a location")
def update_location(
    location_id: str, payload: LocationUpdate, service: LedgerService = Depends(_service)
) -> LocationRead:
    return service.update_location(location_id, payload)


@router.delete("/{location_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a location")
def delete_location(location_id: str, service: LedgerService = Depends(_service)) -> None:
    service.delete_location(location_id)
