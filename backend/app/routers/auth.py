"""
Authentication proxy endpoints.

These routes forward registration / login / session-refresh to PocketBase and
hand the resulting JWT straight back to the client. PocketBase remains the only
component that stores credentials or issues tokens.
"""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pocketbase.errors import ClientResponseError

from app.core.pb_client import (
    AuthenticatedUser,
    build_anonymous_client,
    build_user_client,
    resolve_current_user,
)
from app.models.schemas import (
    AuthTokensResponse,
    AuthUserRead,
    LoginRequest,
    RegistrationRequest,
)

router = APIRouter(prefix="/auth", tags=["auth"])


def _value(record: Any, name: str, default: Any = None) -> Any:
    """Read ``name`` from either a plain mapping or a PocketBase ``Record``."""
    if isinstance(record, dict):
        return record.get(name, default)
    return getattr(record, name, default)


def _as_datetime(value: Any) -> datetime:
    """Coerce a PocketBase timestamp into an aware datetime."""
    if isinstance(value, datetime):
        parsed = value
    elif not value:
        return datetime.now(UTC)
    else:
        parsed = datetime.fromisoformat(str(value).strip().replace(" ", "T", 1))
    if parsed.tzinfo is None:

        parsed = parsed.replace(tzinfo=UTC)
    return parsed


def _to_auth_user(record: Any) -> AuthUserRead:
    """Map a PocketBase users record onto the public auth schema."""
    return AuthUserRead(
        id=_value(record, "id"),
        email=_value(record, "email"),
        username=_value(record, "username"),
        verified=bool(_value(record, "verified", False)),
        created=_as_datetime(_value(record, "created")),
        updated=_as_datetime(_value(record, "updated")),
    )


def _raise_registration_error(exc: ClientResponseError) -> None:
    detail = str(_value(exc, "data", exc))
    if "duplicate" in detail.lower() or exc.status == 409:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered") from exc
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail) from exc


@router.post(
    "/register",
    response_model=AuthTokensResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register a new user and return a session token",
)
def register(payload: RegistrationRequest) -> AuthTokensResponse:
    if payload.password != payload.password_confirm:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")

    client = build_anonymous_client()
    try:
        client.collection("users").create(
            {
                "email": str(payload.email),
                "password": payload.password,
                "passwordConfirm": payload.password_confirm,
            }
        )
        auth = client.collection("users").auth_with_password(str(payload.email), payload.password)
    except ClientResponseError as exc:
        _raise_registration_error(exc)

    return AuthTokensResponse(token=auth.token, user=_to_auth_user(auth.record))


@router.post("/login", response_model=AuthTokensResponse, summary="Authenticate and obtain a session token")
def login(payload: LoginRequest) -> AuthTokensResponse:
    client = build_anonymous_client()
    try:
        auth = client.collection("users").auth_with_password(str(payload.email), payload.password)
    except ClientResponseError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password"
        ) from exc

    return AuthTokensResponse(token=auth.token, user=_to_auth_user(auth.record))


@router.get("/me", response_model=AuthTokensResponse, summary="Refresh and return the current session")
def me(user: AuthenticatedUser = Depends(resolve_current_user)) -> AuthTokensResponse:
    client = build_user_client(user.token)
    try:
        auth = client.collection("users").auth_refresh()
    except ClientResponseError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session"
        ) from exc

    return AuthTokensResponse(token=auth.token, user=_to_auth_user(auth.record))
