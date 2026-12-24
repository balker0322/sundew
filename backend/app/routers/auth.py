"""
Authentication proxy endpoints.

These routes forward registration / login / session-refresh to PocketBase and
hand the resulting JWT straight back to the client. PocketBase remains the only
component that stores credentials or issues tokens. Account maintenance
(profile, password change) also runs through PocketBase while the caller holds
a real JWT — personal access tokens are never accepted here.
"""
from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pocketbase.errors import ClientResponseError

from app.core.pb_client import (
    AuthenticatedUser,
    build_anonymous_client,
    resolve_jwt_user,
)
from app.models.schemas import (
    AuthTokensResponse,
    AuthUserRead,
    FeedConnectionRead,
    FeedConnectionTestRequest,
    LoginRequest,
    PasswordChangeRequest,
    ProfileUpdateRequest,
    RegistrationRequest,
)
from app.services.app_config import claim_admin_if_available, is_admin
from app.services.pb_service import LedgerService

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


def _as_optional_datetime(value: Any) -> datetime | None:
    return None if not value else _as_datetime(value)


def _encode_pb_date(value: str) -> str:
    """Encode a ``YYYY-MM-DD`` date for PocketBase, or ``""`` to clear it."""
    cleaned = value.strip()
    return f"{cleaned} 00:00:00.000Z" if cleaned else ""


# Display names for the currencies we can provision without a network call.
_CURRENCY_NAMES = {
    "USD": "US Dollar",
    "EUR": "Euro",
    "GBP": "British Pound",
    "JPY": "Japanese Yen",
    "PHP": "Philippine Peso",
    "AUD": "Australian Dollar",
    "CAD": "Canadian Dollar",
    "CHF": "Swiss Franc",
    "CNY": "Chinese Renminbi Yuan",
    "HKD": "Hong Kong Dollar",
    "SGD": "Singapore Dollar",
    "INR": "Indian Rupee",
    "KRW": "South Korean Won",
    "BRL": "Brazilian Real",
    "MXN": "Mexican Peso",
    "IDR": "Indonesian Rupiah",
    "MYR": "Malaysian Ringgit",
    "THB": "Thai Baht",
    "VND": "Vietnamese Dong",
    "AED": "UAE Dirham",
}
_ZERO_DECIMAL_CURRENCIES = frozenset({"JPY", "KRW", "VND"})


def _commodity_stub(symbol: str) -> dict[str, Any]:
    """Minimal currency commodity for a symbol (no network needed)."""
    code = symbol.strip().upper() or "USD"
    return {
        "symbol": code,
        "name": _CURRENCY_NAMES.get(code, code),
        "kind": "currency",
        "precision": 0 if code in _ZERO_DECIMAL_CURRENCIES else 2,
        "source": "open_er_api",
        "ref": code,
    }


def _ensure_base_commodity(client: Any, user_id: str, symbol: str) -> str | None:
    """Return the id of the account's commodity for ``symbol``, creating it.

    Needs no catalogue: a currency is cheap to provision from a static stub, and
    any real source-specific commodity can be added later through discovery.
    """
    code = (symbol or "USD").strip().upper() or "USD"
    try:
        matches = client.collection("commodities").get_full_list(
            query_params={"filter": f'user = "{user_id}" && symbol = "{code}"'}
        )
    except ClientResponseError:
        matches = []
    if matches:
        return _value(matches[0], "id")
    try:
        record = client.collection("commodities").create(
            {**_commodity_stub(code), "user": user_id}
        )
    except ClientResponseError:
        return None
    return _value(record, "id")


def _to_auth_user(record: Any, *, is_admin_user: bool = False) -> AuthUserRead:
    """Map a PocketBase users record onto the public auth schema."""
    return AuthUserRead(
        id=_value(record, "id"),
        email=_value(record, "email"),
        username=_value(record, "username"),
        base_currency=_value(record, "base_currency") or "USD",
        verified=bool(_value(record, "verified", False)),
        created=_as_datetime(_value(record, "created")),
        updated=_as_datetime(_value(record, "updated")),
        reconcile_location=_value(record, "reconcile_location") or None,
        reconcile_budget=_value(record, "reconcile_budget") or None,
        reconcile_date=_as_optional_datetime(_value(record, "reconcile_date")),
        coingecko_api_key_set=bool(str(_value(record, "coingecko_api_key") or "").strip()),
        is_admin=is_admin_user,
    )


def _error_detail(exc: ClientResponseError) -> str:
    """Best-effort human readable message from a PocketBase error."""
    if isinstance(exc.data, dict):
        message = exc.data.get("message")
        if message:
            return str(message)
        data = exc.data.get("data")
        if isinstance(data, dict):
            return ", ".join(
                str(detail.get("message", ""))
                for detail in data.values()
                if isinstance(detail, dict) and detail.get("message")
            )
        return str(exc.data)
    return str(exc.data) or str(exc)


