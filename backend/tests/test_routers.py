"""API-level tests exercising the FastAPI routers through the HTTP layer."""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.models.domain import PriceSource
from app.models.schemas import RegistrationRequest
from app.routers.auth import register
from app.services import prices as price_feeds
from tests.fakes import OTHER_USER_ID, USER_ID, seed_transaction


@pytest.fixture
def unauth_client() -> TestClient:
    return TestClient(app)


# --------------------------------------------------------------------------- #
# Authentication guard
# --------------------------------------------------------------------------- #
def test_endpoints_require_authentication(unauth_client: TestClient) -> None:
    for path in [
        "/api/v1/locations",
        "/api/v1/budgets",
        "/api/v1/entries",
        "/api/v1/commodities",
        "/api/v1/prices",
        "/api/v1/trades",
        "/api/v1/analytics/overview",
        "/api/v1/analytics/holdings",
        "/api/v1/analytics/cashflow/series",
        "/api/v1/analytics/networth/series",
    ]:
        response = unauth_client.get(path)
        assert response.status_code == 401, path


def test_health_is_public(unauth_client: TestClient) -> None:
    response = unauth_client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_me_requires_token(unauth_client: TestClient) -> None:
    assert unauth_client.get("/api/v1/auth/me").status_code == 401


# --------------------------------------------------------------------------- #
# Commodities
# --------------------------------------------------------------------------- #
def test_account_commodities_are_listed(api_client: TestClient, pb) -> None:
    pb.seed("commodities", id="com-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2, source="open_er_api", ref="USD")
    pb.seed("commodities", id="com-btc", user=USER_ID, symbol="BTC", name="Bitcoin", kind="crypto", precision=8, source="coingecko", ref="bitcoin")
    # Another user's commodity must never surface.
    pb.seed("commodities", id="com-foreign", user=OTHER_USER_ID, symbol="ETH", name="Ether", kind="crypto", precision=8)

    response = api_client.get("/api/v1/commodities")
    assert response.status_code == 200
    body = response.json()
    assert [entry["symbol"] for entry in body] == ["BTC", "USD"]  # ordered by symbol
    assert body[0]["kind"] == "crypto"
    assert body[0]["source"] == "coingecko"
    assert body[0]["ref"] == "bitcoin"
    assert body[1]["name"] == "US Dollar"


def test_account_commodities_is_empty_by_default(api_client: TestClient) -> None:
    assert api_client.get("/api/v1/commodities").json() == []


def test_commodity_search_delegates_to_the_source(
    api_client: TestClient, pb, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext

    from app.models.domain import CommodityCandidate, CommodityKind
    from app.services import prices as price_feeds

    monkeypatch.setattr(price_feeds, "default_client", lambda: nullcontext(object()))
    monkeypatch.setattr(
        price_feeds,
        "discover_commodities",
        lambda _client, _source, _query, _api_key=None: [
            CommodityCandidate(
                symbol="BTC",
                name="Bitcoin",
                kind=CommodityKind.CRYPTO,
                precision=8,
                source=PriceSource.COINGECKO,
                ref="bitcoin",
            )
        ],
    )

    response = api_client.get("/api/v1/commodities/search", params={"source": "coingecko", "q": "btc"})
    assert response.status_code == 200
    body = response.json()
    assert body == [
        {
            "symbol": "BTC",
            "name": "Bitcoin",
            "kind": "crypto",
            "precision": 8,
            "source": "coingecko",
            "ref": "bitcoin",
        }
    ]


def test_commodity_search_without_a_source_searches_all(
    api_client: TestClient, pb, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext

    from app.models.domain import CommodityCandidate, CommodityKind
    from app.services import prices as price_feeds

    monkeypatch.setattr(price_feeds, "default_client", lambda: nullcontext(object()))
    monkeypatch.setattr(
        price_feeds,
        "discover_all",
        lambda _client, _query, _api_key=None: [
            CommodityCandidate(
                symbol="USD",
                name="US Dollar",
                kind=CommodityKind.CURRENCY,
                precision=2,
                source=PriceSource.OPEN_ER_API,
                ref="USD",
            ),
            CommodityCandidate(
                symbol="AAPL",
                name="Apple Inc.",
                kind=CommodityKind.STOCK,
                precision=2,
                source=PriceSource.NASDAQ,
                ref="AAPL",
            ),
        ],
    )

    response = api_client.get("/api/v1/commodities/search", params={"q": "ap"})
    assert response.status_code == 200
    assert [item["symbol"] for item in response.json()] == ["USD", "AAPL"]


def test_add_and_remove_a_commodity(api_client: TestClient, pb) -> None:
    created = api_client.post(
        "/api/v1/commodities",
        json={
            "symbol": "btc",
            "name": "Bitcoin",
            "kind": "crypto",
            "precision": 8,
            "source": "coingecko",
            "ref": "bitcoin",
        },
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["symbol"] == "BTC"  # normalised
    assert body["source"] == "coingecko"
    assert body["ref"] == "bitcoin"

    # Adding the same symbol again is idempotent.
    again = api_client.post(
        "/api/v1/commodities",
        json={"symbol": "BTC", "name": "Bitcoin", "kind": "crypto", "precision": 8},
    )
    assert again.status_code == 201
    assert again.json()["id"] == body["id"]
    assert len(api_client.get("/api/v1/commodities").json()) == 1

    removed = api_client.delete(f"/api/v1/commodities/{body['id']}")
    assert removed.status_code == 204
    assert api_client.get("/api/v1/commodities").json() == []


def test_remove_commodity_rules(api_client: TestClient, pb) -> None:
    pb.seed("commodities", id="c-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2)
    pb.seed("commodities", id="c-btc", user=USER_ID, symbol="BTC", name="Bitcoin", kind="crypto", precision=8)
    pb.seed("commodities", id="c-ada", user=USER_ID, symbol="ADA", name="Cardano", kind="crypto", precision=8)
    pb.seed("users", id=USER_ID, email="owner@example.com", base_commodity="c-usd")
    # BTC has only stored prices (no entries): removable, prices go with it.
    pb.seed("prices", id="p-1", user=USER_ID, commodity="c-btc", date="2026-01-01 00:00:00.000Z", price="60000", source="manual", as_of="2026-01-01 00:00:00.000Z")
    # ADA is referenced by an entry: protected.
    pb.seed("entries", id="e-1", user=USER_ID, date="2026-01-01 00:00:00.000Z", note=None)
    pb.seed("journal", id="j-1", user=USER_ID, entry="e-1", location="loc-x", budget="bud-x", commodity="c-ada", qty="1", sequence=1)

    # The base currency can never be removed.
    assert api_client.delete("/api/v1/commodities/c-usd").status_code == 400
    # A commodity used by entries is protected.
    blocked = api_client.delete("/api/v1/commodities/c-ada")
    assert blocked.status_code == 400
    assert "entries" in blocked.json()["detail"]
    # A commodity with only stored prices is removed, taking its prices with it.
    assert api_client.delete("/api/v1/commodities/c-btc").status_code == 204
    assert [c["symbol"] for c in api_client.get("/api/v1/commodities").json()] == ["ADA", "USD"]
    assert pb.collection("prices").get_full_list() == []


# --------------------------------------------------------------------------- #
# Prices
# --------------------------------------------------------------------------- #
def _seed_price_catalogue(pb) -> None:
    pb.seed("commodities", id="c-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2, source="open_er_api", ref="USD")
    pb.seed("commodities", id="c-php", user=USER_ID, symbol="PHP", name="Philippine Peso", kind="currency", precision=2, source="open_er_api", ref="PHP")
    pb.seed("users", id=USER_ID, email="owner@example.com", base_currency="PHP", base_commodity="c-php")


def _fake_fx(_client: object) -> dict[str, Decimal]:
    return {"PHP": Decimal(56)}


def test_commodity_price_refresh_stores_a_single_quote(
    api_client: TestClient, pb, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_price_catalogue(pb)
    monkeypatch.setattr(
        price_feeds, "FX_PROVIDERS", (("open_er_api", _fake_fx, PriceSource.OPEN_ER_API),)
    )

    response = api_client.post("/api/v1/commodities/c-usd/refresh")
    assert response.status_code == 200
    body = response.json()
    assert body["updated"] is True
    assert body["errors"] == []
    assert body["commodity"]["symbol"] == "USD"
    assert body["commodity"]["price"] == "56"  # 1 USD priced in PHP
    assert body["commodity"]["source"] == "open_er_api"  # the commodity's feed
    assert body["commodity"]["price_source"] == "open_er_api"  # where the quote came from
    assert body["commodity"]["as_of"] is not None

    listed = api_client.get("/api/v1/prices").json()
    assert len(listed) == 1
    assert listed[0]["symbol"] == "USD"
    assert listed[0]["price"] == "56"

    # Only the requested commodity is stored, never the whole rate table.
    assert all(entry["symbol"] == "USD" for entry in listed)


def test_commodity_price_refresh_all_stores_every_quote(
    api_client: TestClient, pb, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_price_catalogue(pb)
    monkeypatch.setattr(
        price_feeds, "FX_PROVIDERS", (("open_er_api", _fake_fx, PriceSource.OPEN_ER_API),)
    )

    response = api_client.post("/api/v1/commodities/refresh")
    assert response.status_code == 200
    body = response.json()
    assert body["updated"] == 1  # USD priced in PHP; the base itself is skipped
    assert body["skipped"] == 1
    assert body["errors"] == []

    listed = {entry["symbol"]: entry["price"] for entry in api_client.get("/api/v1/prices").json()}
    assert listed == {"USD": "56"}


def test_commodities_overview_reports_last_known_price(
    api_client: TestClient, pb, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_price_catalogue(pb)
    monkeypatch.setattr(
        price_feeds, "FX_PROVIDERS", (("open_er_api", _fake_fx, PriceSource.OPEN_ER_API),)
    )

    rows = api_client.get("/api/v1/commodities/overview").json()
    assert [row["symbol"] for row in rows] == ["PHP", "USD"]
    assert {row["symbol"]: row["price"] for row in rows} == {"PHP": None, "USD": None}

    api_client.post("/api/v1/commodities/c-usd/refresh")

    rows = api_client.get("/api/v1/commodities/overview").json()
    by_symbol = {row["symbol"]: row for row in rows}
    assert by_symbol["USD"]["price"] == "56"
    assert by_symbol["USD"]["price_source"] == "open_er_api"
    assert by_symbol["USD"]["source"] == "open_er_api"


def test_commodity_price_refresh_rejects_a_feedless_kind(api_client: TestClient, pb) -> None:
    pb.seed("commodities", id="c-gold", user=USER_ID, symbol="XAU", name="Gold", kind="other", precision=2)

    response = api_client.post("/api/v1/commodities/c-gold/refresh")
    assert response.status_code == 400
    assert "other" in response.json()["detail"]


def test_commodity_price_refresh_values_a_stock(
    api_client: TestClient, pb, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_price_catalogue(pb)
    pb.seed("commodities", id="c-aapl", user=USER_ID, symbol="AAPL", name="Apple Inc.", kind="stock", precision=2, source="nasdaq", ref="AAPL")
    monkeypatch.setattr(
        price_feeds, "FX_PROVIDERS", (("open_er_api", _fake_fx, PriceSource.OPEN_ER_API),)
    )
    monkeypatch.setattr(
        price_feeds,
        "fetch_stock_usd_prices",
        lambda _client, _symbols: ({"AAPL": (Decimal(200), PriceSource.YAHOO)}, []),
    )

    response = api_client.post("/api/v1/commodities/c-aapl/refresh")
    assert response.status_code == 200
    body = response.json()
    assert body["updated"] is True
    assert body["commodity"]["source"] == "nasdaq"  # the commodity's declared feed
    assert body["commodity"]["price_source"] == "yahoo"  # who actually answered
    assert body["commodity"]["price"] == "11200"  # 200 USD in PHP at 56


def test_manual_price_overrides_feed(
    api_client: TestClient, pb, monkeypatch: pytest.MonkeyPatch
) -> None:
    _seed_price_catalogue(pb)
    monkeypatch.setattr(
        price_feeds, "FX_PROVIDERS", (("open_er_api", _fake_fx, PriceSource.OPEN_ER_API),)
    )
    today = datetime.now(UTC).isoformat()

    manual = api_client.put(
        "/api/v1/prices/manual", json={"commodity": "c-usd", "date": today, "price": "60"}
    )
    assert manual.status_code == 200
    assert manual.json()["source"] == "manual"
    assert manual.json()["price"] == "60"

    # A feed refresh the same day must not clobber the manual value.
    refresh = api_client.post("/api/v1/commodities/c-usd/refresh").json()
    assert refresh["updated"] is False

    latest = {entry["symbol"]: entry for entry in api_client.get("/api/v1/prices/latest").json()}
    assert latest["USD"]["price"] == "60"
    assert latest["USD"]["source"] == "manual"


def test_manual_price_rejects_unknown_commodity(api_client: TestClient, pb) -> None:
    _seed_price_catalogue(pb)
    today = datetime.now(UTC).isoformat()
    response = api_client.put(
        "/api/v1/prices/manual", json={"commodity": "nope", "date": today, "price": "1"}
    )
    assert response.status_code == 400


def test_manual_price_must_be_positive(api_client: TestClient, pb) -> None:
    _seed_price_catalogue(pb)
    today = datetime.now(UTC).isoformat()
    response = api_client.put(
        "/api/v1/prices/manual", json={"commodity": "c-usd", "date": today, "price": "0"}
    )
    assert response.status_code == 422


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
    assert location["type"] == "internal"
    assert location["liquid"] is True

    # The foreign tenant's location seeded in the fixture must not be listed.
    listed = api_client.get("/api/v1/locations").json()
    names = [item["name"] for item in listed]
    assert "Savings" in names
    assert "Other Bank" not in names

    # Retyping a location to "system" takes it off the tracked books.
    patched = api_client.patch(f"/api/v1/locations/{location['id']}", json={"type": "system"})
    assert patched.status_code == 200
    assert patched.json()["type"] == "system"

    assert api_client.delete(f"/api/v1/locations/{location['id']}").status_code == 204
    assert api_client.get(f"/api/v1/locations/{location['id']}").status_code == 404


def test_create_location_validation(api_client: TestClient) -> None:
    assert api_client.post("/api/v1/locations", json={"name": "", "type": "internal"}).status_code == 422
    assert api_client.post("/api/v1/locations", json={"name": "X", "type": "vault"}).status_code == 422


def test_create_location_and_budget_clean_names(api_client: TestClient, seeded_pb) -> None:
    location = api_client.post(
        "/api/v1/locations", json={"name": "  Savings   !!  ", "type": "internal"}
    )
    assert location.status_code == 201
    assert location.json()["name"] == "Savings"

    budget = api_client.post("/api/v1/budgets", json={"name": "  Weekly   Budget  "})
    assert budget.status_code == 201
    assert budget.json()["name"] == "Weekly Budget"

    # Renaming also goes through the cleaner.
    renamed = api_client.patch(f"/api/v1/locations/{location.json()['id']}", json={"name": "  Savings Account  "})
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Savings Account"


def test_name_that_cleans_to_empty_is_rejected_via_api(api_client: TestClient) -> None:
    assert api_client.post("/api/v1/locations", json={"name": "!!!", "type": "internal"}).status_code == 422
    assert api_client.post("/api/v1/budgets", json={"name": "   "}).status_code == 422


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
def test_empty_ledger_overview_returns_zeroes(api_client: TestClient) -> None:
    """A fresh account (no locations, budgets or transactions) must not 500."""
    overview = api_client.get("/api/v1/analytics/overview")
    assert overview.status_code == 200
    data = overview.json()
    assert data["entry_count"] == 0
    assert data["tracked_total"] == "0.00"
    assert data["hidden_total"] == "0.00"
    assert data["total_income"] == "0.00"
    assert data["total_expense"] == "0.00"
    assert data["net_worth"] == "0.00"
    assert data["available"] == "0.00"
    assert data["illiquid"] == "0.00"
    assert data["assets"] == "0.00"
    assert data["liabilities"] == "0.00"
    assert data["net"] == "0.00"
    assert data["savings_rate"] == "0.00"
    assert data["cells"] == []
    assert data["budgets"] == []


def test_full_double_entry_flow_and_analytics(api_client: TestClient, seeded_pb, seeded_user: dict[str, str]) -> None:
    nodes = seeded_user
    income = api_client.post(
        "/api/v1/entries",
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
        "/api/v1/entries",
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

    ledger = api_client.get("/api/v1/entries").json()
    assert len(ledger) == 2
    assert [tx["description"] for tx in ledger] == ["groceries", None]  # newest date first

    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["entry_count"] == 2
    assert overview["tracked_total"] == "700.00"
    assert overview["hidden_total"] == "-700.00"
    assert overview["books_balanced"] is True
    assert overview["total_income"] == "1000.00"
    assert overview["total_expense"] == "300.00"
    assert {entry["name"] for entry in overview["budgets"]} == {"Available", "Food"}
    by_name = {entry["name"]: entry["total"] for entry in overview["budgets"]}
    assert by_name["Available"] == "1000.00"
    assert by_name["Food"] == "-300.00"

    tracked_cells = [cell for cell in overview["cells"] if cell["tracked"]]
    checking = {cell["budget_name"]: cell["amount"] for cell in tracked_cells if cell["location_name"] == "Checking"}
    assert checking == {"Available": "1000.00", "Food": "-300.00"}
    assert {cell["location_name"] for cell in overview["cells"]} == {"Salary", "Shops", "Checking"}

    balances = api_client.get("/api/v1/analytics/balances").json()
    assert balances["tracked_total"] == "700.00"
    assert balances["books_balanced"] is True

    cash_flow = api_client.get("/api/v1/analytics/cashflow").json()
    assert cash_flow["total_income"] == "1000.00"
    assert cash_flow["total_expense"] == "300.00"


def test_transaction_validation_via_api(api_client: TestClient, seeded_pb, seeded_user: dict[str, str]) -> None:
    nodes = seeded_user
    response = api_client.post(
        "/api/v1/entries",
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
        "/api/v1/entries",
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
    assert overview["tracked_total"] == "-100.00"


def test_zero_amount_transaction_is_rejected(api_client: TestClient, seeded_pb, seeded_user: dict[str, str]) -> None:
    nodes = seeded_user
    response = api_client.post(
        "/api/v1/entries",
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
    assert api_client.delete("/api/v1/entries/tx-1").status_code == 204
    assert api_client.get("/api/v1/entries/tx-1").status_code == 404
    assert api_client.get("/api/v1/entries").json() == []


def test_foreign_user_data_never_surfaces(api_client: TestClient, pb) -> None:
    pb.seed("locations", id="their-loc", user=OTHER_USER_ID, name="Theirs", type="internal")
    response = api_client.get("/api/v1/locations")
    assert response.json() == []


def test_budget_type_no_longer_supports_include_exclude(api_client: TestClient) -> None:
    # "is_active" / "hidden" on budgets is gone: budgets are always included,
    # and the field is simply ignored if a legacy client still sends it.
    created = api_client.post("/api/v1/budgets", json={"name": "Retired", "is_active": False})
    assert created.status_code == 201
    assert "is_active" not in created.json()
    assert created.json()["name"] == "Retired"

    listed = api_client.get("/api/v1/budgets").json()
    assert [entry["name"] for entry in listed] == ["Retired"]


def test_system_location_keeps_money_off_books_via_api(
    api_client: TestClient, seeded_pb, seeded_user: dict[str, str]
) -> None:
    nodes = seeded_user
    system = api_client.post(
        "/api/v1/locations", json={"name": "Reconciler", "type": "system"}
    ).json()

    income = api_client.post(
        "/api/v1/entries",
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

    # A forced "adjustment": park 300 out of the tracked economy.
    parked = api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-02T09:00:00.000Z",
            "amount": "300.00",
            "source_location": nodes["checking"],
            "source_budget": nodes["available"],
            "destination_location": system["id"],
            "destination_budget": nodes["available"],
        },
    )
    assert parked.status_code == 201

    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["tracked_total"] == "700.00"
    assert overview["hidden_total"] == "-700.00"
    assert overview["books_balanced"] is True
    assert overview["total_income"] == "1000.00"  # adjustments are not income
    assert overview["total_expense"] == "0.00"


def test_illiquid_internal_location_counts_toward_net_worth_but_not_available(
    api_client: TestClient, seeded_pb, seeded_user: dict[str, str]
) -> None:
    nodes = seeded_user
    locked = api_client.post(
        "/api/v1/locations", json={"name": "Time deposit", "type": "internal", "liquid": False}
    ).json()
    assert locked["liquid"] is False

    # Non-internal locations ignore the flag entirely.
    system = api_client.post(
        "/api/v1/locations", json={"name": "Reconciler", "type": "system", "liquid": False}
    ).json()
    assert system["liquid"] is True

    api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-01T09:00:00.000Z",
            "amount": "1000.00",
            "source_location": nodes["salary"],
            "source_budget": nodes["available"],
            "destination_location": nodes["checking"],
            "destination_budget": nodes["available"],
        },
    )
    park = api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-02T09:00:00.000Z",
            "amount": "400.00",
            "source_location": nodes["checking"],
            "source_budget": nodes["available"],
            "destination_location": locked["id"],
            "destination_budget": nodes["available"],
        },
    )
    assert park.status_code == 201

    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["net_worth"] == "1000.00"  # 600 liquid + 400 locked
    assert overview["available"] == "600.00"
    assert overview["illiquid"] == "400.00"
    assert overview["assets"] == "1000.00"
    assert overview["liabilities"] == "0.00"
    assert overview["tracked_total"] == "1000.00"


def test_analytics_series_endpoints_and_derived_metrics(
    api_client: TestClient, pb, seeded_pb, seeded_user: dict[str, str]
) -> None:
    nodes = seeded_user
    seed_transaction(
        pb,
        "tx-jan-in",
        "1000.00",
        nodes["salary"],
        nodes["checking"],
        transaction_date="2026-01-10 09:00:00.000Z",
        source_budget=nodes["available"],
        destination_budget=nodes["available"],
    )
    seed_transaction(
        pb,
        "tx-jan-out",
        "200.00",
        nodes["checking"],
        nodes["shops"],
        transaction_date="2026-01-20 09:00:00.000Z",
        source_budget=nodes["food"],
        destination_budget=nodes["food"],
    )
    seed_transaction(
        pb,
        "tx-mar-in",
        "500.00",
        nodes["salary"],
        nodes["checking"],
        transaction_date="2026-03-05 09:00:00.000Z",
        source_budget=nodes["available"],
        destination_budget=nodes["available"],
    )

    cashflow = api_client.get("/api/v1/analytics/cashflow/series").json()
    assert [bucket["period"] for bucket in cashflow["buckets"]] == ["2026-01", "2026-02", "2026-03"]
    assert cashflow["buckets"][0] == {
        "period": "2026-01",
        "income": "1000.00",
        "expense": "200.00",
        "net": "800.00",
    }
    assert cashflow["buckets"][1]["income"] == "0.00"  # gap month filled
    assert cashflow["buckets"][2]["income"] == "500.00"

    limited = api_client.get("/api/v1/analytics/cashflow/series?months=1").json()
    assert [bucket["period"] for bucket in limited["buckets"]] == ["2026-03"]

    networth = api_client.get("/api/v1/analytics/networth/series").json()
    assert [point["period"] for point in networth["points"]] == ["2026-01", "2026-02", "2026-03"]
    assert [point["net_worth"] for point in networth["points"]] == ["800.00", "800.00", "1300.00"]
    assert [point["assets"] for point in networth["points"]] == ["800.00", "800.00", "1300.00"]
    assert [point["liabilities"] for point in networth["points"]] == ["0.00", "0.00", "0.00"]
    assert [point["available"] for point in networth["points"]] == ["800.00", "800.00", "1300.00"]
    assert [point["illiquid"] for point in networth["points"]] == ["0.00", "0.00", "0.00"]

    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["net_worth"] == "1300.00"
    assert overview["net"] == "1300.00"
    assert overview["savings_rate"] == "86.67"  # (1500 - 200) / 1500 * 100


def test_force_adjust_slot_via_api(
    api_client: TestClient, seeded_pb, seeded_user: dict[str, str]
) -> None:
    nodes = seeded_user
    system = api_client.post(
        "/api/v1/locations", json={"name": "Reconciler", "type": "system"}
    ).json()
    seeded_pb.seed(
        "users",
        id=USER_ID,
        email="owner@example.com",
        reconcile_location=system["id"],
        reconcile_budget=nodes["available"],
        reconcile_date="2026-09-30 00:00:00.000Z",
    )

    created = api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-09-01T09:00:00.000Z",
            "amount": "1000.00",
            "source_location": nodes["salary"],
            "source_budget": nodes["available"],
            "destination_location": nodes["checking"],
            "destination_budget": nodes["available"],
        },
    )
    assert created.status_code == 201

    adjusted = api_client.post(
        "/api/v1/entries/adjust",
        json={"location": nodes["checking"], "target_amount": "700.00"},
    )
    assert adjusted.status_code == 200
    body = adjusted.json()
    assert body["adjusted"] is True
    assert body["previous"] == "1000"
    assert body["target"] == "700"
    assert body["entry"] is not None
    assert body["entry"]["transaction_date"].startswith("2026-09-30")

    # The reconciler is off-books: tracked balance moves, income does not.
    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["tracked_total"] == "700.00"
    assert overview["total_income"] == "1000.00"
    assert overview["total_expense"] == "0.00"
    assert overview["books_balanced"] is True

    # Re-running at the same target books nothing.
    again = api_client.post(
        "/api/v1/entries/adjust",
        json={"location": nodes["checking"], "target_amount": "700.00"},
    )
    assert again.json()["adjusted"] is False
