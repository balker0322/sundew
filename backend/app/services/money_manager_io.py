"""
Pure parsing and transformation of ``Money Manager`` app export workbooks.

Money Manager (Realbyte) exports a single worksheet whose columns are laid out
positionally:

    Period, Accounts, Category, Subcategory, Note, PHP, Income/Expense,
    Description, Amount, Currency, Accounts

Rows are categorised by the ``Income/Expense`` cell:

- ``Exp.``          : money spent from ``Accounts`` under ``Category``.
- ``Transfer-Out``  : money moved between two accounts; ``Category`` names the
                      receiving account. The matching ``Transfer-In`` mirror
                      row is dropped so each movement is recorded exactly once.
- ``Income``        : money received into ``Accounts``.
- ``Transfer-In``   : the mirror of a ``Transfer-Out``; intentionally skipped.

Category names carry the Money Manager icon as a leading glyph (``🍜 Weekly
Budget``, ``👬🏻 Family Budget``); the shared ``clean_name`` normaliser strips it
along with any other non-ASCII decoration.

This module is free of any PocketBase / network concerns; it converts rows into
the same ``ParsedCsv``/``ImportRow`` vocabulary used by the CSV importer so the
ledger service can funnel both sources through one preview/commit pipeline.
"""
from __future__ import annotations

import io
from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation

from openpyxl import load_workbook

from app.models.schemas import clean_name
from app.services.import_rows import ImportRow, ParsedCsv, RowIssue

EXPENSE_SINK_LOCATION = "Expense"
INCOME_SOURCE_LOCATION = "Income"
UNALLOCATED_BUDGET = "Unallocated"
PAYROLL_BUDGET = "Payroll"

MONEY_MANAGER_HEADER = (
    "Period",
    "Accounts",
    "Category",
    "Subcategory",
    "Note",
    "PHP",
    "Income/Expense",
)

# Positional column indexes used by Money Manager exports.
_DATE_COLUMN = 0
_ACCOUNT_COLUMN = 1
_CATEGORY_COLUMN = 2
_NOTE_COLUMN = 4
_AMOUNT_COLUMN = 5
_INE_COLUMN = 6

NOTE_LIMIT = 500


class MoneyManagerParseError(ValueError):
    """Raised when the workbook cannot be interpreted as a Money Manager export."""


@dataclass(frozen=True)
class MoneyManagerRow:
    """One normalised, still-to-be-transformed Money Manager entry."""

    row_number: int
    transaction_date: datetime
    amount: Decimal
    account: str
    category: str
    note: str | None
    ine: str


def parse_money_manager_xlsx(content: bytes) -> ParsedCsv:
    """Parse a Money Manager export workbook into ledger import rows.

    Structural problems with the file (not a workbook, missing header) raise
    :class:`MoneyManagerParseError`; per-row problems are collected in
    ``ParsedCsv.issues`` and zero-amount rows are reported separately because
    they are deliberately skipped rather than treated as errors.
    """
    rows: list[ImportRow] = []
    zero_rows: list[int] = []
    issues: list[RowIssue] = []

    for raw in _iter_raw_rows(content):
        issue_reason: str | None = None

        transaction_date = _parse_period(raw.period)
        if transaction_date is None:
            issue_reason = f"invalid DATE {raw.period!r}"
        amount = _parse_amount(raw.amount) if transaction_date is not None else None
        if transaction_date is not None and amount is None:
            issue_reason = f"invalid AMOUNT {raw.amount!r}"

        if issue_reason is not None:
            issues.append(RowIssue(row_number=raw.row_number, reason=issue_reason))
            continue

        assert transaction_date is not None and amount is not None
        entry = MoneyManagerRow(
            row_number=raw.row_number,
            transaction_date=transaction_date,
            amount=amount,
            account=raw.account,
            category=raw.category,
            note=raw.note,
            ine=raw.ine,
        )

        if entry.ine == "Transfer-In":
            continue  # mirror of a Transfer-Out; recorded once by the Out leg

        if entry.ine == "Exp.":
            source_budget = entry.category
            source_location = entry.account
            destination_budget = entry.category
            destination_location = EXPENSE_SINK_LOCATION
        elif entry.ine == "Transfer-Out":
            source_budget = UNALLOCATED_BUDGET
            source_location = entry.account
            destination_budget = UNALLOCATED_BUDGET
            destination_location = entry.category
        elif entry.ine == "Income":
            source_budget = PAYROLL_BUDGET
            source_location = INCOME_SOURCE_LOCATION
            destination_budget = UNALLOCATED_BUDGET
            destination_location = entry.account
        else:
            issues.append(
                RowIssue(row_number=entry.row_number, reason=f"unknown Income/Expense value {entry.ine!r}")
            )
            continue

        names = {
            "source budget": source_budget,
            "source location": source_location,
            "destination budget": destination_budget,
            "destination location": destination_location,
        }
        missing: list[str] = []
        for field_name, raw_name in names.items():
            cleaned = clean_name(raw_name)
            names[field_name] = cleaned
            if not cleaned:
                missing.append(f"invalid {field_name} (no valid characters)")
        if missing:
            issues.append(RowIssue(row_number=entry.row_number, reason="; ".join(missing)))
            continue

        if amount == 0:
            zero_rows.append(entry.row_number)
            continue

        rows.append(
            ImportRow(
                row_number=entry.row_number,
                transaction_date=entry.transaction_date,
                amount=amount,
                source_budget=names["source budget"],
                source_location=names["source location"],
                destination_budget=names["destination budget"],
                destination_location=names["destination location"],
                description=entry.note,
            )
        )

    return ParsedCsv(rows=rows, zero_row_numbers=zero_rows, issues=issues)


