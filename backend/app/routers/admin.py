"""Admin-only application configuration endpoints.

Access is enforced server-side from the ownership of the singleton
``app_config`` record. Non-admin accounts receive 403 and the frontend never
fetches configuration data for them.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from pocketbase.errors import ClientResponseError

from app.core.pb_client import AuthenticatedUser, resolve_jwt_user
from app.models.schemas import AdminConfigRead, AdminConfigUpdateRequest
from app.services.app_config import get_config, is_admin, update_config

router = APIRouter(prefix="/admin", tags=["admin"])


def resolve_admin_user(user: AuthenticatedUser = Depends(resolve_jwt_user)) -> AuthenticatedUser:
    """Require a real signed-in account that owns the app configuration."""
    if not is_admin(user.client, user.user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin access required",
        )
    return user


@router.get(
    "/config",
    response_model=AdminConfigRead,
    summary="Read the global configuration variables (admin only)",
)
def read_admin_config(user: AuthenticatedUser = Depends(resolve_admin_user)) -> AdminConfigRead:
    config = get_config(user.client, user.user_id)
    if config is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Configuration not found")
    return AdminConfigRead(**config)


@router.put(
    "/config",
    response_model=AdminConfigRead,
    summary="Update the global configuration variables (admin only)",
)
def write_admin_config(
    payload: AdminConfigUpdateRequest,
    user: AuthenticatedUser = Depends(resolve_admin_user),
) -> AdminConfigRead:
    try:
        config = update_config(user.client, user.user_id, payload.model_dump(exclude_unset=True))
    except ClientResponseError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(getattr(exc, "data", None) or "Could not save configuration"),
        ) from exc
    if config is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Configuration not found")
    return AdminConfigRead(**config)