def _raise_pb_error(exc: ClientResponseError) -> None:
    if exc.status == 404:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found") from exc
    if exc.status in (401, 403):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session") from exc
    detail = _error_detail(exc) or "PocketBase rejected the request"
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=detail) from exc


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
        user_id = _value(auth.record, "id")
        base_id = _ensure_base_commodity(client, user_id, "USD")
        if base_id:
            client.collection("users").update(user_id, {"base_commodity": base_id})
            auth = client.collection("users").auth_refresh()
        claim_admin_if_available(client, user_id)
        admin = is_admin(client, user_id)
    except ClientResponseError as exc:
        _raise_registration_error(exc)

    return AuthTokensResponse(token=auth.token, user=_to_auth_user(auth.record, is_admin_user=admin))


@router.post("/login", response_model=AuthTokensResponse, summary="Authenticate and obtain a session token")
def login(payload: LoginRequest) -> AuthTokensResponse:
    client = build_anonymous_client()
    try:
        auth = client.collection("users").auth_with_password(str(payload.email), payload.password)
    except ClientResponseError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password"
        ) from exc

    user_id = _value(auth.record, "id")
    claim_admin_if_available(client, user_id)
    return AuthTokensResponse(
        token=auth.token,
        user=_to_auth_user(auth.record, is_admin_user=is_admin(client, user_id)),
    )


@router.get("/me", response_model=AuthTokensResponse, summary="Refresh and return the current session")
def me(user: AuthenticatedUser = Depends(resolve_jwt_user)) -> AuthTokensResponse:
    client = user.client
    try:
        auth = client.collection("users").auth_refresh()
    except ClientResponseError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session"
        ) from exc

    # Sessions created before the app_config collection was bootstrapped have
    # not had a chance to claim admin yet. Claim on session restore as well as
    # login so the first existing account can still become admin after an
    # upgrade without forcing a sign-out.
    claim_admin_if_available(client, user.user_id)

    return AuthTokensResponse(
        token=auth.token,
        user=_to_auth_user(auth.record, is_admin_user=is_admin(client, user.user_id)),
    )


@router.patch("/profile", response_model=AuthUserRead, summary="Update the signed-in user's profile")
def update_profile(
    payload: ProfileUpdateRequest, user: AuthenticatedUser = Depends(resolve_jwt_user)
) -> AuthUserRead:
    data: dict[str, Any] = {}
    if payload.username is not None:
        data["username"] = payload.username
    if payload.base_currency is not None:
        symbol = payload.base_currency.strip().upper()
        data["base_currency"] = symbol
        # Ensure the account owns this currency and point base_commodity at it.
        base_id = _ensure_base_commodity(user.client, user.user_id, symbol)
        if base_id:
            data["base_commodity"] = base_id
    if payload.reconcile_location is not None:
        data["reconcile_location"] = payload.reconcile_location
    if payload.reconcile_budget is not None:
        data["reconcile_budget"] = payload.reconcile_budget
    if payload.reconcile_date is not None:
        data["reconcile_date"] = _encode_pb_date(payload.reconcile_date)
    if payload.coingecko_api_key is not None:
        # A blank value clears the stored key; anything else replaces it.
        data["coingecko_api_key"] = payload.coingecko_api_key.strip()
    if not data:
        record = user.client.collection("users").get_one(user.user_id)
        return _to_auth_user(record, is_admin_user=is_admin(user.client, user.user_id))
    try:
        record = user.client.collection("users").update(user.user_id, data)
    except ClientResponseError as exc:
        _raise_pb_error(exc)
    return _to_auth_user(record, is_admin_user=is_admin(user.client, user.user_id))


@router.post(
    "/change-password",
    response_model=AuthTokensResponse,
    summary="Change the signed-in user's password and rotate the session token",
)
def change_password(
    payload: PasswordChangeRequest, user: AuthenticatedUser = Depends(resolve_jwt_user)
) -> AuthTokensResponse:
    if payload.new_password != payload.password_confirm:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Passwords do not match")
    if payload.current_password == payload.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="New password must differ from the current password"
        )

    client = user.client
    # Read the caller's email while the existing token is still valid so we can
    # rotate the session afterwards with the new credentials.
    try:
        current = client.collection("users").auth_refresh()
    except ClientResponseError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session"
        ) from exc
    email = str(_value(current.record, "email") or "")

    try:
        client.collection("users").update(
            user.user_id,
            {
                "oldPassword": payload.current_password,
                "password": payload.new_password,
                "passwordConfirm": payload.password_confirm,
            },
        )
    except ClientResponseError as exc:
        _raise_pb_error(exc)

    relogin_client = build_anonymous_client()
    try:
        auth = relogin_client.collection("users").auth_with_password(email, payload.new_password)
    except ClientResponseError as exc:
        # Password updated but re-login failed; surface an actionable error.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password updated. Please sign in again with your new password.",
        ) from exc

    return AuthTokensResponse(
        token=auth.token,
        user=_to_auth_user(auth.record, is_admin_user=is_admin(relogin_client, user.user_id)),
    )


@router.post(
    "/feeds/coingecko/test",
    response_model=FeedConnectionRead,
    summary="Test the CoinGecko connection with a typed or stored API key",
)
def test_coingecko_connection(
    payload: FeedConnectionTestRequest = FeedConnectionTestRequest(),
    user: AuthenticatedUser = Depends(resolve_jwt_user),
) -> FeedConnectionRead:
    service = LedgerService(client=user.client, user_id=user.user_id)
    result = service.test_coingecko_connection(payload.api_key)
    return FeedConnectionRead(ok=result.ok, detail=result.detail)
