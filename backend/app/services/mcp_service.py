"""
Remote MCP endpoint lifecycle and slug resolution.

Each account can create one or more remote Model Context Protocol endpoints.
An endpoint is addressed solely by a random, unguessable slug embedded in its
URL (``/api/v1/mcp/<slug>``), so the URL itself is the bearer secret. Endpoints
are read-only by default; the owner can explicitly grant write access, which
exposes the mutating tools in addition to the read-only ones.

Management (list/create/update/delete) runs through the owner's own JWT and the
collection's per-user API rules. Incoming MCP requests carry no JWT, so the
gateway resolves the slug with a server-side PocketBase superuser client and
then scopes every query to the endpoint's owner.
"""
from __future__ import annotations

import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException, status
from pocketbase.errors import ClientResponseError

from app.core import pb_client
from app.core.config import settings
from app.core.pb_client import AuthenticatedUser
from app.models.schemas import McpEndpointRead

MCP_ENDPOINTS_COLLECTION = "mcp_endpoints"
MCP_SLUG_BYTES = 24
_MCP_SLUG_RE = re.compile(r"^[A-Za-z0-9_-]{16,128}$")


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


def generate_mcp_slug() -> str:
    """Return a fresh, unguessable URL-safe slug for an MCP endpoint."""
    return secrets.token_urlsafe(MCP_SLUG_BYTES)


def is_valid_mcp_slug(slug: str) -> bool:
    return bool(_MCP_SLUG_RE.fullmatch(slug or ""))


def build_mcp_url(base_url: str, slug: str) -> str:
    """Join a deployment base URL with the endpoint's API path."""
    return f"{base_url.rstrip('/')}{settings.api_v1_prefix}/mcp/{slug}"


def _read_endpoint(record: Any, base_url: str) -> McpEndpointRead:
    slug = str(_field(record, "slug", ""))
    last_used = _field(record, "last_used_at")
    return McpEndpointRead(
        id=_field(record, "id"),
        label=_field(record, "label", ""),
        slug=slug,
        url=build_mcp_url(base_url, slug),
        allow_write=bool(_field(record, "allow_write", False)),
        created=_as_datetime(_field(record, "created")),
        last_used_at=_as_datetime(last_used) if last_used else None,
    )


