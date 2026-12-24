"""Tests for account maintenance, personal access tokens and API-key auth."""
from __future__ import annotations

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.core.pb_client import (
    AuthenticatedUser,
    resolve_current_user,
    resolve_jwt_user,
)
from app.main import app
from app.services.token_service import TokenService, generate_api_key, hash_api_key
from tests.fakes import OTHER_USER_ID, USER_ID, FakePBClient, pb_error

USER_EMAIL = "owner@example.com"
USER_PASSWORD = "current-password"


def _seed_user(pb: FakePBClient, user_id: str = USER_ID, email: str = USER_EMAIL) -> dict:
    return pb.seed(
        "users",
        id=user_id,
        email=email,
        username="owner",
        password=USER_PASSWORD,
        verified=True,
    )


@pytest.fixture
def jwt_client(pb: FakePBClient) -> TestClient:
    """TestClient whose JWT-only dependencies resolve to the fake PB."""

    def override_dependency() -> AuthenticatedUser:
        return AuthenticatedUser(token="fake-jwt", user_id=USER_ID, client=pb)

    app.dependency_overrides[resolve_jwt_user] = override_dependency
    app.dependency_overrides[resolve_current_user] = override_dependency
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


# --------------------------------------------------------------------------- #
# Password change
# --------------------------------------------------------------------------- #
def test_change_password_rotates_session_token(
    jwt_client: TestClient, pb: FakePBClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_user(pb)
    monkeypatch.setattr("app.routers.auth.build_anonymous_client", lambda: pb)

    response = jwt_client.post(
        "/api/v1/auth/change-password",
        json={
            "current_password": USER_PASSWORD,
            "new_password": "brand-new-pass",
            "password_confirm": "brand-new-pass",
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["token"].startswith("jwt-")
    assert body["user"]["email"] == USER_EMAIL

    stored = pb.collection("users").store[0]
    assert stored["password"] == "brand-new-pass"


def test_change_password_requires_matching_confirmation(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.post(
        "/api/v1/auth/change-password",
        json={
            "current_password": USER_PASSWORD,
            "new_password": "brand-new-pass",
            "password_confirm": "different-pass",
        },
    )
    assert response.status_code == 400
    assert "Passwords do not match" in response.json()["detail"]


def test_change_password_rejects_same_password(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.post(
        "/api/v1/auth/change-password",
        json={
            "current_password": USER_PASSWORD,
            "new_password": USER_PASSWORD,
            "password_confirm": USER_PASSWORD,
        },
    )
    assert response.status_code == 400


def test_change_password_rejects_wrong_current_password(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.post(
        "/api/v1/auth/change-password",
        json={
            "current_password": "wrong-password",
            "new_password": "brand-new-pass",
            "password_confirm": "brand-new-pass",
        },
    )
    assert response.status_code == 400


def test_change_password_body_is_validated(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "x", "new_password": "short", "password_confirm": "short"},
    )
    assert response.status_code == 422


# --------------------------------------------------------------------------- #
# Profile updates
# --------------------------------------------------------------------------- #
def test_update_profile_sets_username(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.patch("/api/v1/auth/profile", json={"username": "new-handle"})
    assert response.status_code == 200
    assert response.json()["username"] == "new-handle"


def test_update_profile_with_empty_body_is_allowed(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.patch("/api/v1/auth/profile", json={})
    assert response.status_code == 200


def test_update_profile_sets_and_normalises_base_currency(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.patch("/api/v1/auth/profile", json={"base_currency": " php "})
    assert response.status_code == 200
    assert response.json()["base_currency"] == "PHP"
    assert pb.collection("users").store[0]["base_currency"] == "PHP"


def test_auth_user_defaults_base_currency_to_usd(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)  # no base_currency stored
    response = jwt_client.get("/api/v1/auth/me")
    assert response.status_code == 200
    assert response.json()["user"]["base_currency"] == "USD"


def test_update_profile_syncs_the_base_commodity_relation(
    jwt_client: TestClient, pb: FakePBClient
) -> None:
    _seed_user(pb)
    pb.seed("commodities", id="c-php", user=USER_ID, symbol="PHP", name="Philippine Peso", kind="currency", precision=2)
    response = jwt_client.patch("/api/v1/auth/profile", json={"base_currency": "php"})
    assert response.status_code == 200
    assert response.json()["base_currency"] == "PHP"
    assert pb.collection("users").store[0]["base_commodity"] == "c-php"


def test_update_profile_rejects_blank_base_currency(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    assert jwt_client.patch("/api/v1/auth/profile", json={"base_currency": "!!!"}).status_code == 422


def test_update_profile_saves_reconcile_settings(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.patch(
        "/api/v1/auth/profile",
        json={
            "reconcile_location": "loc-reconciler",
            "reconcile_budget": "bud-available",
            "reconcile_date": "2026-08-31",
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["reconcile_location"] == "loc-reconciler"
    assert body["reconcile_budget"] == "bud-available"
    assert body["reconcile_date"].startswith("2026-08-31")
    stored = pb.collection("users").store[0]
    assert stored["reconcile_location"] == "loc-reconciler"
    assert stored["reconcile_date"] == "2026-08-31 00:00:00.000Z"


def test_update_profile_rejects_a_bad_reconcile_date(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    response = jwt_client.patch("/api/v1/auth/profile", json={"reconcile_date": "31-08-2026"})
    assert response.status_code == 422


# --------------------------------------------------------------------------- #
# Feed API keys
# --------------------------------------------------------------------------- #
def test_update_profile_stores_but_never_echoes_the_coingecko_key(
    jwt_client: TestClient, pb: FakePBClient
) -> None:
    _seed_user(pb)
    response = jwt_client.patch(
        "/api/v1/auth/profile", json={"coingecko_api_key": "  CG-demo-secret  "}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["coingecko_api_key_set"] is True
    assert "coingecko_api_key" not in body  # the secret is never read back
    assert pb.collection("users").store[0]["coingecko_api_key"] == "CG-demo-secret"


def test_update_profile_clears_the_coingecko_key(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    pb.collection("users").update(USER_ID, {"coingecko_api_key": "CG-old"})
    response = jwt_client.patch("/api/v1/auth/profile", json={"coingecko_api_key": ""})
    assert response.status_code == 200
    assert response.json()["coingecko_api_key_set"] is False
    assert pb.collection("users").store[0]["coingecko_api_key"] == ""


def test_coingecko_connection_test_returns_the_probe_result(
    jwt_client: TestClient, pb: FakePBClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext

    from app.services import prices as price_feeds
    from app.services.prices import FeedCheck

    _seed_user(pb)
    monkeypatch.setattr(price_feeds, "default_client", lambda: nullcontext(object()))
    monkeypatch.setattr(
        price_feeds,
        "check_coingecko",
        lambda _client, _key=None: FeedCheck(True, "CoinGecko accepted the API key."),
    )

    response = jwt_client.post("/api/v1/auth/feeds/coingecko/test", json={"api_key": "CG-demo"})
    assert response.status_code == 200
    assert response.json() == {"ok": True, "detail": "CoinGecko accepted the API key."}


def test_coingecko_connection_test_falls_back_to_the_stored_key(
    jwt_client: TestClient, pb: FakePBClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext

    from app.services import prices as price_feeds

    _seed_user(pb)
    pb.collection("users").update(USER_ID, {"coingecko_api_key": "CG-stored"})
    monkeypatch.setattr(price_feeds, "default_client", lambda: nullcontext(object()))

    seen: dict[str, str | None] = {}

    def fake(_client, key=None):
        seen["key"] = key
        return price_feeds.FeedCheck(True, "ok")

    monkeypatch.setattr(price_feeds, "check_coingecko", fake)
    response = jwt_client.post("/api/v1/auth/feeds/coingecko/test", json={})
    assert response.status_code == 200
    assert seen["key"] == "CG-stored"


# --------------------------------------------------------------------------- #
# Token service + endpoints
# --------------------------------------------------------------------------- #
def test_generate_and_hash_api_key() -> None:
    key = generate_api_key()
    assert key.startswith("sd_live_")
    digest = hash_api_key(key)
    assert digest != key
    assert len(digest) == 64
    assert hash_api_key(key) == digest


def test_token_service_create_list_revoke(pb: FakePBClient) -> None:
    service = TokenService(client=pb, user_id=USER_ID)
    issued = service.create_token("ci")
    assert issued.token.startswith("sd_live_")
    assert hash_api_key(issued.token) == pb.collection("api_keys").store[0]["key_hash"]

    listed = service.list_tokens()
    assert len(listed) == 1
    assert listed[0].label == "ci"
    assert not hasattr(listed[0], "token")

    service.revoke_token(issued.id)
    assert service.list_tokens() == []


def test_token_service_revoke_foreign_token_is_404(pb: FakePBClient) -> None:
    foreign = pb.seed(
        "api_keys", id="key-foreign", user=OTHER_USER_ID, label="theirs", key_hash="deadbeef"
    )
    service = TokenService(client=pb, user_id=USER_ID)
    assert service.list_tokens() == []
    with pytest.raises(HTTPException) as exc:
        service.revoke_token(foreign["id"])
    assert exc.value.status_code == 404


def test_token_lifecycle_via_api(jwt_client: TestClient, pb: FakePBClient) -> None:
    created = jwt_client.post("/api/v1/tokens", json={"label": "laptop"})
    assert created.status_code == 201
    body = created.json()
    assert body["token"].startswith("sd_live_")
    token_id = body["id"]

    listed = jwt_client.get("/api/v1/tokens")
    assert listed.status_code == 200
    entries = listed.json()
    assert [entry["label"] for entry in entries] == ["laptop"]
    assert "token" not in entries[0]

    assert jwt_client.delete(f"/api/v1/tokens/{token_id}").status_code == 204
    assert jwt_client.get("/api/v1/tokens").json() == []


def test_token_label_is_required(jwt_client: TestClient) -> None:
    assert jwt_client.post("/api/v1/tokens", json={"label": ""}).status_code == 422


def test_missing_api_keys_collection_yields_actionable_503() -> None:
    """The schema-missing case must be a readable error, not a bare 500."""
    exc = pb_error(404, "Missing collection context.")
    error = TokenService._translate_error(exc)
    assert error.status_code == 503
    assert "bootstrap" in error.detail.lower()


# --------------------------------------------------------------------------- #
# API-key authentication over the data endpoints
# --------------------------------------------------------------------------- #
def _valid_api_key_fake(secret: str) -> FakePBClient:
    pb = FakePBClient()
    pb.seed("api_keys", id="key-1", user=USER_ID, label="script", key_hash=hash_api_key(secret))
    pb.seed("locations", id="loc-1", user=USER_ID, name="Checking", type="internal", is_active=True)
    return pb


def test_data_endpoint_accepts_valid_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    secret = generate_api_key()
    fake_pb = _valid_api_key_fake(secret)
    monkeypatch.setattr("app.core.pb_client.build_superuser_client", lambda: fake_pb)
    monkeypatch.setattr("app.core.pb_client.settings.pb_superuser_email", "admin@example.com")
    monkeypatch.setattr("app.core.pb_client.settings.pb_superuser_password", "secret")

    with TestClient(app) as client:
        response = client.get("/api/v1/locations", headers={"X-API-Key": secret})
    assert response.status_code == 200
    assert [entry["name"] for entry in response.json()] == ["Checking"]

    assert fake_pb.collection("api_keys").store[0].get("last_used_at") is not None


def test_invalid_api_key_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.core.pb_client.build_superuser_client", lambda: _valid_api_key_fake("nope"))
    monkeypatch.setattr("app.core.pb_client.settings.pb_superuser_email", "admin@example.com")
    monkeypatch.setattr("app.core.pb_client.settings.pb_superuser_password", "secret")

    with TestClient(app) as client:
        response = client.get("/api/v1/analytics/overview", headers={"X-API-Key": "sd_live_not-a-real-key"})
    assert response.status_code == 401


def test_api_key_without_superuser_credentials_is_503(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.core.pb_client.settings.pb_superuser_email", None)
    monkeypatch.setattr("app.core.pb_client.settings.pb_superuser_password", None)

    with TestClient(app) as client:
        response = client.get("/api/v1/entries", headers={"X-API-Key": "sd_live_something"})
    assert response.status_code == 503


def test_jwt_only_endpoints_reject_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.core.pb_client.build_superuser_client", lambda: _valid_api_key_fake("k"))
    monkeypatch.setattr("app.core.pb_client.settings.pb_superuser_email", "admin@example.com")
    monkeypatch.setattr("app.core.pb_client.settings.pb_superuser_password", "secret")

    with TestClient(app) as client:
        # /auth/me requires a real bearer JWT; a lone API key must not pass.
        response = client.get("/api/v1/auth/me", headers={"X-API-Key": "k"})
    assert response.status_code == 401


# --------------------------------------------------------------------------- #
# Admin account + admin-only configuration
# --------------------------------------------------------------------------- #
ADMIN_CONFIG_ID = "sundewconfig001"


def _seed_admin_config(pb: FakePBClient, admin_id: str = USER_ID) -> dict:
    return pb.seed(
        "app_config",
        id=ADMIN_CONFIG_ID,
        admin=admin_id,
        public_url="",
        variables={},
    )


def test_first_registered_account_becomes_admin_and_later_ones_do_not(
    pb: FakePBClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("app.routers.auth.build_anonymous_client", lambda: pb)

    with TestClient(app) as client:
        first = client.post(
            "/api/v1/auth/register",
            json={"email": "first@example.com", "password": "first-password", "password_confirm": "first-password"},
        )
        assert first.status_code == 201, first.text
        assert first.json()["user"]["is_admin"] is True

        second = client.post(
            "/api/v1/auth/register",
            json={"email": "second@example.com", "password": "second-password", "password_confirm": "second-password"},
        )
        assert second.status_code == 201, second.text
        assert second.json()["user"]["is_admin"] is False

        again = client.post(
            "/api/v1/auth/login",
            json={"email": "first@example.com", "password": "first-password"},
        )
        assert again.status_code == 200
        assert again.json()["user"]["is_admin"] is True

    record = pb.collection("app_config").get_one(ADMIN_CONFIG_ID)
    assert record["admin"] == first.json()["user"]["id"]


def test_first_login_on_an_existing_install_claims_admin(
    pb: FakePBClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_user(pb, email="existing@example.com")
    _seed_user(pb, user_id=OTHER_USER_ID, email="later@example.com")
    monkeypatch.setattr("app.routers.auth.build_anonymous_client", lambda: pb)

    with TestClient(app) as client:
        first = client.post(
            "/api/v1/auth/login",
            json={"email": "existing@example.com", "password": USER_PASSWORD},
        )
        assert first.status_code == 200
        assert first.json()["user"]["is_admin"] is True

        second = client.post(
            "/api/v1/auth/login",
            json={"email": "later@example.com", "password": USER_PASSWORD},
        )
        assert second.status_code == 200
        assert second.json()["user"]["is_admin"] is False


def test_auth_me_reports_admin_only_for_the_admin_account(
    jwt_client: TestClient, pb: FakePBClient
) -> None:
    _seed_user(pb)
    _seed_admin_config(pb)
    response = jwt_client.get("/api/v1/auth/me")
    assert response.status_code == 200
    assert response.json()["user"]["is_admin"] is True


def test_auth_me_claims_admin_for_existing_session_after_bootstrap(
    jwt_client: TestClient, pb: FakePBClient
) -> None:
    """A session opened before app_config existed must still claim admin."""
    _seed_user(pb)
    response = jwt_client.get("/api/v1/auth/me")
    assert response.status_code == 200
    assert response.json()["user"]["is_admin"] is True
    record = pb.collection("app_config").get_one(ADMIN_CONFIG_ID)
    assert record["admin"] == USER_ID


def test_auth_me_does_not_steal_admin_from_existing_admin(
    jwt_client: TestClient, pb: FakePBClient
) -> None:
    _seed_user(pb)
    _seed_admin_config(pb, admin_id=OTHER_USER_ID)
    response = jwt_client.get("/api/v1/auth/me")
    assert response.status_code == 200
    assert response.json()["user"]["is_admin"] is False
    record = pb.collection("app_config").get_one(ADMIN_CONFIG_ID)
    assert record["admin"] == OTHER_USER_ID


def test_profile_update_keeps_admin_flag(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    _seed_admin_config(pb)
    response = jwt_client.patch("/api/v1/auth/profile", json={"username": "steward"})
    assert response.status_code == 200
    assert response.json()["is_admin"] is True


def test_admin_reads_and_updates_config(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    _seed_admin_config(pb)

    initial = jwt_client.get("/api/v1/admin/config")
    assert initial.status_code == 200
    assert initial.json() == {"public_url": "", "variables": {}}

    saved = jwt_client.put(
        "/api/v1/admin/config",
        json={
            "public_url": " https://finance.example.com ",
            "variables": {"support_email": "help@example.com", "environment_label": "Home"},
        },
    )
    assert saved.status_code == 200
    assert saved.json() == {
        "public_url": "https://finance.example.com",
        "variables": {"support_email": "help@example.com", "environment_label": "Home"},
    }

    stored = pb.collection("app_config").get_one(ADMIN_CONFIG_ID)
    assert stored["public_url"] == "https://finance.example.com"
    assert stored["variables"] == {"support_email": "help@example.com", "environment_label": "Home"}
    assert stored["admin"] == USER_ID

    # Partial updates leave unspecified fields untouched; blank clears the URL.
    cleared = jwt_client.put("/api/v1/admin/config", json={"public_url": ""})
    assert cleared.status_code == 200
    assert cleared.json()["public_url"] == ""
    assert cleared.json()["variables"] == stored["variables"]


def test_admin_config_requires_admin_account(jwt_client: TestClient, pb: FakePBClient) -> None:
    _seed_user(pb)
    _seed_admin_config(pb, admin_id=OTHER_USER_ID)

    assert jwt_client.get("/api/v1/admin/config").status_code == 403
    assert jwt_client.put("/api/v1/admin/config", json={"public_url": "https://x.example"}).status_code == 403
    # A failed attempt must not modify the stored config.
    assert pb.collection("app_config").get_one(ADMIN_CONFIG_ID)["public_url"] == ""


def test_admin_config_requires_authentication() -> None:
    with TestClient(app) as client:
        assert client.get("/api/v1/admin/config").status_code == 401
        assert client.put("/api/v1/admin/config", json={"public_url": "https://x.example"}).status_code == 401


def test_admin_config_validates_public_url_and_variables(
    jwt_client: TestClient, pb: FakePBClient
) -> None:
    _seed_user(pb)
    _seed_admin_config(pb)

    assert jwt_client.put("/api/v1/admin/config", json={"public_url": "not-a-url"}).status_code == 422
    assert jwt_client.put("/api/v1/admin/config", json={"public_url": "ftp://example.com"}).status_code == 422
    assert jwt_client.put(
        "/api/v1/admin/config", json={"variables": {"bad key": "value"}}
    ).status_code == 422
    assert jwt_client.put(
        "/api/v1/admin/config", json={"variables": {"1starts_with_digit": "value"}}
    ).status_code == 422
