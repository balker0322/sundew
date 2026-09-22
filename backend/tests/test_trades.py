"""API tests for commodity trades and the holdings view."""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

from fastapi.testclient import TestClient

from tests.fakes import USER_ID


def _seed_env(pb) -> None:
    pb.seed("commodities", id="c-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2)
    pb.seed("commodities", id="c-nvda", user=USER_ID, symbol="NVDA", name="Nvidia", kind="stock", precision=6)
    pb.seed("users", id=USER_ID, email="owner@example.com", base_currency="USD")
    pb.seed("locations", id="loc-salary", user=USER_ID, name="Salary", type="income", liquid=True)
    pb.seed("locations", id="loc-broker", user=USER_ID, name="Brokerage", type="internal", liquid=False)
    pb.seed("budgets", id="bud-invest", user=USER_ID, name="Investments", parent=None)


def _fund(api_client: TestClient) -> None:
    api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-01T09:00:00.000Z",
            "amount": "1000.00",
            "source_location": "loc-salary",
            "source_budget": "bud-invest",
            "destination_location": "loc-broker",
            "destination_budget": "bud-invest",
        },
    )


def _buy(api_client: TestClient, quantity: str = "2", price: str = "250") -> dict:
    return api_client.post(
        "/api/v1/trades",
        json={
            "date": "2026-09-02T09:00:00.000Z",
            "location": "loc-broker",
            "budget": "bud-invest",
            "commodity": "c-nvda",
            "side": "buy",
            "quantity": quantity,
            "price": price,
        },
    ).json()


def test_create_trade_writes_commodity_and_cash_legs(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    _fund(api_client)
    response = api_client.post(
        "/api/v1/trades",
        json={
            "date": "2026-09-02T09:00:00.000Z",
            "location": "loc-broker",
            "budget": "bud-invest",
            "commodity": "c-nvda",
            "side": "buy",
            "quantity": "2",
            "price": "250",
        },
    )
    assert response.status_code == 201
    body = response.json()
    assert body["symbol"] == "NVDA"
    assert body["base_amount"] == "500.00"
    assert body["side"] == "buy"

    lines = sorted(
        (line for line in pb.collection("journal").store if line["entry"] == body["id"]),
        key=lambda line: line["sequence"],
    )
    assert Decimal(lines[0]["qty"]) == Decimal(-500) and lines[0]["commodity"] == "c-usd"
    assert lines[1]["qty"] == "2" and lines[1]["commodity"] == "c-nvda"

    # Trades are entries too, so they surface in the general entries list with
    # a commodity on each side.
    listed = {tx["id"]: tx for tx in api_client.get("/api/v1/entries").json()}
    assert body["id"] in listed
    assert listed[body["id"]]["source_commodity"] == "c-usd"
    assert listed[body["id"]]["destination_commodity"] == "c-nvda"


def test_trade_holdings_and_valuation(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    _fund(api_client)
    _buy(api_client)

    holdings = api_client.get("/api/v1/analytics/holdings").json()
    nvda = next(item for item in holdings["holdings"] if item["symbol"] == "NVDA")
    assert nvda["value"] is None  # no price stored yet
    assert holdings["net_worth"] == "500.00"  # 1000 funded - 500 cash; NVDA unpriced

    today = datetime.now(UTC).isoformat()
    priced = api_client.put(
        "/api/v1/prices/manual", json={"commodity": "c-nvda", "date": today, "price": "300"}
    )
    assert priced.status_code == 200

    holdings = api_client.get("/api/v1/analytics/holdings").json()
    nvda = next(item for item in holdings["holdings"] if item["symbol"] == "NVDA")
    assert nvda["value"] == "600.00"
    assert holdings["net_worth"] == "1100.00"  # 500 cash + 600 stock
    assert holdings["available"] == "0.00"  # the brokerage is illiquid

    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["net_worth"] == "1100.00"  # overview includes holdings


def test_trade_rejects_base_currency(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    response = api_client.post(
        "/api/v1/trades",
        json={
            "date": "2026-09-02T09:00:00.000Z",
            "location": "loc-broker",
            "budget": "bud-invest",
            "commodity": "c-usd",
            "side": "buy",
            "quantity": "1",
            "price": "1",
        },
    )
    assert response.status_code == 400


def test_trade_requires_an_internal_account(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    response = api_client.post(
        "/api/v1/trades",
        json={
            "date": "2026-09-02T09:00:00.000Z",
            "location": "loc-salary",
            "budget": "bud-invest",
            "commodity": "c-nvda",
            "side": "buy",
            "quantity": "1",
            "price": "1",
        },
    )
    assert response.status_code == 400


def test_list_and_delete_trade(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    created = api_client.post(
        "/api/v1/trades",
        json={
            "date": "2026-09-02T09:00:00.000Z",
            "location": "loc-broker",
            "budget": "bud-invest",
            "commodity": "c-nvda",
            "side": "sell",
            "quantity": "3",
            "price": "200",
        },
    ).json()
    trades = api_client.get("/api/v1/trades").json()
    assert len(trades) == 1
    assert trades[0]["side"] == "sell"
    assert trades[0]["base_amount"] == "600.00"

    assert api_client.delete(f"/api/v1/trades/{created['id']}").status_code == 204
    assert api_client.get("/api/v1/trades").json() == []
    assert pb.collection("journal").store == []