class McpEndpointService:
    """CRUD wrapper over the ``mcp_endpoints`` collection for one user."""

    def __init__(self, client, user_id: str, base_url: str) -> None:
        self.client = client
        self.user_id = user_id
        self.base_url = base_url

    def list_endpoints(self) -> list[McpEndpointRead]:
        try:
            records = self.client.collection(MCP_ENDPOINTS_COLLECTION).get_full_list(
                query_params={"filter": f'user = "{self.user_id}"', "order": "-created"}
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return [_read_endpoint(record, self.base_url) for record in records]

    def create_endpoint(self, label: str, allow_write: bool = False) -> McpEndpointRead:
        slug = generate_mcp_slug()
        try:
            record = self.client.collection(MCP_ENDPOINTS_COLLECTION).create(
                {
                    "user": self.user_id,
                    "label": label,
                    "slug": slug,
                    "allow_write": bool(allow_write),
                }
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return _read_endpoint(record, self.base_url)

    def update_endpoint(
        self,
        endpoint_id: str,
        *,
        label: str | None = None,
        allow_write: bool | None = None,
    ) -> McpEndpointRead:
        try:
            record = self.client.collection(MCP_ENDPOINTS_COLLECTION).get_one(endpoint_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        if str(_field(record, "user") or "") != str(self.user_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
        data: dict[str, Any] = {}
        if label is not None:
            data["label"] = label
        if allow_write is not None:
            data["allow_write"] = bool(allow_write)
        if not data:
            return _read_endpoint(record, self.base_url)
        try:
            updated = self.client.collection(MCP_ENDPOINTS_COLLECTION).update(endpoint_id, data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return _read_endpoint(updated, self.base_url)

    def delete_endpoint(self, endpoint_id: str) -> None:
        try:
            record = self.client.collection(MCP_ENDPOINTS_COLLECTION).get_one(endpoint_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        if str(_field(record, "user") or "") != str(self.user_id):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
        try:
            self.client.collection(MCP_ENDPOINTS_COLLECTION).delete(endpoint_id)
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
        if exc.status == 404 or "collection" in message.lower():
            if "missing collection context" in message.lower():
                return HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=(
                        "MCP endpoints are not configured yet. Run the PocketBase "
                        "bootstrap script so the mcp_endpoints collection is created."
                    ),
                )
            return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
        if exc.status == 400:
            return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message or str(exc.data))
        if exc.status in (401, 403):
            return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"PocketBase error: {message}")


@dataclass(frozen=True)
class ResolvedMcpEndpoint:
    """Context for an incoming MCP request resolved from its slug."""

    user: AuthenticatedUser
    endpoint_id: str
    allow_write: bool


def _lookup_endpoint(slug: str):
    """Find the ``mcp_endpoints`` record for ``slug`` using a superuser client."""
    client = pb_client.build_superuser_client()
    candidates: list = []
    try:
        candidates = list(
            client.collection(MCP_ENDPOINTS_COLLECTION).get_full_list(
                query_params={"filter": f'slug = "{slug}"'}
            )
        )
    except ClientResponseError as exc:
        message = McpEndpointService._pb_message(exc)
        if exc.status == 404 or "missing collection context" in message.lower():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "MCP endpoints are not configured yet. Run the PocketBase "
                    "bootstrap script so the mcp_endpoints collection is created."
                ),
            ) from exc
        # Fake/double implementations may ignore the filter; fall back to a scan.
        try:
            candidates = list(client.collection(MCP_ENDPOINTS_COLLECTION).get_full_list())
        except ClientResponseError as scan_exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Unknown MCP endpoint"
            ) from scan_exc

    for record in candidates:
        if str(_field(record, "slug") or "") == slug:
            return client, record
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown MCP endpoint")


def resolve_mcp_endpoint(slug: str) -> ResolvedMcpEndpoint:
    """Resolve a public MCP slug into an authenticated owner context."""
    if not is_valid_mcp_slug(slug):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown MCP endpoint")
    client, record = _lookup_endpoint(slug)
    user_id = _field(record, "user")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Unknown MCP endpoint")

    try:
        client.collection(MCP_ENDPOINTS_COLLECTION).update(
            _field(record, "id"), {"last_used_at": _encode_pb_datetime(datetime.now(UTC))}
        )
    except (ClientResponseError, HTTPException):
        pass  # best-effort usage tracking

    user = AuthenticatedUser(
        token="",
        user_id=str(user_id),
        client=client,
        via="mcp",
    )
    return ResolvedMcpEndpoint(
        user=user,
        endpoint_id=str(_field(record, "id")),
        allow_write=bool(_field(record, "allow_write", False)),
    )


def resolve_public_base(request_base_url: str, user: AuthenticatedUser) -> str:
    """Pick the deployment base URL for full MCP URLs.

    Prefers the admin-configured ``public_url`` (visible to the admin through
    its own client, or to the gateway through the superuser client) and falls
    back to the incoming request's origin.
    """
    config_ids = ("sundewconfig001",)
    clients: list[Any] = [user.client]
    try:
        clients.append(pb_client.build_superuser_client())
    except HTTPException:
        pass  # no superuser credentials configured; fall back to request origin

    for client in clients:
        for record_id in config_ids:
            try:
                record = client.collection("app_config").get_one(record_id)
            except (ClientResponseError, HTTPException):
                continue
            public_url = str(_field(record, "public_url") or "").strip()
            if public_url:
                return public_url.rstrip("/")

    return request_base_url.rstrip("/")
