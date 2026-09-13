"""
Commodity price ingestion and resolution.

Prices are stored per user as the value of one unit of a commodity in that
user's base currency. Feeds quote against a canonical pivot (USD), so the
service converts through it::

    price_in_base(C) = usd_value(C) / usd_value(base)

where ``usd_value`` is ``1`` for USD, ``1 / rate(USD -> X)`` for a currency,
and the quoted USD price for crypto. Providers are plain functions behind a
small registry so a feed can be swapped or added without touching the
orchestration, and every network call is injectable for hermetic tests.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal

import httpx

from app.models.domain import Commodity, CommodityKind, PricePoint, PriceSource

PROVIDER_TIMEOUT = 15.0

# CoinGecko identifiers for the crypto commodities we seed. Unknown symbols are
# skipped; a feed-less commodity can still be priced manually.
COINGECKO_IDS: dict[str, str] = {
    "BTC": "bitcoin",
    "ETH": "ethereum",
    "USDT": "tether",
    "USDC": "usd-coin",
    "BNB": "binancecoin",
    "SOL": "solana",
    "XRP": "ripple",
    "ADA": "cardano",
    "DOGE": "dogecoin",
    "LTC": "litecoin",
}


def default_client() -> httpx.Client:
    """A short-timeout HTTP client for live feeds (follows provider redirects)."""
    return httpx.Client(timeout=PROVIDER_TIMEOUT, follow_redirects=True)


# --------------------------------------------------------------------------- #
# Providers (registry: swap or add freely)
# --------------------------------------------------------------------------- #
def fetch_open_er_api_usd_rates(client: httpx.Client) -> dict[str, Decimal]:
    """USD-based fiat rates from open.er-api.com (broad coverage, no key)."""
    response = client.get("https://open.er-api.com/v6/latest/USD")
    response.raise_for_status()
    payload = response.json()
    if payload.get("result") not in (None, "success"):
        raise ValueError(f"open.er-api error: {payload.get('error-type')}")
    return {code: Decimal(str(rate)) for code, rate in payload.get("rates", {}).items()}


def fetch_frankfurter_usd_rates(client: httpx.Client) -> dict[str, Decimal]:
    """USD-based fiat rates from Frankfurter (ECB data, no key)."""
    response = client.get("https://api.frankfurter.dev/v1/latest", params={"from": "USD"})
    response.raise_for_status()
    payload = response.json()
    return {code: Decimal(str(rate)) for code, rate in payload.get("rates", {}).items()}


def fetch_coingecko_usd_prices(client: httpx.Client, symbols: list[str]) -> dict[str, Decimal]:
    """USD prices for the given crypto symbols via CoinGecko (no key)."""
    wanted = {symbol: COINGECKO_IDS[symbol] for symbol in symbols if symbol in COINGECKO_IDS}
    if not wanted:
        return {}
    ids = ",".join(sorted(set(wanted.values())))
    response = client.get(
        "https://api.coingecko.com/api/v3/simple/price",
        params={"ids": ids, "vs_currencies": "usd"},
    )
    response.raise_for_status()
    payload = response.json()
    prices: dict[str, Decimal] = {}
    for symbol, coin_id in wanted.items():
        entry = payload.get(coin_id)
        if isinstance(entry, dict) and "usd" in entry:
            prices[symbol] = Decimal(str(entry["usd"]))
    return prices


# Ordered so later providers override earlier ones per symbol: open.er-api
# supplies breadth, Frankfurter's ECB rates win on the majors.
FX_PROVIDERS = (
    ("open_er_api", fetch_open_er_api_usd_rates, PriceSource.OPEN_ER_API),
    ("frankfurter", fetch_frankfurter_usd_rates, PriceSource.FRANKFURTER),
)


# --------------------------------------------------------------------------- #
# Triangulation (pure)
# --------------------------------------------------------------------------- #
def usd_value(
    symbol: str,
    kind: CommodityKind,
    fx_rates: dict[str, Decimal],
    crypto_prices: dict[str, Decimal],
) -> Decimal | None:
    """Value of one unit of ``symbol`` in USD, or ``None`` when unknown."""
    if symbol == "USD":
        return Decimal(1)
    if kind == CommodityKind.CRYPTO:
        return crypto_prices.get(symbol)
    rate = fx_rates.get(symbol)
    if rate is None or rate == 0:
        return None
    return Decimal(1) / rate


def price_in_base(
    commodity: Commodity,
    base: Commodity,
    fx_rates: dict[str, Decimal],
    crypto_prices: dict[str, Decimal],
) -> Decimal | None:
    """Price of one unit of ``commodity`` expressed in ``base``, or ``None``."""
    if commodity.symbol == base.symbol:
        return Decimal(1)
    unit = usd_value(commodity.symbol, commodity.kind, fx_rates, crypto_prices)
    if unit is None:
        return None
    base_unit = usd_value(base.symbol, base.kind, fx_rates, crypto_prices)
    if base_unit is None or base_unit == 0:
        return None
    return unit / base_unit


def resolve_price(points: list[PricePoint], target: date | datetime) -> PricePoint | None:
    """Most recent price at or before ``target``; a manual row wins its day."""
    target_date = target.date() if isinstance(target, datetime) else target
    eligible = [point for point in points if point.date.date() <= target_date]
    if not eligible:
        return None
    eligible.sort(key=lambda point: (point.date, point.source == PriceSource.MANUAL))
    return eligible[-1]


@dataclass(frozen=True)
class QuoteBatch:
    """Quotes produced from a feed pull, plus diagnostics."""

    quotes: list[PricePoint] = field(default_factory=list)
    skipped: int = 0
    errors: list[str] = field(default_factory=list)


def build_quotes(
    commodities: list[Commodity],
    base_symbol: str,
    symbols: set[str] | None,
    client: httpx.Client,
    as_of: datetime,
) -> QuoteBatch:
    """Fetch feeds and produce per-commodity quotes in the user's base currency.

    Best effort: a failing feed is recorded in ``errors`` and the others still
    contribute. Commodities a feed cannot value (or that equal the base) are
    counted in ``skipped`` rather than the quotes.
    """
    base = next((item for item in commodities if item.symbol == base_symbol), None)
    if base is None:
        return QuoteBatch(skipped=0, errors=[f"base commodity {base_symbol!r} not found"])
    feedable = (CommodityKind.CURRENCY, CommodityKind.CRYPTO)
    wanted = [item for item in commodities if symbols is None or item.symbol in symbols]
    requestable = [item for item in wanted if item.kind in feedable]

    fx_rates: dict[str, Decimal] = {}
    fx_sources: dict[str, PriceSource] = {}
    errors: list[str] = []
    if any(item.kind == CommodityKind.CURRENCY for item in requestable):
        for name, fetcher, source in FX_PROVIDERS:
            try:
                fetched = fetcher(client)
            except Exception as exc:  # noqa: BLE001 - feeds are best-effort
                errors.append(f"{name}: {type(exc).__name__}")
                continue
            for symbol, rate in fetched.items():
                fx_rates[symbol] = rate
                fx_sources[symbol] = source
        if not fx_rates:
            errors.append("no FX rates available")

    crypto_prices: dict[str, Decimal] = {}
    if any(item.kind == CommodityKind.CRYPTO for item in requestable):
        crypto_symbols = [item.symbol for item in requestable if item.kind == CommodityKind.CRYPTO]
        try:
            crypto_prices = fetch_coingecko_usd_prices(client, crypto_symbols)
        except Exception as exc:  # noqa: BLE001 - feeds are best-effort
            errors.append(f"coingecko: {type(exc).__name__}")

    quotes: list[PricePoint] = []
    skipped = 0
    for item in wanted:
        if item.kind not in feedable or item.symbol == base.symbol:
            skipped += 1
            continue
        value = price_in_base(item, base, fx_rates, crypto_prices)
        if value is None:
            skipped += 1
            continue
        source = (
            PriceSource.COINGECKO
            if item.kind == CommodityKind.CRYPTO
            else fx_sources.get(item.symbol, PriceSource.OPEN_ER_API)
        )
        quotes.append(
            PricePoint(commodity_id=item.id, date=as_of, price=value, source=source, as_of=as_of)
        )
    return QuoteBatch(quotes=quotes, skipped=skipped, errors=errors)
