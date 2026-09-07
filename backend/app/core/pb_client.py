"""
PocketBase client wrapper and FastAPI authentication dependencies.

All data-access code must go through these helpers so that:

  * Every request-scoped client carries the caller's JWT, letting PocketBase's
    API rules enforce multi-tenant row-level security (`@request.auth.id`).
  * FastAPI itself never touches the PocketBase master secret and never
    performs privileged queries on behalf of end users.
"""
from __future__ import annotations

import base64
import json
from dataclasses import dataclass

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pocketbase import PocketBase

from app.core.config import settings

bearer_scheme = HTTPBearer(auto_error=False)


class InvalidAuthTokenError(Exception):
    """Raised when the presented bearer token cannot be parsed."""


@dataclass(frozen=True)
class AuthenticatedUser:
    """Identity context resolved from the caller's JWT."""

    token: str
    user_id: str
    client: PocketBase


def build_anonymous_client() -> PocketBase:
    """Return a PocketBase client with no auth store (used by auth router)."""
    return PocketBase(settings.pocketbase_url)


def build_user_client(token: str) -> PocketBase:
    """Return a PocketBase client authenticated as the bearer-token owner."""
    client = PocketBase(settings.pocketbase_url)
    client.auth_store.save(token, None)
    return client


def decode_jwt_payload(token: str) -> dict:
    """
    Decode the (unverified) claims of a PocketBase auth JWT.

    PocketBase signs tokens with its own secret, which we deliberately never
    hold. Trusting the decoded `user_id` is safe because every subsequent
    PocketBase call is validated by server-side API rules that compare the
    signed identity with the record's `user` relation.
    """
    try:
        encoded_payload = token.split(".")[1]
        padding = "=" * (-len(encoded_payload) % 4)
        payload = json.loads(base64.urlsafe_b64decode(encoded_payload + padding))
        if not isinstance(payload, dict):
            raise TypeError("payload is not an object")
        return payload
    except (IndexError, ValueError, json.JSONDecodeError, TypeError) as exc:
        raise InvalidAuthTokenError("Malformed authentication token") from exc


def resolve_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> AuthenticatedUser:
    """FastAPI dependency resolving the request-scoped PocketBase user context."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token",
        )

    token = credentials.credentials
    try:
        claims = decode_jwt_payload(token)
        user_id = claims.get("id")
        if not user_id:
            raise InvalidAuthTokenError("token carries no user id")
    except InvalidAuthTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc

    return AuthenticatedUser(token=token, user_id=user_id, client=build_user_client(token))
