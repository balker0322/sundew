"""Unit tests for price triangulation, resolution and feed orchestration."""
from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal

import httpx
import pytest

from app.models.domain import (
    Commodity,
    CommodityCandidate,
    CommodityKind,
    PricePoint,
    PriceSource,
)
from app.services import prices

USD = Commodity(id="c-usd", symbol="USD", name="US Dollar", kind=CommodityKind.CURRENCY, precision=2)
PHP = Commodity(id="c-php", symbol="PHP", name="Philippine Peso", kind=CommodityKind.CURRENCY, precision=2)
EUR = Commodity(id="c-eur", symbol="EUR", name="Euro", kind=CommodityKind.CURRENCY, precision=2)
BTC = Commodity(id="c-btc", symbol="BTC", name="Bitcoin", kind=CommodityKind.CRYPTO, precision=8, ref="bitcoin")
NVDA = Commodity(id="c-nvda", symbol="NVDA", name="Nvidia", kind=CommodityKind.STOCK, precision=6)
AAPL = Commodity(id="c-aapl", symbol="AAPL", name="Apple", kind=CommodityKind.STOCK, precision=2)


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
    assert prices.usd_value("NVDA", CommodityKind.STOCK, fx, crypto, {"NVDA": Decimal(500)}) == Decimal(500)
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
        lambda _client, _ids, _key=None: {"bitcoin": Decimal(60000)},
    )
    # No stock provider returns a price, so the stock stays unpriced.
    monkeypatch.setattr(prices, "fetch_stock_usd_prices", lambda _client, _symbols: ({}, []))

    batch = prices.build_quotes(
        [USD, PHP, EUR, BTC, NVDA], "PHP", None, object(), datetime(2026, 1, 5, tzinfo=UTC)
    )
    by_symbol = {quote.commodity_id: quote for quote in batch.quotes}
    assert set(by_symbol) == {"c-usd", "c-eur", "c-btc"}
    assert _q(by_symbol["c-usd"].price) == Decimal(56)
    assert _q(by_symbol["c-btc"].price) == Decimal(3360000)
    assert by_symbol["c-btc"].source == PriceSource.COINGECKO
    # The base itself and the unpriced stock are skipped.
    assert batch.skipped == 2
    assert batch.errors == []


