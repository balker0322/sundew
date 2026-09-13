"""Unit tests for the pure CSV parser/serialiser in ``app.services.csv_io``."""
from __future__ import annotations

from decimal import Decimal

import pytest

from app.models.domain import LocationType
from app.services.csv_io import (
    CsvParseError,
    ExportRow,
    decode_csv_bytes,
    natural_key,
    parse_transactions_csv,
    serialise_transactions_csv,
    suggest_location_type,
)

HEADER = "DATE,AMOUNT,SOURCE BUDGET,SOURCE LOCATION,DESTINATION BUDGET,DESTINATION LOCATION,NOTE"


def test_decode_strips_utf8_bom() -> None:
    assert decode_csv_bytes(b"\xef\xbb\xbf" + b"hello") == "hello"


def test_parse_happy_path() -> None:
    text = (
        f"{HEADER}\n"
        "2022-11-22,43403.41,Adjustment,Adjustment Source,Unallocated,BDO,\n"
        "2024-06-23,-25.00,Weekly Budget,Gcash,Weekly Budget,Expense,ikea parking\n"
    )
    parsed = parse_transactions_csv(text)
    assert len(parsed.rows) == 2
    assert parsed.zero_row_numbers == []
    assert parsed.issues == []

    opening = parsed.rows[0]
    assert opening.row_number == 2
    assert opening.amount == Decimal("43403.41")
    assert opening.description is None
    assert opening.source_location == "Adjustment Source"
    assert opening.destination_location == "BDO"
    # Date-only rows are anchored at noon UTC.
    assert opening.transaction_date.isoformat() == "2022-11-22T12:00:00+00:00"

    negative = parsed.rows[1]
    assert negative.amount == -25
    assert negative.description == "ikea parking"


def test_parse_skips_trailing_blank_lines() -> None:
    text = f"{HEADER}\n2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,lunch\n\n\n"
    parsed = parse_transactions_csv(text)
    assert len(parsed.rows) == 1


def test_parse_collects_zero_rows_separately() -> None:
    text = f"{HEADER}\n2024-06-23,0.00,Unallocated,Gcash,Unallocated,Splitwise,lunch\n"
    parsed = parse_transactions_csv(text)
    assert parsed.rows == []
    assert parsed.zero_row_numbers == [2]


def test_parse_reports_row_issues() -> None:
    text = (
        f"{HEADER}\n"
        "2024-06-23,not-a-number,Weekly Budget,Gcash,Weekly Budget,Expense,note\n"
        "not-a-date,10.0,Weekly Budget,Gcash,Weekly Budget,Expense,\n"
        "2024-06-23,10.0,,Gcash,,Expense,\n"
        "\n"
    )
    parsed = parse_transactions_csv(text)
    assert parsed.rows == []
    assert parsed.zero_row_numbers == []
    reasons = {issue.row_number: issue.reason for issue in parsed.issues}
    assert "invalid AMOUNT" in reasons[2]
    assert "invalid DATE" in reasons[3]
    assert "missing SOURCE BUDGET" in reasons[4] and "missing DESTINATION BUDGET" in reasons[4]


def test_parse_rejects_wrong_header() -> None:
    with pytest.raises(CsvParseError, match="header"):
        parse_transactions_csv("foo,bar\n1,2\n")


def test_parse_rejects_empty_file() -> None:
    with pytest.raises(CsvParseError, match="empty"):
        parse_transactions_csv("")


def test_suggest_location_type() -> None:
    assert suggest_location_type("Expense") == LocationType.EXPENSE
    assert suggest_location_type("INCOME") == LocationType.INCOME
    assert suggest_location_type("Gcash") == LocationType.INTERNAL
    assert suggest_location_type("BPI Credit Card") == LocationType.INTERNAL


def test_natural_key_shape_matches_stored_rows() -> None:
    text = f"{HEADER}\n2022-11-22,43403.41,Adjustment,Adjustment Source,Unallocated,BDO,\n"
    row = parse_transactions_csv(text).rows[0]
    key = natural_key(row, "USD")
    assert key == (
        row.transaction_date.date(),
        "43403.41",
        "USD",
        "Adjustment Source",
        "Adjustment",
        "BDO",
        "Unallocated",
        "",
    )


def test_serialise_round_trip() -> None:
    rows = [
        ExportRow(
            transaction_date=parse_transactions_csv(
                f"{HEADER}\n2022-11-22,43403.41,Adjustment,Adjustment Source,Unallocated,BDO,\n"
            ).rows[0].transaction_date,
            amount=43403.41,
            source_location_name="Adjustment Source",
            source_budget_name="Adjustment",
            destination_location_name="BDO",
            destination_budget_name="Unallocated",
            description=None,
        )
    ]
    output = serialise_transactions_csv(rows)
    assert output.splitlines()[0] == HEADER
    assert output.splitlines()[1] == "2022-11-22,43403.41,Adjustment,Adjustment Source,Unallocated,BDO,"
    reparsed = parse_transactions_csv(output)
    assert len(reparsed.rows) == 1
    assert reparsed.rows[0].amount == Decimal("43403.41")
    assert reparsed.rows[0].description is None
    assert reparsed.rows[0].source_location == "Adjustment Source"


def test_serialise_quotes_notes_with_commas() -> None:
    row = ExportRow(
        transaction_date=parse_transactions_csv(f"{HEADER}\n2024-06-23,10.0,A,B,C,D,\n").rows[0].transaction_date,
        amount=10.0,
        source_location_name="A",
        source_budget_name="B",
        destination_location_name="C",
        destination_budget_name="D",
        description="coffee, beans",
    )
    output = serialise_transactions_csv([row])
    assert '"coffee, beans"' in output
    reparsed = parse_transactions_csv(output).rows[0]
    assert reparsed.description == "coffee, beans"
    assert reparsed.amount == Decimal("10.00")
