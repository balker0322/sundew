"""Unit tests for commodity-aware valuation of ledger postings."""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

from app.models.domain import LedgerPosting, Location, LocationType
from app.services.valuation import compute_holdings, resolve_value


def _posting(location: str, commodity: str | None, qty: str) -> LedgerPosting:
    return LedgerPosting(
        id="p",
        entry_id="e",
        transaction_date=datetime(2026, 1, 1, tzinfo=UTC),
        location_id=location,
        budget_id="b",
        commodity=commodity,
        qty=Decimal(qty),
    )


BANK = Location(id="loc-bank", name="Bank", location_type=LocationType.INTERNAL, liquid=True)
BROKER = Location(id="loc-broker", name="Brokerage", location_type=LocationType.INTERNAL, liquid=False)
SYMBOLS = {"c-btc": "BTC", "c-usd": "USD"}
PRICES = {"c-btc": Decimal(60000)}


def test_resolve_value_base_priced_and_unpriced() -> None:
    assert resolve_value(None, Decimal(10), "USD", SYMBOLS, PRICES) == ("USD", Decimal(1), Decimal(10))
    assert resolve_value("c-usd", Decimal(10), "USD", SYMBOLS, PRICES) == ("USD", Decimal(1), Decimal(10))
    symbol, price, value = resolve_value("c-btc", Decimal(2), "USD", SYMBOLS, PRICES)
    assert symbol == "BTC" and price == Decimal(60000) and value == Decimal(120000)
    assert resolve_value("c-eth", Decimal(2), "USD", SYMBOLS, PRICES) == ("c-eth", None, None)


def test_holdings_offsets_inside_an_account_and_values_at_market() -> None:
    postings = [
        _posting("loc-bank", None, "1000"),  # funded cash
        _posting("loc-broker", None, "-500"),  # cash paid for the asset
        _posting("loc-broker", "c-btc", "2"),  # 2 BTC, now worth 120000
    ]
    report = compute_holdings(postings, [BANK, BROKER], "USD", SYMBOLS, PRICES)
    # Bank 1000 + brokerage (-500 + 120000) = 120500.
    assert report.net_worth == Decimal("120500.00")
    assert report.assets == Decimal("120500.00")
    assert report.liabilities == Decimal("0.00")
    # Only the liquid bank contributes to available.
    assert report.available == Decimal("1000.00")
    assert {holding.symbol for holding in report.holdings} == {"USD", "BTC"}


def test_unpriced_holdings_are_surfaced_and_excluded() -> None:
    postings = [
        _posting("loc-bank", None, "500"),
        _posting("loc-broker", "c-btc", "2"),  # no price in the index
    ]
    report = compute_holdings(postings, [BANK, BROKER], "USD", SYMBOLS, {})
    assert [holding.symbol for holding in report.unpriced()] == ["BTC"]
    assert report.net_worth == Decimal("500.00")  # the unpriced BTC is not valued
