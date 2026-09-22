"""API tests for the general two-sided entry (per-side commodity + amount)."""
from __future__ import annotations

from decimal import Decimal

from fastapi.testclient import TestClient

from tests.fakes import USER_ID


def _seed_env(pb) -> None:
    pb.seed("commodities", id="c-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2)
    pb.seed("commodities", id="c-btc", user=USER_ID, symbol="BTC", name="Bitcoin", kind="crypto", precision=8)
    pb.seed("users", id=USER_ID, email="owner@example.com", base_currency="USD")
    pb.seed("locations", id="loc-salary", user=USER_ID, name="Salary", type="income", liquid=True)
    pb.seed("locations", id="loc-broker", user=USER_ID, name="Brokerage", type="internal", liquid=False)
    pb.seed("locations", id="loc-expense", user=USER_ID, name="Expense", type="expense", liquid=False)
    pb.seed("budgets", id="bud-invest", user=USER_ID, name="Investments", parent=None)
    pb.seed("budgets", id="bud-food", user=USER_ID, name="Food", parent=None)


def _lines(pb, entry_id: str):
    return sorted(
        (line for line in pb.collection("journal").store if line["entry"] == entry_id),
        key=lambda line: line["sequence"],
    )


def test_general_entry_supports_same_account_cross_commodity(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    response = api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-02T09:00:00.000Z",
            "source_location": "loc-broker",
            "source_budget": "bud-invest",
            "source_commodity": "c-usd",
            "source_amount": "100",
            "destination_location": "loc-broker",
            "destination_budget": "bud-invest",
            "destination_commodity": "c-btc",
            "destination_amount": "0.001",
        },
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["source_commodity"] == "c-usd"
    assert body["destination_commodity"] == "c-btc"
    assert body["source_amount"] == "100"
    assert body["destination_amount"] == "0.001"

    lines = _lines(pb, body["id"])
    assert Decimal(lines[0]["qty"]) == Decimal(-100) and lines[0]["commodity"] == "c-usd"
    assert Decimal(lines[1]["qty"]) == Decimal("0.001") and lines[1]["commodity"] == "c-btc"


def test_general_entry_rejects_unbalanced_same_commodity(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    response = api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-02T09:00:00.000Z",
            "source_location": "loc-broker",
            "source_budget": "bud-invest",
            "source_commodity": "c-usd",
            "source_amount": "100",
            "destination_location": "loc-expense",
            "destination_budget": "bud-food",
            "destination_commodity": "c-usd",
            "destination_amount": "90",
        },
    )
    assert response.status_code == 400
    assert "balance" in response.json()["detail"]


def test_general_entry_same_commodity_movement(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    response = api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-02T09:00:00.000Z",
            "source_location": "loc-salary",
            "source_budget": "bud-invest",
            "source_commodity": "c-usd",
            "source_amount": "500",
            "destination_location": "loc-broker",
            "destination_budget": "bud-invest",
            "destination_commodity": "c-usd",
            "destination_amount": "500",
        },
    )
    assert response.status_code == 201, response.text
    lines = _lines(pb, response.json()["id"])
    assert all(line["commodity"] == "c-usd" for line in lines)
    assert Decimal(lines[0]["qty"]) == Decimal(-500)
    assert Decimal(lines[1]["qty"]) == Decimal(500)


def test_update_entry_can_change_a_side_commodity(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    created = api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-02T09:00:00.000Z",
            "source_location": "loc-salary",
            "source_budget": "bud-invest",
            "source_amount": "500",
            "destination_location": "loc-broker",
            "destination_budget": "bud-invest",
            "destination_amount": "500",
        },
    ).json()

    updated = api_client.patch(
        f"/api/v1/entries/{created['id']}",
        json={
            "destination_commodity": "c-btc",
            "destination_amount": "0.005",
        },
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["destination_commodity"] == "c-btc"
    assert body["destination_amount"] == "0.005"
    assert body["source_commodity"] == "c-usd"

    lines = _lines(pb, created["id"])
    assert lines[0]["commodity"] == "c-usd"
    assert lines[1]["commodity"] == "c-btc"
