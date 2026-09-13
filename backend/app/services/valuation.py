"""
Commodity-aware valuation of ledger postings.

Every posting is a signed quantity of a commodity (``None`` = the user's base
currency). Its value in base currency is the quantity itself for base postings
and ``qty * price`` for commodity postings, using the latest known price.
Balances aggregate per ``(location, commodity)``; unpriced commodities are
surfaced rather than silently valued at zero.
"""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping
from decimal import ROUND_HALF_UP, Decimal

from app.models.domain import (
    Holding,
    HoldingsReport,
    LedgerPosting,
    Location,
    LocationType,
)

CENT = Decimal("0.01")
ZERO = Decimal("0.00")


def _quantize(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def resolve_value(
    commodity: str | None,
    qty: Decimal,
    base_symbol: str,
    symbol_of: Mapping[str, str],
    price_index: Mapping[str, Decimal],
) -> tuple[str, Decimal | None, Decimal | None]:
    """Return ``(symbol, price, value)`` for a quantity in base currency.

    ``price`` and ``value`` are ``None`` for an unpriced commodity. A base
    holding (``commodity is None``, or the commodity *is* the base) is valued
    1:1.
    """
    if commodity is None:
        return base_symbol, Decimal(1), qty
    symbol = symbol_of.get(commodity, commodity)
    if symbol == base_symbol:
        return symbol, Decimal(1), qty
    price = price_index.get(commodity)
    if price is None:
        return symbol, None, None
    return symbol, price, qty * price


def compute_holdings(
    postings: list[LedgerPosting],
    locations: list[Location],
    base_symbol: str,
    symbol_of: Mapping[str, str],
    price_index: Mapping[str, Decimal],
) -> HoldingsReport:
    """Aggregate postings into per-slot holdings and a valued balance sheet.

    The asset/liability/available splits aggregate *priced* value per location
    first (so offsetting holdings inside one account net out) and only count
    ``internal`` locations. Unpriced holdings appear in ``holdings`` with
    ``value = None`` and are excluded from every total.
    """
    location_map = {location.id: location for location in locations}

    quantities: dict[tuple[str, str | None], Decimal] = defaultdict(lambda: ZERO)
    for posting in postings:
        quantities[(posting.location_id, posting.commodity)] += posting.qty

    holdings: list[Holding] = []
    location_value: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for (location_id, commodity), quantity in quantities.items():
        location = location_map.get(location_id)
        if location is None or quantity == ZERO:
            continue
        symbol, price, value = resolve_value(commodity, quantity, base_symbol, symbol_of, price_index)
        holdings.append(
            Holding(
                location=location,
                commodity_id=commodity,
                symbol=symbol,
                quantity=quantity,
                price=price,
                value=None if value is None else _quantize(value),
            )
        )
        if location.location_type == LocationType.INTERNAL and value is not None:
            location_value[location_id] += value

    internal_value = {
        location_id: value
        for location_id, value in location_value.items()
        if location_map[location_id].location_type == LocationType.INTERNAL
    }
    assets = _quantize(sum((value for value in internal_value.values() if value > ZERO), ZERO))
    liabilities = _quantize(-sum((value for value in internal_value.values() if value < ZERO), ZERO))
    net_worth = _quantize(assets - liabilities)
    available = _quantize(
        sum(
            (
                value
                for location_id, value in internal_value.items()
                if location_map[location_id].liquid
            ),
            ZERO,
        )
    )

    priority = {"internal": 0, "income": 1, "expense": 2, "system": 3}
    holdings.sort(
        key=lambda entry: (
            priority.get(entry.location.location_type.value, 9),
            entry.location.name,
            entry.symbol,
        )
    )
    return HoldingsReport(
        holdings=holdings,
        net_worth=net_worth,
        available=available,
        assets=assets,
        liabilities=liabilities,
    )
