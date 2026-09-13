"""Unit tests for price triangulation, resolution and feed orchestration."""
from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal

import httpx
import pytest

from app.models.domain import Commodity, CommodityKind, PricePoint, PriceSource
from app.services import prices

USD = Commodity(id="c-usd", symbol="USD", name="US Dollar", kind=CommodityKind.CURRENCY, precision=2)
PHP = Commodity(id="c-php", symbol="PHP", name="Philippine Peso", kind=CommodityKind.CURRENCY, precision=2)
EUR = Commodity(id="c-eur", symbol="EUR", name="Euro", kind=CommodityKind.CURRENCY, precision=2)
BTC = Commodity(id="c-btc", symbol="BTC", name="Bitcoin", kind=CommodityKind.CRYPTO, precision=8)
NVDA = Commodity(id="c-nvda", symbol="NVDA", name="Nvidia", kind=CommodityKind.STOCK, precision=6)


def _dt(day: int) -> datetime:
    return datetime(2026, 1, day, tzinfo=UTC)


PRICE_DP = Decimal("0.00000001")


def _q(value: Decimal | None) -> Decimal | None:
    """Quantize to storage precision (``format_price`` uses 8 dp)."""
    return None if value is None else value.quantize(PRICE_DP)


# --------------------------------------------------------------------------- #
# usd_value / price_in_base
# --------------------------------------------------------------------------- #
def test_usd_value_for_pivot_currency_and_crypto() -> None:
    fx = {"PHP": Decimal(56), "EUR": Decimal("0.9")}
    crypto = {"BTC": Decimal(60000)}
    assert prices.usd_value("USD", CommodityKind.CURRENCY, fx, crypto) == Decimal(1)
    assert prices.usd_value("PHP", CommodityKind.CURRENCY, fx, crypto) == Decimal(1) / Decimal(56)
    assert prices.usd_value("EUR", CommodityKind.CURRENCY, fx, crypto) == Decimal(1) / Decimal("0.9")
    assert prices.usd_value("BTC", CommodityKind.CRYPTO, fx, crypto) == Decimal(60000)
    assert prices.usd_value("GBP", CommodityKind.CURRENCY, fx, crypto) is None
    assert prices.usd_value("NVDA", CommodityKind.STOCK, fx, crypto) is None


def test_price_in_base_against_usd_and_foreign_base() -> None:
    fx = {"PHP": Decimal(56), "EUR": Decimal("0.9")}
    crypto = {"BTC": Decimal(60000)}
    # USD base: identity and direct rates.
    assert prices.price_in_base(USD, USD, fx, crypto) == Decimal(1)
    assert prices.price_in_base(PHP, USD, fx, crypto) == Decimal(1) / Decimal(56)
    assert prices.price_in_base(BTC, USD, fx, crypto) == Decimal(60000)
    # PHP base (triangulated through USD).
    assert _q(prices.price_in_base(USD, PHP, fx, crypto)) == Decimal(56)
    assert _q(prices.price_in_base(BTC, PHP, fx, crypto)) == Decimal(3360000)
    assert _q(prices.price_in_base(EUR, PHP, fx, crypto)) == _q(Decimal(56) / Decimal("0.9"))
    # A commodity with no feed cannot be valued.
    assert prices.price_in_base(NVDA, PHP, fx, crypto) is None


# --------------------------------------------------------------------------- #
# resolve_price
# --------------------------------------------------------------------------- #
def test_resolve_price_prefers_latest_then_manual() -> None:
    points = [
        PricePoint("c", _dt(1), Decimal(10), PriceSource.FRANKFURTER),
        PricePoint("c", _dt(3), Decimal(30), PriceSource.FRANKFURTER),
        PricePoint("c", _dt(3), Decimal(99), PriceSource.MANUAL),
    ]
    assert prices.resolve_price(points, _dt(2)).price == Decimal(10)  # type: ignore[union-attr]
    assert prices.resolve_price(points, _dt(3)).price == Decimal(99)  # type: ignore[union-attr]
    assert prices.resolve_price(points, _dt(9)).source == PriceSource.MANUAL
    assert prices.resolve_price(points, datetime(2025, 12, 31, tzinfo=UTC)) is None
    assert prices.resolve_price([], _dt(1)) is None


