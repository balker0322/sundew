"""
Personal access token endpoints.

Tokens are managed while the caller holds a real PocketBase JWT and can be used
against the data endpoints with ``X-API-Key`` for scripted access.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, Response, status

from app.core.pb_client import AuthenticatedUser, resolve_jwt_user
from app.models.schemas import ApiTokenCreate, ApiTokenIssued, ApiTokenRead
from app.services.token_service import TokenService

router = APIRouter(prefix="/tokens", tags=["tokens"])


def _service(user: AuthenticatedUser = Depends(resolve_jwt_user)) -> TokenService:
    return TokenService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[ApiTokenRead], summary="List personal access tokens")
def list_tokens(service: TokenService = Depends(_service)) -> list[ApiTokenRead]:
    return service.list_tokens()


@router.post(
    "",
    response_model=ApiTokenIssued,
    status_code=status.HTTP_201_CREATED,
    summary="Create a personal access token (shown once)",
)
def create_token(payload: ApiTokenCreate, service: TokenService = Depends(_service)) -> ApiTokenIssued:
    return service.create_token(payload.label)


@router.delete("/{token_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Revoke a personal access token")
def revoke_token(token_id: str, service: TokenService = Depends(_service)) -> Response:
    service.revoke_token(token_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
