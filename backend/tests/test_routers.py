"""API-level tests exercising the FastAPI routers through the HTTP layer."""
from __future__ import annotations

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.models.schemas import RegistrationRequest
from app.routers.auth import register
from tests.fakes import OTHER_USER_ID, USER_ID, seed_transaction


@pytest.fixture
def unauth_client() -> TestClient:
    return TestClient(app)


# --------------------------------------------------------------------------- #
# Authentication guard
# --------------------------------------------------------------------------- #
def test_endpoints_require_authentication(unauth_client: TestClient) -> None:
    for path in ["/api/v1/locations", "/api/v1/budgets", "/api/v1/transactions", "/api/v1/analytics/overview"]:
        response = unauth_client.get(path)
        assert response.status_code == 401, path


def test_health_is_public(unauth_client: TestClient) -> None:
    response = unauth_client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_me_requires_token(unauth_client: TestClient) -> None:
    assert unauth_client.get("/api/v1/auth/me").status_code == 401


# --------------------------------------------------------------------------- #
# Auth validation
# --------------------------------------------------------------------------- #
def test_registration_rejects_mismatched_passwords() -> None:
    payload = RegistrationRequest(
        email="someone@example.com", password="password1", password_confirm="password2"
    )
    with pytest.raises(HTTPException) as exc:
        register(payload)
    assert exc.value.status_code == 400
    assert "Passwords do not match" in exc.value.detail


def test_registration_body_is_validated(unauth_client: TestClient) -> None:
    response = unauth_client.post("/api/v1/auth/register", json={"email": "not-an-email", "password": "x"})
    assert response.status_code == 422


# --------------------------------------------------------------------------- #
# Locations
# --------------------------------------------------------------------------- #
def test_location_lifecycle_via_api(api_client: TestClient, seeded_pb) -> None:
    created = api_client.post(
        "/api/v1/locations", json={"name": "Savings", "type": "internal"}
    )
    assert created.status_code == 201
    location = created.json()
    assert location["user"] == USER_ID
    assert location["is_active"] is True

    # The foreign tenant's location seeded in the fixture must not be listed.
    listed = api_client.get("/api/v1/locations").json()
    names = [item["name"] for item in listed]
    assert "Savings" in names
    assert "Other Bank" not in names

    patched = api_client.patch(f"/api/v1/locations/{location['id']}", json={"is_active": False})
    assert patched.status_code == 200
    assert patched.json()["is_active"] is False

    assert api_client.delete(f"/api/v1/locations/{location['id']}").status_code == 204
    assert api_client.get(f"/api/v1/locations/{location['id']}").status_code == 404


def test_create_location_validation(api_client: TestClient) -> None:
    assert api_client.post("/api/v1/locations", json={"name": "", "type": "internal"}).status_code == 422
    assert api_client.post("/api/v1/locations", json={"name": "X", "type": "vault"}).status_code == 422


# --------------------------------------------------------------------------- #
# Budgets
# --------------------------------------------------------------------------- #
def test_budget_lifecycle_via_api(api_client: TestClient, seeded_pb) -> None:
    created = api_client.post("/api/v1/budgets", json={"name": "Travel"})
    assert created.status_code == 201
    budget_id = created.json()["id"]

    listed = api_client.get("/api/v1/budgets").json()
    assert [item["name"] for item in listed] == ["Available", "Food", "Travel"]

    assert api_client.delete(f"/api/v1/budgets/{budget_id}").status_code == 204
    assert api_client.get(f"/api/v1/budgets/{budget_id}").status_code == 404


