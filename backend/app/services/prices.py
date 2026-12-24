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

import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from urllib.parse import quote

import httpx

from app.models.domain import (
    Commodity,
    CommodityCandidate,
    CommodityKind,
    PricePoint,
    PriceSource,
)

PROVIDER_TIMEOUT = 15.0

# How many discovery matches a single search returns.
DISCOVERY_LIMIT = 25
# Cap for a combined (all-sources) search.
COMBINED_LIMIT = 30
# Discovery lists (CoinGecko coins, Nasdaq stocks) are large and change slowly;
# cache them per process for an hour so typing does not refetch them.
_DISCOVERY_TTL = 3600.0
# Order sources contribute to a combined result once exact matches are in.
_KIND_ORDER = {
    CommodityKind.CURRENCY: 0,
    CommodityKind.CRYPTO: 1,
    CommodityKind.STOCK: 2,
    CommodityKind.OTHER: 3,
}

# ISO 4217 currencies without a minor unit (quoted to 0 decimals).
ZERO_DECIMAL_CURRENCIES = frozenset(
    {
        "BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG",
        "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF",
    }
)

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
    "TRX": "tron",
    "DOT": "polkadot",
    "AVAX": "avalanche-2",
    "SHIB": "shiba-inu",
    "LINK": "chainlink",
    "XLM": "stellar",
    "BCH": "bitcoin-cash",
    "UNI": "uniswap",
    "ATOM": "cosmos",
    "ETC": "ethereum-classic",
    "XMR": "monero",
    "FIL": "filecoin",
    "APT": "aptos",
    "ARB": "arbitrum",
    "OP": "optimism",
    "NEAR": "near",
    "ICP": "internet-computer",
    "VET": "vechain",
    "HBAR": "hedera-hashgraph",
    "ALGO": "algorand",
    "AAVE": "aave",
    "MKR": "maker",
    "SAND": "the-sandbox",
    "MANA": "decentraland",
    "AXS": "axie-infinity",
    "EOS": "eos",
    "THETA": "theta-token",
    "INJ": "injective-protocol",
    "SUI": "sui",
    "GRT": "the-graph",
}


# Some providers (notably Nasdaq) time out or reject requests without a
# browser-like User-Agent, so the shared feed client sets one.
BROWSER_USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/124.0 Safari/537.36"
)


def default_client() -> httpx.Client:
    """A short-timeout HTTP client for live feeds (follows provider redirects)."""
    return httpx.Client(
        timeout=PROVIDER_TIMEOUT,
        follow_redirects=True,
        headers={"User-Agent": BROWSER_USER_AGENT},
    )


def _coingecko_headers(api_key: str | None) -> dict[str, str]:
    """Auth header for the CoinGecko Demo API when the user supplied a key.

    Keyless requests share a small IP-based pool (~10-30 calls/min); a Demo key
    raises the caller's own limit to 100 calls/min. ``api_key`` is the user's
    own credential and is never logged.
    """
    key = (api_key or "").strip()
    return {"x-cg-demo-api-key": key} if key else {}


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


def fetch_frankfurter_currency_names(client: httpx.Client) -> dict[str, str]:
    """Currency code -> English name from Frankfurter (used by discovery)."""
    response = client.get("https://api.frankfurter.dev/v1/currencies")
    response.raise_for_status()
    return {str(code): str(name) for code, name in response.json().items()}


def fetch_coingecko_usd_prices(
    client: httpx.Client, coin_ids: list[str], api_key: str | None = None
) -> dict[str, Decimal]:
    """USD prices keyed by CoinGecko coin id (the source's own identifier)."""
    ids = sorted({str(coin_id) for coin_id in coin_ids if coin_id})
    if not ids:
        return {}
    response = client.get(
        "https://api.coingecko.com/api/v3/simple/price",
        params={"ids": ",".join(ids), "vs_currencies": "usd"},
        headers=_coingecko_headers(api_key),
    )
    response.raise_for_status()
    payload = response.json()
    prices: dict[str, Decimal] = {}
    for coin_id in ids:
        entry = payload.get(coin_id)
        if isinstance(entry, dict) and "usd" in entry:
            prices[coin_id] = Decimal(str(entry["usd"]))
    return prices


@dataclass(frozen=True)
class FeedCheck:
    """Outcome of a feed connectivity/credential check."""

    ok: bool
    detail: str


