"""
Personal access token lifecycle.

Tokens are opaque random strings issued to an authenticated user. Only a SHA-256
digest is stored in PocketBase so a leaked database never exposes usable keys.
The plaintext is shown exactly once at creation time.

Management operations (list/create/revoke) run through the owner's own JWT and
therefore respect the collection's per-user API rules; validating an incoming
key at request time is handled by ``app.core.pb_client`` with a superuser
client.
"""
from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, status
from pocketbase.errors import ClientResponseError

from app.models.schemas import ApiTokenIssued, ApiTokenRead

API_KEYS_COLLECTION = "api_keys"
TOKEN_PREFIX = "fm_live_"


def _field(record: Any, name: str, default: Any = None) -> Any:
    if isinstance(record, dict):
        return record.get(name, default)
    return getattr(record, name, default)


def _as_datetime(value: Any) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif not value:
        return datetime.now(UTC)
    else:
        text = str(value).strip()
        parsed = datetime.fromisoformat(text.replace(" ", "T", 1)) if text else datetime.now(UTC)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed


def _encode_pb_datetime(value: datetime) -> str:
    return value.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S") + ".000Z"


def generate_api_key() -> str:
    """Return a fresh, unguessable personal access token."""
    return TOKEN_PREFIX + secrets.token_urlsafe(32)


def hash_api_key(key: str) -> str:
    """Return the stored digest for a plaintext token."""
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


class TokenService:
    """CRUD wrapper over the ``api_keys`` collection for one authenticated user."""

    def __init__(self, client, user_id: str) -> None:
        self.client = client
        self.user_id = user_id

    def _read(self, record: Any) -> ApiTokenRead:
        last_used = _field(record, "last_used_at")
        return ApiTokenRead(
            id=_field(record, "id"),
            label=_field(record, "label", ""),
            created=_as_datetime(_field(record, "created")),
            last_used_at=_as_datetime(last_used) if last_used else None,
        )

    def list_tokens(self) -> list[ApiTokenRead]:
        try:
            records = self.client.collection(API_KEYS_COLLECTION).get_full_list(
                query_params={"filter": f'user = "{self.user_id}"', "order": "-created"}
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return [self._read(record) for record in records]

    def create_token(self, label: str) -> ApiTokenIssued:
        plaintext = generate_api_key()
        try:
            record = self.client.collection(API_KEYS_COLLECTION).create(
                {"user": self.user_id, "label": label, "key_hash": hash_api_key(plaintext)}
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        issued = self._read(record)
        return ApiTokenIssued(**issued.model_dump(), token=plaintext)

    def revoke_token(self, token_id: str) -> None:
        try:
            record = self.client.collection(API_KEYS_COLLECTION).get_one(token_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        if _field(record, "user") != self.user_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
        try:
            self.client.collection(API_KEYS_COLLECTION).delete(token_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

    @staticmethod
    def _pb_message(exc: ClientResponseError) -> str:
        if isinstance(exc.data, dict):
            message = exc.data.get("message")
            if message:
                return str(message)
        return str(exc)

    @classmethod
    def _translate_error(cls, exc: ClientResponseError) -> HTTPException:
        message = cls._pb_message(exc)
        # The api_keys collection is created by bootstrap_pb.py; if it has not
        # been run the gateway can't manage tokens.
        if exc.status == 404 or "collection" in message.lower():
            if "missing collection context" in message.lower():
                return HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=(
                        "API keys are not configured yet. Run the PocketBase "
                        "bootstrap script so the api_keys collection is created."
                    ),
                )
            return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
        if exc.status == 400:
            return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message or str(exc.data))
        if exc.status in (401, 403):
            return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"PocketBase error: {message}")