# --------------------------------------------------------------------------- #
# Transactions + analytics through the HTTP API
# --------------------------------------------------------------------------- #
def test_full_double_entry_flow_and_analytics(api_client: TestClient, seeded_pb, seeded_user: dict[str, str]) -> None:
    nodes = seeded_user
    income = api_client.post(
        "/api/v1/transactions",
        json={
            "transaction_date": "2026-09-01T09:00:00.000Z",
            "amount": "1000.00",
            "source_location": nodes["salary"],
            "source_budget": nodes["available"],
            "destination_location": nodes["checking"],
            "destination_budget": nodes["available"],
        },
    )
    assert income.status_code == 201
    assert income.json()["amount"] == "1000.00"

    expense = api_client.post(
        "/api/v1/transactions",
        json={
            "transaction_date": "2026-09-02T09:00:00.000Z",
            "amount": "300.00",
            "source_location": nodes["checking"],
            "source_budget": nodes["food"],
            "destination_location": nodes["shops"],
            "destination_budget": nodes["food"],
            "description": "groceries",
        },
    )
    assert expense.status_code == 201

    ledger = api_client.get("/api/v1/transactions").json()
    assert len(ledger) == 2
    assert [tx["description"] for tx in ledger] == ["groceries", None]  # newest date first

    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["transaction_count"] == 2
    assert overview["net_worth"] == "700.00"
    assert overview["total_income"] == "1000.00"
    assert overview["total_expense"] == "300.00"
    assert {entry["name"] for entry in overview["location_balances"]} == {"Checking"}
    assert overview["location_balances"][0]["balance"] == "700.00"
    assert overview["expense_by_budget"][0]["name"] == "Food"

    balances = api_client.get("/api/v1/analytics/balances").json()
    assert balances["net_worth"] == "700.00"

    cash_flow = api_client.get("/api/v1/analytics/cashflow").json()
    assert cash_flow["total_income"] == "1000.00"
    assert cash_flow["total_expense"] == "300.00"


def test_transaction_validation_via_api(api_client: TestClient, seeded_pb, seeded_user: dict[str, str]) -> None:
    nodes = seeded_user
    response = api_client.post(
        "/api/v1/transactions",
        json={
            "transaction_date": "2026-09-03T09:00:00Z",
            "amount": "5.00",
            "source_location": nodes["salary"],
            "source_budget": nodes["available"],
            "destination_location": nodes["shops"],
            "destination_budget": nodes["food"],
        },
    )
    assert response.status_code == 400
    assert "at least one internal location" in response.json()["detail"]


def test_negative_amount_transaction_is_accepted_and_balances_invert(api_client: TestClient, seeded_pb, seeded_user: dict[str, str]) -> None:
    nodes = seeded_user
    # A -100 income movement (salary -> checking) nets the same as +100 the
    # other direction.
    response = api_client.post(
        "/api/v1/transactions",
        json={
            "transaction_date": "2026-09-03T09:00:00Z",
            "amount": "-100.00",
            "source_location": nodes["salary"],
            "source_budget": nodes["available"],
            "destination_location": nodes["checking"],
            "destination_budget": nodes["available"],
        },
    )
    assert response.status_code == 201
    assert response.json()["amount"] == "-100.00"
    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["total_income"] == "-100.00"
    assert overview["net_worth"] == "-100.00"


def test_zero_amount_transaction_is_rejected(api_client: TestClient, seeded_pb, seeded_user: dict[str, str]) -> None:
    nodes = seeded_user
    response = api_client.post(
        "/api/v1/transactions",
        json={
            "transaction_date": "2026-09-03T09:00:00Z",
            "amount": "0.00",
            "source_location": nodes["salary"],
            "source_budget": nodes["available"],
            "destination_location": nodes["checking"],
            "destination_budget": nodes["available"],
        },
    )
    assert response.status_code == 422


def test_delete_transaction_via_api(api_client: TestClient, pb) -> None:
    seed_transaction(pb, "tx-1", "10.00", "loc-a", "loc-b")
    assert api_client.delete("/api/v1/transactions/tx-1").status_code == 204
    assert api_client.get("/api/v1/transactions/tx-1").status_code == 404
    assert api_client.get("/api/v1/transactions").json() == []


def test_foreign_user_data_never_surfaces(api_client: TestClient, pb) -> None:
    pb.seed("locations", id="their-loc", user=OTHER_USER_ID, name="Theirs", type="internal", is_active=True)
    response = api_client.get("/api/v1/locations")
    assert response.json() == []