def check_coingecko(client: httpx.Client, api_key: str | None = None) -> FeedCheck:
    """Probe CoinGecko and report whether the optional API key is accepted.

    ``/ping`` is the cheapest endpoint; with a key it also validates that key
    (a bad key comes back 401/403). Without a key it only proves reachability
    through the shared keyless pool.
    """
    try:
        response = client.get(
            "https://api.coingecko.com/api/v3/ping",
            headers=_coingecko_headers(api_key),
        )
    except httpx.HTTPError as exc:
        return FeedCheck(False, f"Could not reach CoinGecko ({type(exc).__name__}).")
    if response.status_code == 200:
        if (api_key or "").strip():
            return FeedCheck(True, "CoinGecko accepted the API key.")
        return FeedCheck(True, "Connected to CoinGecko (no key — shared keyless pool).")
    if response.status_code in (401, 403):
        return FeedCheck(False, "CoinGecko rejected the API key. Check it is a valid Demo key.")
    return FeedCheck(False, f"CoinGecko returned HTTP {response.status_code}.")


def fetch_yahoo_usd_prices(client: httpx.Client, symbols: list[str]) -> dict[str, Decimal]:
    """USD prices for the given stock symbols via Yahoo Finance (no key).

    Uses the public ``chart`` endpoint, which returns ``regularMarketPrice``
    without authentication. It is an unofficial endpoint, so a symbol that
    fails raises and is reported by the caller rather than silently skipped.
    """
    prices: dict[str, Decimal] = {}
    for symbol in symbols:
        response = client.get(
            f"https://query1.finance.yahoo.com/v8/finance/chart/{quote(symbol, safe='')}",
            params={"interval": "1d", "range": "1d"},
        )
        response.raise_for_status()
        result = response.json()["chart"]["result"][0]
        prices[symbol] = Decimal(str(result["meta"]["regularMarketPrice"]))
    return prices


def fetch_nasdaq_usd_prices(client: httpx.Client, symbols: list[str]) -> dict[str, Decimal]:
    """USD prices for the given stock symbols via Nasdaq's public quote API.

    A no-key fallback for when Yahoo rate-limits server traffic. Symbols Nasdaq
    does not know come back without a price rather than raising.
    """
    prices: dict[str, Decimal] = {}
    for symbol in symbols:
        response = client.get(
            f"https://api.nasdaq.com/api/quote/{quote(symbol, safe='')}/info",
            params={"assetclass": "stocks"},
        )
        response.raise_for_status()
        data = response.json().get("data") or {}
        raw = (data.get("primaryData") or {}).get("lastSalePrice")
        if not raw:
            continue
        prices[symbol] = Decimal(str(raw).replace("$", "").replace(",", "").strip())
    return prices


# Yahoo gives the broadest coverage but rate-limits datacenter traffic; Nasdaq
# fills any gaps it leaves.
STOCK_PROVIDERS: tuple[tuple[str, Callable[[httpx.Client, list[str]], dict[str, Decimal]]], ...] = (
    ("yahoo", fetch_yahoo_usd_prices),
    ("nasdaq", fetch_nasdaq_usd_prices),
)
_STOCK_SOURCE = {"yahoo": PriceSource.YAHOO, "nasdaq": PriceSource.NASDAQ}


def fetch_stock_usd_prices(
    client: httpx.Client, symbols: list[str]
) -> tuple[dict[str, tuple[Decimal, PriceSource]], list[str]]:
    """Resolve stock symbols to ``(USD price, source)``, provider chain first.

    Providers are tried in order and each fills only the symbols still missing.
    The per-provider error labels are returned for diagnostics rather than
    raised, keeping the whole quote batch best-effort.
    """
    resolved: dict[str, tuple[Decimal, PriceSource]] = {}
    errors: list[str] = []
    for name, fetcher in STOCK_PROVIDERS:
        missing = [symbol for symbol in symbols if symbol not in resolved]
        if not missing:
            break
        try:
            fetched = fetcher(client, missing)
        except Exception as exc:  # noqa: BLE001 - feeds are best-effort
            errors.append(f"{name}: {type(exc).__name__}")
            continue
        for symbol, value in fetched.items():
            if symbol in missing:
                resolved[symbol] = (value, _STOCK_SOURCE[name])
    return resolved, errors


# Ordered so later providers override earlier ones per symbol: open.er-api
# supplies breadth, Frankfurter's ECB rates win on the majors.
FX_PROVIDERS = (
    ("open_er_api", fetch_open_er_api_usd_rates, PriceSource.OPEN_ER_API),
    ("frankfurter", fetch_frankfurter_usd_rates, PriceSource.FRANKFURTER),
)


