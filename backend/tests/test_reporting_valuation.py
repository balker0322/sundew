"""Commodity-aware reporting: dated valuation and revalued net-worth series."""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

from fastapi.testclient import TestClient

from app.models.domain import (
    LedgerPosting,
    Location,
    LocationType,
    PricePoint,
    PriceSource,
)
from app.services.calculation import compute_valued_networth_series
from app.services.valuation import PriceBook
from tests.fakes import USER_ID


def _point(commodity: str, when: str, price: str) -> PricePoint:
    return PricePoint(
        commodity_id=commodity,
        date=datetime.fromisoformat(when).replace(tzinfo=UTC),
        price=Decimal(price),
        source=PriceSource.MANUAL,
    )


def _book() -> PriceBook:
    return PriceBook(
        base_symbol="USD",
        symbol_of={"c-php": "PHP", "c-btc": "BTC"},
        points_by_commodity={
            "c-php": [_point("c-php", "2026-01-01", "0.02")],
            "c-btc": [_point("c-btc", "2026-01-31", "100"), _point("c-btc", "2026-02-28", "200")],
        },
    )


def test_price_book_values_at_a_point_in_time() -> None:
    book = _book()
    target = datetime(2026, 3, 1, tzinfo=UTC)
    assert book.value(None, Decimal(5), target) == ("USD", Decimal(1), Decimal(5))
    symbol, price, value = book.value("c-php", Decimal(1000), target)
    assert (symbol, price, value) == ("PHP", Decimal("0.02"), Decimal(20))

    # BTC is valued with the latest price known by the target date...
    assert book.value("c-btc", Decimal("0.5"), datetime(2026, 2, 1, tzinfo=UTC))[2] == Decimal(50)
    assert book.value("c-btc", Decimal("0.5"), datetime(2026, 2, 28, tzinfo=UTC))[2] == Decimal(100)
    # ...and falls back to the earliest price when the target predates them all.
    assert book.value("c-btc", Decimal(1), datetime(2026, 1, 1, tzinfo=UTC))[2] == Decimal(100)


def _location(location_id: str, name: str, liquid: bool) -> Location:
    return Location(id=location_id, name=name, location_type=LocationType.INTERNAL, liquid=liquid)


def _posting(entry: str, when: str, location: str, commodity: str | None, qty: str) -> LedgerPosting:
    return LedgerPosting(
        id=f"{entry}-{location}-{commodity}",
        entry_id=entry,
        transaction_date=datetime.fromisoformat(when).replace(tzinfo=UTC),
        location_id=location,
        budget_id="bud",
        commodity=commodity,
        qty=Decimal(qty),
    )


def test_valued_networth_series_revalues_holdings_each_month() -> None:
    locations = [_location("cash", "Cash", True), _location("broker", "Broker", False)]
    postings = [
        _posting("salary", "2026-01-10", "cash", None, "1000"),
        _posting("buy", "2026-01-15", "cash", None, "-100"),
        _posting("buy", "2026-01-15", "broker", "c-btc", "0.5"),
        _posting("feb-spend", "2026-02-10", "cash", None, "-10"),
    ]
    report = compute_valued_networth_series(postings, locations, _book())
    points = {point.period: point for point in report.points}

    assert points["2026-01"].net_worth == Decimal("950.00")  # 900 cash + 0.5*100
    assert points["2026-02"].net_worth == Decimal("990.00")  # 890 cash + 0.5*200
    assert points["2026-02"].available == Decimal("890.00")  # only the liquid cash


def _seed_env(pb) -> None:
    pb.seed("commodities", id="c-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2)
    pb.seed("commodities", id="c-php", user=USER_ID, symbol="PHP", name="Philippine Peso", kind="currency", precision=2)
    pb.seed("commodities", id="c-btc", user=USER_ID, symbol="BTC", name="Bitcoin", kind="crypto", precision=8)
    pb.seed("users", id=USER_ID, email="owner@example.com", base_currency="USD")
    pb.seed("locations", id="loc-cash", user=USER_ID, name="Cash", type="internal", liquid=True)
    pb.seed("locations", id="loc-expense", user=USER_ID, name="Expense", type="expense", liquid=False)
    pb.seed("budgets", id="bud-food", user=USER_ID, name="Food", parent=None)
    pb.seed(
        "prices",
        user=USER_ID,
        commodity="c-php",
        date="2026-01-01 00:00:00.000Z",
        price="0.02",
        source="manual",
        as_of="2026-01-01 00:00:00.000Z",
    )


def test_flows_are_valued_at_the_transaction_date(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    created = api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-02-01T09:00:00.000Z",
            "source_location": "loc-cash",
            "source_budget": "bud-food",
            "source_commodity": "c-php",
            "source_amount": "1000",
            "destination_location": "loc-expense",
            "destination_budget": "bud-food",
            "destination_commodity": "c-php",
            "destination_amount": "1000",
            "description": "market",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["base_amount"] == "20.00"

    listed = next(tx for tx in api_client.get("/api/v1/entries").json() if tx["id"] == created.json()["id"])
    assert listed["base_amount"] == "20.00"

    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["total_expense"] == "20.00"


def test_unpriced_movements_are_excluded_from_totals(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    api_client.post(
        "/api/v1/entries",
        json={
            "transaction_date": "2026-02-01T09:00:00.000Z",
            "source_location": "loc-cash",
            "source_budget": "bud-food",
            "source_commodity": "c-btc",
            "source_amount": "1",
            "destination_location": "loc-expense",
            "destination_budget": "bud-food",
            "destination_commodity": "c-btc",
            "destination_amount": "1",
        },
    )

    overview = api_client.get("/api/v1/analytics/overview").json()
    assert overview["total_expense"] == "0.00"


def test_price_book_handles_unsorted_history_and_manual_override() -> None:
    points = [
        _point("c-btc", "2026-02-01", "200"),
        PricePoint(
            commodity_id="c-btc",
            date=datetime(2026, 1, 15, tzinfo=UTC),
            price=Decimal(999),
            source=PriceSource.MANUAL,
        ),
        _point("c-btc", "2026-01-15", "100"),
        _point("c-btc", "2025-12-01", "50"),
    ]
    book = PriceBook("USD", {"c-btc": "BTC"}, {"c-btc": points})
    # No point at or before the target: falls back to the earliest known price.
    assert book.value("c-btc", Decimal(1), datetime(2025, 11, 1, tzinfo=UTC))[1] == Decimal(50)
    # Latest point before the target wins.
    assert book.value("c-btc", Decimal(1), datetime(2026, 1, 1, tzinfo=UTC))[1] == Decimal(50)
    # Same calendar day follows the same stable latest/manual ordering as before.
    assert book.value("c-btc", Decimal(1), datetime(2026, 1, 20, tzinfo=UTC))[1] == Decimal(100)
    assert book.value("c-btc", Decimal(1), datetime(2026, 2, 10, tzinfo=UTC))[1] == Decimal(200)


def test_dashboard_endpoint_returns_ledger_and_charts_together(api_client: TestClient, pb) -> None:
    _seed_env(pb)
    response = api_client.get("/api/v1/analytics/dashboard")
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {
        "overview",
        "cashflow_series",
        "networth_series",
        "entries",
        "locations",
        "budgets",
    }
    assert body["overview"]["entry_count"] == 0
    assert body["cashflow_series"]["buckets"] == []
    assert body["networth_series"]["points"] == []
    assert body["locations"][0]["id"] == "loc-cash"
    assert body["budgets"][0]["id"] == "bud-food"