# --------------------------------------------------------------------------- #
# build_quotes
# --------------------------------------------------------------------------- #
def test_build_quotes_triangulates_and_skips(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake_fx(_client: object) -> dict[str, Decimal]:
        return {"PHP": Decimal(56), "EUR": Decimal("0.9")}

    monkeypatch.setattr(
        prices, "FX_PROVIDERS", (("open_er_api", fake_fx, PriceSource.OPEN_ER_API),)
    )
    monkeypatch.setattr(
        prices,
        "fetch_coingecko_usd_prices",
        lambda _client, _symbols: {"BTC": Decimal(60000)},
    )

    batch = prices.build_quotes(
        [USD, PHP, EUR, BTC, NVDA], "PHP", None, object(), datetime(2026, 1, 5, tzinfo=UTC)
    )
    by_symbol = {quote.commodity_id: quote for quote in batch.quotes}
    assert set(by_symbol) == {"c-usd", "c-eur", "c-btc"}
    assert _q(by_symbol["c-usd"].price) == Decimal(56)
    assert _q(by_symbol["c-btc"].price) == Decimal(3360000)
    assert by_symbol["c-btc"].source == PriceSource.COINGECKO
    # The base itself and the feed-less stock are skipped.
    assert batch.skipped == 2
    assert batch.errors == []


def test_build_quotes_records_provider_failures(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(_client: object) -> dict[str, Decimal]:
        raise RuntimeError("feed down")

    monkeypatch.setattr(prices, "FX_PROVIDERS", (("open_er_api", boom, PriceSource.OPEN_ER_API),))
    monkeypatch.setattr(prices, "fetch_coingecko_usd_prices", lambda _c, _s: {})

    batch = prices.build_quotes([USD, PHP], "USD", None, object(), datetime(2026, 1, 5, tzinfo=UTC))
    assert any("open_er_api" in error for error in batch.errors)
    assert any("no FX rates" in error for error in batch.errors)


def test_build_quotes_requires_a_known_base(monkeypatch: pytest.MonkeyPatch) -> None:
    batch = prices.build_quotes([USD], "GBP", None, object(), datetime(2026, 1, 5, tzinfo=UTC))
    assert batch.quotes == []
    assert batch.errors and "GBP" in batch.errors[0]


# --------------------------------------------------------------------------- #
# Providers (parsing locked with a mock transport)
# --------------------------------------------------------------------------- #
def _client(handler: Callable[[httpx.Request], httpx.Response]) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_fetch_open_er_api_parses_rates() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "open.er-api.com"
        return httpx.Response(200, json={"result": "success", "rates": {"PHP": 56, "EUR": 0.9}})

    rates = prices.fetch_open_er_api_usd_rates(_client(handler))
    assert rates == {"PHP": Decimal(56), "EUR": Decimal("0.9")}


def test_fetch_open_er_api_raises_on_error_payload() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"result": "error", "error-type": "unsupported-code"})

    with pytest.raises(ValueError):
        prices.fetch_open_er_api_usd_rates(_client(handler))


def test_fetch_frankfurter_uses_v1_endpoint_and_parses() -> None:
    seen: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        return httpx.Response(200, json={"base": "USD", "rates": {"EUR": 0.9, "JPY": 154.2}})

    rates = prices.fetch_frankfurter_usd_rates(_client(handler))
    assert rates == {"EUR": Decimal("0.9"), "JPY": Decimal("154.2")}
    assert "api.frankfurter.dev/v1" in seen["url"]


def test_fetch_coingecko_parses_and_ignores_unmapped_symbols() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"bitcoin": {"usd": 60000}, "ethereum": {"usd": 3000}})

    result = prices.fetch_coingecko_usd_prices(_client(handler), ["BTC", "ETH", "NOPE"])
    assert result == {"BTC": Decimal(60000), "ETH": Decimal(3000)}