def test_build_quotes_single_crypto_triangulates_through_a_fiat_base(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A lone crypto request still fetches FX so a non-USD base can be applied."""
    monkeypatch.setattr(
        prices,
        "FX_PROVIDERS",
        (("open_er_api", lambda _client: {"PHP": Decimal(56)}, PriceSource.OPEN_ER_API),),
    )
    monkeypatch.setattr(
        prices,
        "fetch_coingecko_usd_prices",
        lambda _client, _ids, _key=None: {"bitcoin": Decimal(60000)},
    )

    batch = prices.build_quotes(
        [USD, PHP, BTC], "PHP", {"BTC"}, object(), datetime(2026, 1, 5, tzinfo=UTC)
    )
    by_symbol = {quote.commodity_id: quote for quote in batch.quotes}
    assert set(by_symbol) == {"c-btc"}
    assert _q(by_symbol["c-btc"].price) == Decimal(3360000)
    assert by_symbol["c-btc"].source == PriceSource.COINGECKO
    assert batch.skipped == 0


def test_build_quotes_values_a_stock_through_usd(monkeypatch: pytest.MonkeyPatch) -> None:
    """Stocks quote in USD and are triangulated into a non-USD base."""
    monkeypatch.setattr(
        prices,
        "FX_PROVIDERS",
        (("open_er_api", lambda _client: {"PHP": Decimal(56)}, PriceSource.OPEN_ER_API),),
    )
    monkeypatch.setattr(
        prices,
        "fetch_stock_usd_prices",
        lambda _client, _symbols: ({"AAPL": (Decimal(200), PriceSource.YAHOO)}, []),
    )

    batch = prices.build_quotes(
        [USD, PHP, AAPL], "PHP", {"AAPL"}, object(), datetime(2026, 1, 5, tzinfo=UTC)
    )
    by_symbol = {quote.commodity_id: quote for quote in batch.quotes}
    assert set(by_symbol) == {"c-aapl"}
    assert _q(by_symbol["c-aapl"].price) == Decimal(11200)
    assert by_symbol["c-aapl"].source == PriceSource.YAHOO
    assert batch.errors == []


def test_fetch_stock_prices_falls_back_to_nasdaq(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(_client: object, _symbols: list[str]) -> dict[str, Decimal]:
        raise RuntimeError("yahoo down")

    monkeypatch.setattr(
        prices, "STOCK_PROVIDERS", (("yahoo", boom), ("nasdaq", lambda _c, _s: {"AAPL": Decimal(200)}))
    )
    resolved, errors = prices.fetch_stock_usd_prices(object(), ["AAPL"])
    assert resolved == {"AAPL": (Decimal(200), PriceSource.NASDAQ)}
    assert errors == ["yahoo: RuntimeError"]


def test_build_quotes_records_provider_failures(monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(_client: object) -> dict[str, Decimal]:
        raise RuntimeError("feed down")

    monkeypatch.setattr(prices, "FX_PROVIDERS", (("open_er_api", boom, PriceSource.OPEN_ER_API),))
    monkeypatch.setattr(prices, "fetch_coingecko_usd_prices", lambda _c, _s, _key=None: {})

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


def test_fetch_yahoo_parses_regular_market_price() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "query1.finance.yahoo.com"
        return httpx.Response(200, json={"chart": {"result": [{"meta": {"regularMarketPrice": 191.5}}]}})

    result = prices.fetch_yahoo_usd_prices(_client(handler), ["AAPL"])
    assert result == {"AAPL": Decimal("191.5")}


def test_fetch_nasdaq_parses_last_sale_price() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.nasdaq.com"
        return httpx.Response(200, json={"data": {"primaryData": {"lastSalePrice": "$336.0765"}}})

    result = prices.fetch_nasdaq_usd_prices(_client(handler), ["AAPL"])
    assert result == {"AAPL": Decimal("336.0765")}


def test_fetch_coingecko_parses_and_ignores_unknown_ids() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"bitcoin": {"usd": 60000}, "ethereum": {"usd": 3000}})

    result = prices.fetch_coingecko_usd_prices(_client(handler), ["bitcoin", "ethereum", "nope"])
    assert result == {"bitcoin": Decimal(60000), "ethereum": Decimal(3000)}


def test_fetch_coingecko_sends_the_demo_key_header_when_present() -> None:
    seen: dict[str, str | None] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["key"] = request.headers.get("x-cg-demo-api-key")
        return httpx.Response(200, json={"bitcoin": {"usd": 60000}})

    prices.fetch_coingecko_usd_prices(_client(handler), ["bitcoin"], "CG-demo-key")
    assert seen["key"] == "CG-demo-key"

    prices.fetch_coingecko_usd_prices(_client(handler), ["bitcoin"], None)
    assert seen["key"] is None


def test_check_coingecko_reports_key_acceptance_and_rejection() -> None:
    def ok_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/ping")
        assert request.headers.get("x-cg-demo-api-key") == "CG-demo"
        return httpx.Response(200, json={"gecko_says": "(V3) To the Moon!"})

    accepted = prices.check_coingecko(_client(ok_handler), "CG-demo")
    assert accepted.ok is True
    assert "accepted" in accepted.detail.lower()

    # Keyless is a reachability check only.
    keyless = prices.check_coingecko(_client(lambda _r: httpx.Response(200, json={})), None)
    assert keyless.ok is True
    assert "keyless" in keyless.detail.lower()

    rejected = prices.check_coingecko(_client(lambda _r: httpx.Response(401, json={})), "bad")
    assert rejected.ok is False
    assert "rejected" in rejected.detail.lower()

    error = prices.check_coingecko(_client(lambda _r: httpx.Response(500, json={})), None)
    assert error.ok is False
    assert "500" in error.detail


def test_check_coingecko_handles_transport_errors() -> None:
    def boom(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route")

    result = prices.check_coingecko(_client(boom), "CG-demo")
    assert result.ok is False
    assert "reach" in result.detail.lower()


def test_build_quotes_threads_the_coingecko_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, str | None] = {}

    def fake(_client: object, _ids: list[str], api_key: str | None = None) -> dict[str, Decimal]:
        seen["key"] = api_key
        return {"bitcoin": Decimal(60000)}

    monkeypatch.setattr(prices, "fetch_coingecko_usd_prices", fake)

    prices.build_quotes(
        [USD, BTC], "USD", {"BTC"}, object(), datetime(2026, 1, 5, tzinfo=UTC), "CG-abc"
    )
    assert seen["key"] == "CG-abc"


# --------------------------------------------------------------------------- #
# Discovery (live source catalogues)
# --------------------------------------------------------------------------- #
def _clear_discovery_cache() -> None:
    prices._DISCOVERY_CACHE.clear()


def test_discover_currencies_filters_and_sets_precision() -> None:
    _clear_discovery_cache()

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "open.er-api.com":
            return httpx.Response(200, json={"result": "success", "rates": {"PHP": 56, "JPY": 154, "USD": 1}})
        return httpx.Response(200, json={"JPY": "Japanese Yen", "PHP": "Philippine Peso"})

    found = prices.discover_commodities(_client(handler), PriceSource.OPEN_ER_API, "peso")
    by_symbol = {item.symbol: item for item in found}
    assert set(by_symbol) == {"PHP"}
    assert by_symbol["PHP"].kind == CommodityKind.CURRENCY
    assert by_symbol["PHP"].precision == 2
    assert by_symbol["PHP"].source == PriceSource.OPEN_ER_API
    assert by_symbol["PHP"].ref == "PHP"

    # Zero-decimal currencies carry precision 0.
    yen = prices.discover_commodities(_client(handler), PriceSource.OPEN_ER_API, "yen")
    assert [item.symbol for item in yen] == ["JPY"]
    assert yen[0].precision == 0


def test_discover_crypto_prefers_symbol_matches() -> None:
    _clear_discovery_cache()

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json=[
                {"id": "bitcoin", "symbol": "btc", "name": "Bitcoin"},
                {"id": "btc-proxy", "symbol": "btcp", "name": "BTC Proxy"},
                {"id": "wrapped-bitcoin", "symbol": "wbtc", "name": "Wrapped Bitcoin"},
            ],
        )

    found = prices.discover_commodities(_client(handler), PriceSource.COINGECKO, "btc")
    assert found[0].symbol == "BTC"
    assert found[0].ref == "bitcoin"
    assert found[0].source == PriceSource.COINGECKO
    assert found[0].precision == 8


def test_discover_stocks_matches_symbol_or_name() -> None:
    _clear_discovery_cache()

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "data": {
                    "table": {
                        "rows": [
                            {"symbol": "AAPL", "name": "Apple Inc. Common Stock"},
                            {"symbol": "MSFT", "name": "Microsoft Corporation Common Stock"},
                        ]
                    }
                }
            },
        )

    found = prices.discover_commodities(_client(handler), PriceSource.NASDAQ, "micro")
    assert len(found) == 1
    assert found[0].symbol == "MSFT"
    assert found[0].name == "Microsoft Corporation"
    assert found[0].source == PriceSource.NASDAQ
    assert found[0].precision == 2


def test_discover_requires_a_query_for_crypto_and_stocks() -> None:
    assert prices.discover_commodities(object(), PriceSource.COINGECKO, "") == []
    assert prices.discover_commodities(object(), PriceSource.NASDAQ, "") == []


def test_discover_all_merges_sources_and_ranks_exact_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fake(
        client: object, source: PriceSource, query: str, _api_key: str | None = None
    ) -> list[CommodityCandidate]:
        payload = {
            PriceSource.OPEN_ER_API: [
                CommodityCandidate("BTC", "Bitcoin (old)", CommodityKind.CURRENCY, 2, PriceSource.OPEN_ER_API, "BTC"),
            ],
            PriceSource.COINGECKO: [
                CommodityCandidate("BTCP", "BTC Proxy", CommodityKind.CRYPTO, 8, PriceSource.COINGECKO, "btc-proxy"),
                CommodityCandidate("BTC", "Bitcoin", CommodityKind.CRYPTO, 8, PriceSource.COINGECKO, "bitcoin"),
            ],
            PriceSource.NASDAQ: [
                CommodityCandidate("AAPL", "Apple Inc.", CommodityKind.STOCK, 2, PriceSource.NASDAQ, "AAPL"),
            ],
        }
        needle = query.strip().upper()
        return [
            item
            for item in payload.get(source, [])
            if needle in item.symbol.upper() or needle in item.name.upper()
        ]

    monkeypatch.setattr(prices, "discover_commodities", fake)

    found = prices.discover_all(object(), "btc")
    # Exact symbol matches (of any kind) first, then everything else by kind.
    assert [item.symbol for item in found] == ["BTC", "BTC", "BTCP"]
    assert found[0].source == PriceSource.OPEN_ER_API
    assert found[1].source == PriceSource.COINGECKO
    assert prices.discover_all(object(), "  ") == []


def test_discover_all_skips_a_failing_source(monkeypatch: pytest.MonkeyPatch) -> None:
    def fake(
        client: object, source: PriceSource, query: str, _api_key: str | None = None
    ) -> list[CommodityCandidate]:
        if source == PriceSource.COINGECKO:
            raise RuntimeError("coingecko down")
        if source == PriceSource.OPEN_ER_API:
            return [CommodityCandidate("USD", "US Dollar", CommodityKind.CURRENCY, 2, PriceSource.OPEN_ER_API, "USD")]
        return []

    monkeypatch.setattr(prices, "discover_commodities", fake)
    assert [item.symbol for item in prices.discover_all(object(), "us")] == ["USD"]