@dataclass(frozen=True)
class _RawMoneyManagerRow:
    """Raw cell values for one data row (blank rows are skipped upstream)."""

    row_number: int
    period: object
    amount: object
    account: str
    category: str
    note: str | None
    ine: str


def _iter_raw_rows(content: bytes):
    """Yield :class:`_RawMoneyManagerRow` for every non-blank data row."""
    try:
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except Exception as exc:
        raise MoneyManagerParseError("The file is not a valid .xlsx workbook") from exc
    if not workbook.sheetnames:
        raise MoneyManagerParseError("The workbook contains no worksheets")

    worksheet = workbook[workbook.sheetnames[0]]
    iterator = worksheet.iter_rows(values_only=True)
    try:
        header = next(iterator)
    except StopIteration as exc:
        raise MoneyManagerParseError("The workbook is empty") from exc

    header_names = tuple((cell or "").strip() for cell in (header[i] for i in range(len(MONEY_MANAGER_HEADER))))
    if header_names != MONEY_MANAGER_HEADER:
        raise MoneyManagerParseError(
            "This file does not look like a Money Manager export: "
            f"expected header {', '.join(MONEY_MANAGER_HEADER)} "
            f"(found: {', '.join(header_names) or '(empty)'})"
        )

    for row_number, cells in enumerate(iterator, start=2):
        if cells is None or not any(cell is not None and str(cell).strip() for cell in cells):
            continue  # blank trailing row

        account = _text(cells, _ACCOUNT_COLUMN)
        category = _text(cells, _CATEGORY_COLUMN)
        ine = _text(cells, _INE_COLUMN)
        note = _text(cells, _NOTE_COLUMN) or None
        if note and len(note) > NOTE_LIMIT:
            note = note[:NOTE_LIMIT]

        yield _RawMoneyManagerRow(
            row_number=row_number,
            period=_cell(cells, _DATE_COLUMN),
            amount=_cell(cells, _AMOUNT_COLUMN),
            account=account,
            category=category,
            note=note,
            ine=ine,
        )


def _cell(cells: tuple, index: int):
    if index < len(cells):
        return cells[index]
    return None


def _text(cells: tuple, index: int) -> str:
    value = _cell(cells, index)
    if value is None:
        return ""
    return str(value).strip()


def _parse_period(value) -> datetime | None:
    """Interpret a Money Manager Period cell as a date anchored at noon UTC."""
    if isinstance(value, datetime):
        parsed = value.date()
    elif isinstance(value, date):
        parsed = value
    else:
        if value is None:
            return None
        text = str(value).strip()
        for fmt in ("%m.%d.%Y", "%Y-%m-%d", "%m/%d/%Y"):
            try:
                parsed = datetime.strptime(text, fmt).replace(tzinfo=UTC).date()
                break
            except ValueError:
                continue
        else:
            return None
    return datetime(parsed.year, parsed.month, parsed.day, hour=12, tzinfo=UTC)


def _parse_amount(value) -> Decimal | None:
    """Convert a Money Manager PHP cell into a Decimal (two-decimal normalised)."""
    if value is None:
        return None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            decimal = Decimal(text)
        except InvalidOperation:
            return None
    elif isinstance(value, Decimal):
        decimal = value
    elif isinstance(value, (int, float)):
        decimal = Decimal(str(value))
    else:
        return None
    return decimal.quantize(Decimal("0.01"))