# --------------------------------------------------------------------------- #
# Discovery (what a source can offer) — live, nothing is stored until added
# --------------------------------------------------------------------------- #
_DISCOVERY_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}


def _cached_list(key: str, loader: Callable[[], list[dict[str, Any]]]) -> list[dict[str, Any]]:
    now = time.monotonic()
    cached = _DISCOVERY_CACHE.get(key)
    if cached is not None and now - cached[0] < _DISCOVERY_TTL:
        return cached[1]
    loaded = loader()
    _DISCOVERY_CACHE[key] = (now, loaded)
    return loaded


def _coingecko_coin_list(client: httpx.Client, api_key: str | None = None) -> list[dict[str, Any]]:
    def load() -> list[dict[str, Any]]:
        response = client.get(
            "https://api.coingecko.com/api/v3/coins/list",
            headers=_coingecko_headers(api_key),
        )
        response.raise_for_status()
        return [
            {
                "ref": str(item.get("id")),
                "symbol": str(item.get("symbol", "")).upper(),
                "name": str(item.get("name") or ""),
            }
            for item in response.json()
            if item.get("id")
        ]

    return _cached_list("coingecko", load)


def _clean_stock_name(name: Any) -> str:
    text = str(name or "").strip()
    for suffix in (" Common Stock", " Common Shares", " Ordinary Shares", " American Depositary Shares"):
        if text.endswith(suffix):
            text = text[: -len(suffix)].rstrip()
    return text


def _nasdaq_stock_list(client: httpx.Client) -> list[dict[str, Any]]:
    def load() -> list[dict[str, Any]]:
        response = client.get(
            "https://api.nasdaq.com/api/screener/stocks",
            params={"tableonly": "true", "limit": 10000, "offset": 0},
        )
        response.raise_for_status()
        table = ((response.json().get("data") or {}).get("table") or {})
        return [
            {
                "ref": str(row.get("symbol", "")).upper(),
                "symbol": str(row.get("symbol", "")).upper(),
                "name": _clean_stock_name(row.get("name")),
            }
            for row in (table.get("rows") or [])
            if row.get("symbol")
        ]

    return _cached_list("nasdaq", load)


def _currency_precision(code: str) -> int:
    return 0 if code.upper() in ZERO_DECIMAL_CURRENCIES else 2


def discover_commodities(
    client: httpx.Client,
    source: PriceSource,
    query: str,
    coingecko_api_key: str | None = None,
) -> list[CommodityCandidate]:
    """Search a source's live catalogue for commodities matching ``query``.

    Currencies and stocks return an empty list for an empty query (their
    catalogues are broad); crypto requires a query. Nothing is persisted.
    """
    needle = query.strip()
    if source in (PriceSource.OPEN_ER_API, PriceSource.FRANKFURTER):
        return _discover_currencies(client, needle)
    if source == PriceSource.COINGECKO:
        return _discover_crypto(client, needle, coingecko_api_key)
    if source in (PriceSource.YAHOO, PriceSource.NASDAQ):
        return _discover_stocks(client, needle)
    return []


def _rank_candidates(
    candidates: list[CommodityCandidate], query: str
) -> list[CommodityCandidate]:
    """Exact symbol matches first, then grouped by kind, capped for display."""
    needle = query.strip().upper()

    def key(item: CommodityCandidate) -> tuple[int, int, int, str]:
        exact = 0 if item.symbol.upper() == needle else 1
        starts = 0 if item.symbol.upper().startswith(needle) else 1
        return (exact, starts, _KIND_ORDER.get(item.kind, 9), item.symbol)

    return sorted(candidates, key=key)[:COMBINED_LIMIT]


def discover_all(
    client: httpx.Client, query: str, coingecko_api_key: str | None = None
) -> list[CommodityCandidate]:
    """Search every source for ``query`` and merge the results (best effort).

    A source that fails (e.g. a rate-limited feed) is skipped rather than
    failing the whole search, so the user still sees the other matches.
    """
    if not query.strip():
        return []
    results: list[CommodityCandidate] = []
    for source in (PriceSource.OPEN_ER_API, PriceSource.COINGECKO, PriceSource.NASDAQ):
        try:
            results.extend(discover_commodities(client, source, query, coingecko_api_key))
        except Exception:  # noqa: BLE001, S112 - one feed must not sink the search
            continue
    return _rank_candidates(results, query)


