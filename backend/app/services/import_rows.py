"""
Shared vocabulary for file importers (Money Manager workbooks).

Parsers normalise their source into :class:`ImportRow` values that are already
resolved to *names*; ``LedgerService`` maps those names onto records owned by
the authenticated user and owns the PocketBase round-trips. This module is free
of any PocketBase / transport concerns.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from app.models.domain import LocationType


@dataclass(frozen=True)
class ImportRow:
    """A validated, date-normalised ledger movement parsed from an import file."""

    row_number: int
    transaction_date: datetime
    amount: Decimal
    source_budget: str
    source_location: str
    destination_budget: str
    destination_location: str
    description: str | None


@dataclass(frozen=True)
class RowIssue:
    """A single source row that cannot be imported."""

    row_number: int
    reason: str


@dataclass(frozen=True)
class ParsedCsv:
    """Outcome of parsing an import payload."""

    rows: list[ImportRow]
    zero_row_numbers: list[int]
    issues: list[RowIssue]


def suggest_location_type(name: str) -> LocationType:
    """
    Best-effort type guess for a location name not yet known to the user.

    Only unambiguous keywords are treated specially; everything else defaults
    to an internal account so real accounts need no typing.
    """
    low = name.strip().lower()
    if low == "expense":
        return LocationType.EXPENSE
    if low == "income":
        return LocationType.INCOME
    return LocationType.INTERNAL


def natural_key(row: ImportRow, commodity: str = "") -> tuple[object, ...]:
    """Stable identity of a row for idempotent re-imports.

    The shape must match the ledger keys built by the persistence layer so a
    row that already exists in the database is recognised as a duplicate. The
    commodity is part of the identity: the same amount/locations/note in two
    different commodities are distinct movements.
    """
    return (
        row.transaction_date.date(),
        f"{row.amount.quantize(Decimal('0.01')):.2f}",
        commodity,
        row.source_location,
        row.source_budget,
        row.destination_location,
        row.destination_budget,
        row.description or "",
    )
