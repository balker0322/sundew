"""
Pure CSV parsing and serialisation for transaction import/export.

The file format intentionally mirrors the legacy ``transaction_list.csv`` layout
so that historical ledgers round-trip losslessly:

    DATE,AMOUNT,SOURCE BUDGET,SOURCE LOCATION,DESTINATION BUDGET,DESTINATION
    LOCATION,NOTE

This module is free of any PocketBase / network concerns; the transaction rows
are already resolved to *names*, and ``LedgerService`` is responsible for
mapping those names onto records owned by the authenticated user.
"""
from __future__ import annotations

import csv
import io
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation

from app.models.domain import LocationType
from app.models.schemas import clean_name

CSV_HEADER = [
    "DATE",
    "AMOUNT",
    "SOURCE BUDGET",
    "SOURCE LOCATION",
    "DESTINATION BUDGET",
    "DESTINATION LOCATION",
    "NOTE",
]

_COLUMN_INDEX = {name: index for index, name in enumerate(CSV_HEADER)}


class CsvParseError(ValueError):
    """Raised when the whole file is structurally unreadable (bad header, ...)."""


@dataclass(frozen=True)
class ImportRow:
    """A validated, date-normalised ledger movement parsed from a CSV row."""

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
    """A single CSV data row that cannot be imported."""

    row_number: int
    reason: str


@dataclass(frozen=True)
class ParsedCsv:
    """Outcome of parsing a CSV payload."""

    rows: list[ImportRow]
    zero_row_numbers: list[int]
    issues: list[RowIssue]


@dataclass(frozen=True)
class ExportRow:
    """A ledger movement formatted for the CSV export column layout."""

    transaction_date: datetime
    amount: Decimal
    source_location_name: str
    source_budget_name: str
    destination_location_name: str
    destination_budget_name: str
    description: str | None


def decode_csv_bytes(content: bytes) -> str:
    """Decode uploaded bytes, tolerating the UTF-8 BOM Excel writes."""
    try:
        return content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise CsvParseError("The CSV file is not valid UTF-8 text") from exc


def parse_transactions_csv(text: str) -> ParsedCsv:
    """
    Parse CSV payload into validated import rows.

    Structural problems with the file as a whole (missing header, empty file)
    raise :class:`CsvParseError`; per-row problems are collected in
    ``ParsedCsv.issues`` and zero-amount rows are reported separately because
    they are deliberately skipped rather than treated as errors.
    """
    reader = csv.reader(io.StringIO(text, newline=""))
    try:
        header = [cell.strip().upper() for cell in next(reader)]
    except StopIteration as exc:
        raise CsvParseError("The CSV file is empty") from exc

    if header != CSV_HEADER:
        raise CsvParseError(
            f"CSV header must be exactly: {', '.join(CSV_HEADER)} "
            f"(found: {', '.join(header) or '(empty)'})"
        )

    rows: list[ImportRow] = []
    zero_rows: list[int] = []
    issues: list[RowIssue] = []

    name_columns = (
        "SOURCE BUDGET",
        "SOURCE LOCATION",
        "DESTINATION BUDGET",
        "DESTINATION LOCATION",
    )

    for row_number, cells in enumerate(reader, start=2):
        if not any(cell.strip() for cell in cells):
            continue  # blank trailing line
        cells = list(cells) + [""] * (len(CSV_HEADER) - len(cells))
        text = {name: cells[_COLUMN_INDEX[name]].strip() for name in CSV_HEADER}

        field_issues: list[str] = []
        names: dict[str, str] = {}
        for field in ("DATE", "AMOUNT", *name_columns):
            if not text[field]:
                field_issues.append(f"missing {field}")
        for field in name_columns:
            cleaned = clean_name(text[field])
            if not cleaned:
                field_issues.append(f"invalid {field} (no valid characters)")
            names[field] = cleaned

        amount: Decimal | None = None
        if "AMOUNT" not in field_issues:
            try:
                amount = Decimal(text["AMOUNT"])
            except InvalidOperation:
                field_issues.append("invalid AMOUNT")

        transaction_date: datetime | None = None
        if "DATE" not in field_issues:
            transaction_date = _parse_date(text["DATE"])
            if transaction_date is None:
                field_issues.append(f"invalid DATE {text['DATE']!r}")

        if field_issues:
            issues.append(RowIssue(row_number=row_number, reason="; ".join(field_issues)))
            continue

        assert amount is not None and transaction_date is not None
        if amount == 0:
            zero_rows.append(row_number)
            continue

        description = text["NOTE"].strip() or None
        rows.append(
            ImportRow(
                row_number=row_number,
                transaction_date=transaction_date,
                amount=amount,
                source_budget=names["SOURCE BUDGET"],
                source_location=names["SOURCE LOCATION"],
                destination_budget=names["DESTINATION BUDGET"],
                destination_location=names["DESTINATION LOCATION"],
                description=description,
            )
        )

    return ParsedCsv(rows=rows, zero_row_numbers=zero_rows, issues=issues)


def _parse_date(value: str) -> datetime | None:
    """Parse a CSV date; date-only values are anchored at noon UTC."""
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    else:
        parsed = parsed.astimezone(UTC)
    # Noon avoids calendar-day drift when the browser re-renders the date.
    return parsed.replace(hour=12, minute=0, second=0, microsecond=0)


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


def serialise_transactions_csv(rows: list[ExportRow]) -> str:
    """Render ledger rows into the canonical CSV layout."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(CSV_HEADER)
    for row in rows:
        utc_date = row.transaction_date.astimezone(UTC).date()
        writer.writerow(
            [
                utc_date.isoformat(),
                f"{Decimal(str(row.amount)).quantize(Decimal('0.01')):.2f}",
                row.source_budget_name,
                row.source_location_name,
                row.destination_budget_name,
                row.destination_location_name,
                row.description or "",
            ]
        )
    return buffer.getvalue()