def _discover_currencies(client: httpx.Client, query: str) -> list[CommodityCandidate]:
    rates = fetch_open_er_api_usd_rates(client)
    try:
        names = fetch_frankfurter_currency_names(client)
    except Exception:  # noqa: BLE001 - names are a nicety, not required
        names = {}
    needle = query.upper()
    found: list[CommodityCandidate] = []
    for code in sorted(rates):
        name = names.get(code, code)
        if needle and needle not in code and needle not in name.upper():
            continue
        found.append(
            CommodityCandidate(
                symbol=code,
                name=name,
                kind=CommodityKind.CURRENCY,
                precision=_currency_precision(code),
                source=PriceSource.OPEN_ER_API,
                ref=code,
            )
        )
        if len(found) >= DISCOVERY_LIMIT:
            break
    return found


def _discover_crypto(
    client: httpx.Client, query: str, api_key: str | None = None
) -> list[CommodityCandidate]:
    if not query:
        return []
    needle = query.upper()
    lowered = query.lower()
    exact: list[dict[str, Any]] = []
    prefixed: list[dict[str, Any]] = []
    contained: list[dict[str, Any]] = []
    for coin in _coingecko_coin_list(client, api_key):
        symbol = coin["symbol"]
        if symbol == needle:
            exact.append(coin)
        elif symbol.startswith(needle) or str(coin["ref"]).startswith(lowered):
            prefixed.append(coin)
        elif lowered in coin["name"].lower() or lowered in str(coin["ref"]):
            contained.append(coin)
    found: list[CommodityCandidate] = []
    for coin in exact + prefixed + contained:
        found.append(
            CommodityCandidate(
                symbol=coin["symbol"],
                name=coin["name"] or coin["symbol"],
                kind=CommodityKind.CRYPTO,
                precision=8,
                source=PriceSource.COINGECKO,
                ref=coin["ref"],
            )
        )
        if len(found) >= DISCOVERY_LIMIT:
            break
    return found


def _discover_stocks(client: httpx.Client, query: str) -> list[CommodityCandidate]:
    if not query:
        return []
    needle = query.upper()
    found: list[CommodityCandidate] = []
    for stock in _nasdaq_stock_list(client):
        if needle in stock["symbol"] or needle in stock["name"].upper():
            found.append(
                CommodityCandidate(
                    symbol=stock["symbol"],
                    name=stock["name"] or stock["symbol"],
                    kind=CommodityKind.STOCK,
                    precision=2,
                    source=PriceSource.NASDAQ,
                    ref=stock["ref"],
                )
            )
            if len(found) >= DISCOVERY_LIMIT:
                break
    return found


# --------------------------------------------------------------------------- #
# Triangulation (pure)
# --------------------------------------------------------------------------- #
def usd_value(
    symbol: str,
    kind: CommodityKind,
    fx_rates: dict[str, Decimal],
    crypto_prices: dict[str, Decimal],
    stock_prices: dict[str, Decimal] | None = None,
) -> Decimal | None:
    """Value of one unit of ``symbol`` in USD, or ``None`` when unknown."""
    if symbol == "USD":
        return Decimal(1)
    if kind == CommodityKind.CRYPTO:
        return crypto_prices.get(symbol)
    if kind == CommodityKind.STOCK:
        return (stock_prices or {}).get(symbol)
    rate = fx_rates.get(symbol)
    if rate is None or rate == 0:
        return None
    return Decimal(1) / rate


def price_in_base(
    commodity: Commodity,
    base: Commodity,
    fx_rates: dict[str, Decimal],
    crypto_prices: dict[str, Decimal],
    stock_prices: dict[str, Decimal] | None = None,
) -> Decimal | None:
    """Price of one unit of ``commodity`` expressed in ``base``, or ``None``."""
    if commodity.symbol == base.symbol:
        return Decimal(1)
    unit = usd_value(commodity.symbol, commodity.kind, fx_rates, crypto_prices, stock_prices)
    if unit is None:
        return None
    base_unit = usd_value(base.symbol, base.kind, fx_rates, crypto_prices, stock_prices)
    if base_unit is None or base_unit == 0:
        return None
    return unit / base_unit


