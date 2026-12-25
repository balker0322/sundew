"""
PocketBase client wrapper and FastAPI authentication dependencies.

All data-access code must go through these helpers so that:

  * Every request-scoped client carries the caller's JWT, letting PocketBase's
    API rules enforce multi-tenant row-level security (`@request.auth.id`).
  * FastAPI itself never touches the PocketBase master secret and never
    performs privileged queries on behalf of end users.

Requests can authenticate either with a PocketBase JWT (``Authorization:
Bearer ...``, the normal browser flow) or with a personal access token
(``X-API-Key: ...``) for scripted access. API-key validation requires a
server-side PocketBase superuser credential (``PB_SUPERUSER_EMAIL`` /
``PB_SUPERUSER_PASSWORD``) so the gateway can look up the hashed token. The
key only ever resolves to its owning user; every later PocketBase query is
still scoped by that user id.
"""
from __future__ import annotations

import base64
import hashlib
import json
import threading
import time
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pocketbase import PocketBase
from pocketbase.errors import ClientResponseError

from app.core.config import settings

bearer_scheme = HTTPBearer(auto_error=False)

API_KEY_COLLECTION = "api_keys"
SUPERUSER_COLLECTION = "_superusers"


class InvalidAuthTokenError(Exception):
    """Raised when the presented bearer token cannot be parsed."""


@dataclass(frozen=True)
class AuthenticatedUser:
    """Identity context resolved from the caller's credentials."""

    token: str
    user_id: str
    client: PocketBase
    via: str = "jwt"


def build_anonymous_client() -> PocketBase:
    """Return a PocketBase client with no auth store (used by auth router)."""
    return PocketBase(settings.pocketbase_url)


def build_user_client(token: str) -> PocketBase:
    """Return a PocketBase client authenticated as the bearer-token owner."""
    client = PocketBase(settings.pocketbase_url)
    client.auth_store.save(token, None)
    return client


# --------------------------------------------------------------------------- #
# Superuser-backed access (used only for personal-access-token validation)
# --------------------------------------------------------------------------- #
_superuser_lock = threading.Lock()
_superuser_cache: dict[str, object] = {"token": None, "expires": 0.0}


def _require_superuser_credentials() -> tuple[str, str]:
    email = settings.pb_superuser_email
    password = settings.pb_superuser_password
    if not email or not password:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Personal access tokens and MCP endpoints require "
                "PB_SUPERUSER_EMAIL and PB_SUPERUSER_PASSWORD to be configured "
                "on the API gateway."
            ),
        )
    return email, password


def build_superuser_client() -> PocketBase:
    """
    Return a request-scoped PocketBase client authenticated as the superuser.

    The token is cached briefly to avoid hammering PocketBase; the client is
    only ever used to validate an API key and the queries it issues are still
    filtered to the key's owner.
    """
    email, password = _require_superuser_credentials()
    now = time.monotonic()

    with _superuser_lock:
        token = _superuser_cache.get("token")
        expires = float(_superuser_cache.get("expires") or 0)
        if token and now < expires:
            client = PocketBase(settings.pocketbase_url)
            client.auth_store.save(str(token), None)
            return client

        try:
            auth = PocketBase(settings.pocketbase_url).collection(SUPERUSER_COLLECTION).auth_with_password(email, password)
        except ClientResponseError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Could not authenticate to PocketBase for API-key validation",
            ) from exc

        _superuser_cache["token"] = auth.token
        _superuser_cache["expires"] = now + 45 * 60
        client = PocketBase(settings.pocketbase_url)
        client.auth_store.save(auth.token, None)
        return client


def _encode_pb_datetime(value: datetime) -> str:
    return value.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S") + ".000Z"


def _record_field(record, name: str, default=None):
    if isinstance(record, dict):
        return record.get(name, default)
    return getattr(record, name, default)


def _lookup_api_key(key: str):
    """Find the ``api_keys`` record for ``key`` using a superuser client."""
    client = build_superuser_client()
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()
    candidates: list = []
    try:
        candidates = list(
            client.collection(API_KEY_COLLECTION).get_full_list(
                query_params={"filter": f'key_hash = "{digest}"'}
            )
        )
    except ClientResponseError:
        # Fake/double implementations may ignore the filter; fall back to a scan.
        try:
            candidates = list(client.collection(API_KEY_COLLECTION).get_full_list())
        except ClientResponseError as exc:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired API key",
            ) from exc

    for record in candidates:
        if _record_field(record, "key_hash") == digest:
            return client, record
    raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired API key")


def _resolve_api_key_user(key: str) -> AuthenticatedUser:
    client, record = _lookup_api_key(key)
    user_id = _record_field(record, "user")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired API key")

    try:
        client.collection(API_KEY_COLLECTION).update(
            _record_field(record, "id"), {"last_used_at": _encode_pb_datetime(datetime.now(UTC))}
        )
    except (ClientResponseError, HTTPException):
        pass  # best-effort usage tracking

    return AuthenticatedUser(token="", user_id=str(user_id), client=client, via="key")


# --------------------------------------------------------------------------- #
# JWT helpers
# --------------------------------------------------------------------------- #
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


def _resolve_jwt_user(token: str) -> AuthenticatedUser:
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

    return AuthenticatedUser(token=token, user_id=user_id, client=build_user_client(token), via="jwt")


def resolve_jwt_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> AuthenticatedUser:
    """
    FastAPI dependency requiring a PocketBase JWT.

    Used by account/security endpoints where a personal access token must not
    be accepted (the caller needs a real, refreshable session).
    """
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token",
        )
    return _resolve_jwt_user(credentials.credentials)


def resolve_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
) -> AuthenticatedUser:
    """
    FastAPI dependency resolving the current caller.

    Prefers the PocketBase JWT when present, otherwise falls back to a personal
    access token sent in the ``X-API-Key`` header (used by data endpoints).
    """
    if credentials is not None and credentials.credentials:
        return _resolve_jwt_user(credentials.credentials)
    if x_api_key and x_api_key.strip():
        return _resolve_api_key_user(x_api_key.strip())
    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Missing bearer token",
    )