def resolve_price(points: list[PricePoint], target: date | datetime) -> PricePoint | None:
    """Most recent price at or before ``target``; a manual row wins its day."""
    target_date = target.date() if isinstance(target, datetime) else target
    best: PricePoint | None = None
    best_key: tuple[datetime, bool] | None = None
    for point in points:
        if point.date.date() > target_date:
            continue
        key = (point.date, point.source == PriceSource.MANUAL)
        if best_key is None or key >= best_key:
            best = point
            best_key = key
    return best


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
    coingecko_api_key: str | None = None,
) -> QuoteBatch:
    """Fetch feeds and produce per-commodity quotes in the user's base currency.

    Each commodity is valued through its source identifier (``ref``): crypto by
    CoinGecko coin id, stocks by ticker, currencies by code. Best effort: a
    failing feed is recorded in ``errors`` and the others still contribute.
    ``coingecko_api_key`` is the user's own Demo key, when configured.
    """
    base = next((item for item in commodities if item.symbol == base_symbol), None)
    if base is None:
        return QuoteBatch(skipped=0, errors=[f"base commodity {base_symbol!r} not found"])
    feedable = (CommodityKind.CURRENCY, CommodityKind.CRYPTO, CommodityKind.STOCK)
    wanted = [item for item in commodities if symbols is None or item.symbol in symbols]
    requestable = [item for item in wanted if item.kind in feedable]

    fx_rates: dict[str, Decimal] = {}
    fx_sources: dict[str, PriceSource] = {}
    errors: list[str] = []
    # FX is needed both to value any requested currency and to value a
    # non-USD base when triangulating a single crypto commodity on demand.
    needs_fx = any(item.kind == CommodityKind.CURRENCY for item in requestable) or (
        base.kind == CommodityKind.CURRENCY and base.symbol != "USD"
    )
    if needs_fx:
        preferred = {item.source for item in requestable if item.kind == CommodityKind.CURRENCY}
        # Providers applied last win per code, so a commodity's own source
        # overrides the others.
        providers = sorted(FX_PROVIDERS, key=lambda provider: provider[2] in preferred)
        for name, fetcher, source in providers:
            try:
                fetched = fetcher(client)
            except Exception as exc:  # noqa: BLE001 - feeds are best-effort
                errors.append(f"{name}: {type(exc).__name__}")
                continue
            for code, rate in fetched.items():
                fx_rates[code] = rate
                fx_sources[code] = source
        if not fx_rates:
            errors.append("no FX rates available")

    crypto_usd: dict[str, Decimal] = {}
    crypto_ids = [item.ref or item.symbol for item in requestable if item.kind == CommodityKind.CRYPTO]
    if crypto_ids:
        try:
            crypto_usd = fetch_coingecko_usd_prices(client, crypto_ids, coingecko_api_key)
        except Exception as exc:  # noqa: BLE001 - feeds are best-effort
            errors.append(f"coingecko: {type(exc).__name__}")

    stock_usd: dict[str, Decimal] = {}
    stock_sources: dict[str, PriceSource] = {}
    stock_symbols = [item.ref or item.symbol for item in requestable if item.kind == CommodityKind.STOCK]
    if stock_symbols:
        resolved, stock_errors = fetch_stock_usd_prices(client, stock_symbols)
        errors.extend(stock_errors)
        for symbol, (value, source) in resolved.items():
            stock_usd[symbol] = value
            stock_sources[symbol] = source

    def usd_of(item: Commodity) -> Decimal | None:
        key = item.ref or item.symbol
        if item.symbol == "USD":
            return Decimal(1)
        if item.kind == CommodityKind.CRYPTO:
            return crypto_usd.get(key)
        if item.kind == CommodityKind.STOCK:
            return stock_usd.get(key)
        rate = fx_rates.get(key)
        if rate is None or rate == 0:
            return None
        return Decimal(1) / rate

    base_usd = usd_of(base)
    quotes: list[PricePoint] = []
    skipped = 0
    for item in wanted:
        if item.kind not in feedable or item.symbol == base.symbol or not base_usd:
            skipped += 1
            continue
        unit = usd_of(item)
        if unit is None:
            skipped += 1
            continue
        key = item.ref or item.symbol
        if item.kind == CommodityKind.CRYPTO:
            source = PriceSource.COINGECKO
        elif item.kind == CommodityKind.STOCK:
            source = stock_sources.get(key, item.source or PriceSource.NASDAQ)
        else:
            source = fx_sources.get(key, item.source or PriceSource.OPEN_ER_API)
        quotes.append(
            PricePoint(commodity_id=item.id, date=as_of, price=unit / base_usd, source=source, as_of=as_of)
        )
    return QuoteBatch(quotes=quotes, skipped=skipped, errors=errors)
