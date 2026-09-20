"""Parser and import tests for the Money Manager workbook importer."""
from __future__ import annotations

import io
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.models.domain import LocationType
from app.models.schemas import BudgetCreate, EntryCreate, LocationCreate
from app.services.money_manager_io import (
    MONEY_MANAGER_HEADER,
    MoneyManagerParseError,
    parse_money_manager_xlsx,
)
from app.services.pb_service import LedgerService
from tests.fakes import USER_ID, seed_transaction

EXPENSE_ROW = ("Gcash", "🍜 Weekly Budget", None, "alfamart", 50.0, "Exp.")
INCOME_ROW = ("BPI", "💰 adi payroll", None, "payroll", 21386.65, "Income")
TRANSFER_OUT_ROW = ("Gcash", "Splitwise", None, "share", 183.5, "Transfer-Out")
TRANSFER_IN_ROW = ("Splitwise", "Gcash", None, "share", 183.5, "Transfer-In")


def _sheet_rows(*data_rows: tuple) -> list[list[object]]:
    header = list(MONEY_MANAGER_HEADER)
    # Money Manager also exports trailing columns; only the first seven matter.
    header += ["Description", "Amount", "Currency", "Accounts"]
    rows = [header]
    for index, data in enumerate(data_rows):
        date = data[0] if data[0] is not None else datetime(2025, 5, 16, 11, 37, 21)
        rows.append([date, *data[1:]])
    return rows


def _xlsx_bytes(*data_rows: tuple) -> bytes:
    import openpyxl

    workbook = openpyxl.Workbook()
    worksheet = workbook.active
    worksheet.title = "Sheet1"
    for cells in _sheet_rows(*data_rows):
        worksheet.append(cells)
    buffer = io.BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def test_money_manager_rows_parse_like_the_reference_transform() -> None:
    content = _xlsx_bytes(
        (None, *EXPENSE_ROW),
        (None, *INCOME_ROW),
        (None, *TRANSFER_OUT_ROW),
        (None, *TRANSFER_IN_ROW),
    )
    parsed = parse_money_manager_xlsx(content)

    assert parsed.issues == []
    assert parsed.zero_row_numbers == []
    # Transfer-In is a mirror of Transfer-Out and must be dropped.
    assert len(parsed.rows) == 3

    expense, income, transfer = parsed.rows
    assert expense.row_number == 2
    assert expense.transaction_date == datetime(2025, 5, 16, 12, tzinfo=UTC)
    assert expense.amount == Decimal("50.00")
    assert expense.source_budget == "Weekly Budget"  # icon prefix stripped
    assert expense.source_location == "Gcash"
    assert expense.destination_budget == "Weekly Budget"
    assert expense.destination_location == "Expense"
    assert expense.description == "alfamart"

    assert income.source_budget == "Payroll"
    assert income.source_location == "Income"
    assert income.destination_budget == "Unallocated"
    assert income.destination_location == "BPI"
    assert income.description == "payroll"

    assert transfer.source_budget == "Unallocated"
    assert transfer.source_location == "Gcash"
    assert transfer.destination_budget == "Unallocated"
    assert transfer.destination_location == "Splitwise"
    assert transfer.description == "share"


def test_money_manager_parse_rejects_wrong_file_and_header() -> None:
    with pytest.raises(MoneyManagerParseError, match="not a valid .xlsx"):
        parse_money_manager_xlsx(b"this is not an xlsx file")

    import openpyxl

    workbook = openpyxl.Workbook()
    worksheet = workbook.active
    worksheet.append([f"{name}s" for name in MONEY_MANAGER_HEADER])
    worksheet.append([datetime(2025, 5, 16, 11, 37, 21), *EXPENSE_ROW])
    buffer = io.BytesIO()
    workbook.save(buffer)

    with pytest.raises(MoneyManagerParseError, match="does not look like a Money Manager export"):
        parse_money_manager_xlsx(buffer.getvalue())


def test_money_manager_parse_reports_bad_rows() -> None:
    content = _xlsx_bytes(
        ("not-a-date", *EXPENSE_ROW),
        (datetime(2025, 5, 1, 10, 0), "Gcash", "🍜 Weekly Budget", None, "note", "nope", "Exp."),
        (datetime(2025, 5, 2, 10, 0), "Gcash", "🍜 Weekly Budget", None, "zero", 0.0, "Exp."),
    )
    parsed = parse_money_manager_xlsx(content)

    assert len(parsed.rows) == 0
    assert parsed.zero_row_numbers == [4]
    assert [(issue.row_number, issue.reason) for issue in parsed.issues] == [
        (2, "invalid DATE 'not-a-date'"),
        (3, "invalid AMOUNT 'nope'"),
    ]


def _service(pb) -> LedgerService:
    return LedgerService(client=pb, user_id=USER_ID)


def test_money_manager_gate_only_after_last_by_default(pb) -> None:
    seed_transaction(
        pb,
        "existing",
        "50.00",
        "loc-expense",
        "loc-expense",
        transaction_date="2025-05-15 00:00:00.000Z",
        source_budget="bud-weekly",
        destination_budget="bud-weekly",
    )
    expense = (
        "2025-05-14",
        "Gcash",
        "Weekly Budget",
        None,
        "alfamart",
        50.0,
        "Exp.",
    )
    content = _xlsx_bytes(expense)
    service = _service(pb)

    preview = service.money_manager_preview(content, "2025-05.xlsx")
    assert preview.rows_to_skip_before_last == 1
    assert preview.rows_to_create == 0
    assert preview.last_transaction_date.date().isoformat() == "2025-05-15"

    result = service.import_money_manager(content)
    assert result.created == 0
    assert result.skipped_before_last == 1


def test_money_manager_preview_lists_nodes_to_create(pb) -> None:
    content = _xlsx_bytes(
        (None, *EXPENSE_ROW),
        (None, *INCOME_ROW),
        (None, *TRANSFER_OUT_ROW),
    )
    preview = _service(pb).money_manager_preview(content, "2025.xlsx")

    assert preview.file_name == "2025.xlsx"
    assert preview.total_rows == 3
    assert preview.rows_to_create == 3
    assert preview.rows_to_skip_duplicates == 0
    assert preview.invalid_rows == []
    assert [(plan.name, plan.suggested_type.value) for plan in preview.new_locations] == [
        ("Gcash", "internal"),
        ("Expense", "expense"),
        ("Income", "income"),
        ("BPI", "internal"),
        ("Splitwise", "internal"),
    ]
    assert preview.budgets_to_create == ["Weekly Budget", "Payroll", "Unallocated"]


def test_money_manager_import_creates_nodes_and_transactions(pb) -> None:
    content = _xlsx_bytes(
        (None, *EXPENSE_ROW),
        (None, *INCOME_ROW),
        (None, *TRANSFER_OUT_ROW),
        (None, *TRANSFER_IN_ROW),  # mirror dropped
    )
    service = _service(pb)
    result = service.import_money_manager(content)

    assert result.created == 3
    assert result.failed == []
    assert result.skipped_zero == 0
    assert result.skipped_duplicates == 0

    entry_count = len(pb.collection("entries").get_full_list())
    assert entry_count == 3

    # Re-importing the same workbook is a no-op thanks to the natural key.
    # The date gate is disabled so duplicate detection is what's exercised.
    second = service.import_money_manager(content, only_after_last=False)
    assert second.created == 0
    assert second.skipped_duplicates == 3
    assert second.skipped_before_last == 0
    assert len(pb.collection("entries").get_full_list()) == 3


def test_money_manager_import_matches_an_existing_movement(pb) -> None:
    """A movement already recorded is recognised by the natural key on import."""
    service = _service(pb)
    gcash = service.create_location(LocationCreate(name="Gcash", type=LocationType.INTERNAL))
    expense = service.create_location(LocationCreate(name="Expense", type=LocationType.EXPENSE))
    budget = service.create_budget(BudgetCreate(name="Weekly Budget"))
    service.create_entry(
        EntryCreate(
            transaction_date=datetime(2025, 5, 16, 12, tzinfo=UTC),
            amount=Decimal("50.00"),
            source_location=gcash.id,
            source_budget=budget.id,
            destination_location=expense.id,
            destination_budget=budget.id,
            description="alfamart",
        )
    )

    xlsx_content = _xlsx_bytes((None, *EXPENSE_ROW))
    # Disable the date gate so the natural-key match is what runs.
    result = service.import_money_manager(xlsx_content, only_after_last=False)
    assert result.created == 0
    assert result.skipped_duplicates == 1
    assert result.skipped_before_last == 0


def test_money_manager_import_rejects_bad_file_via_api(api_client) -> None:
    response = api_client.post(
        "/api/v1/entries/import/money-manager/preview",
        files={"file": ("broken.xlsx", b"not an xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert response.status_code == 400
    assert "not a valid .xlsx" in response.json()["detail"]


def test_money_manager_import_through_api(api_client) -> None:
    content = _xlsx_bytes(
        (None, *EXPENSE_ROW),
        (None, *INCOME_ROW),
    )
    preview = api_client.post(
        "/api/v1/entries/import/money-manager/preview",
        files={"file": ("money.xlsx", content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert preview.status_code == 200
    assert preview.json()["rows_to_create"] == 2

    imported = api_client.post(
        "/api/v1/entries/import/money-manager",
        files={"file": ("money.xlsx", content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
    )
    assert imported.status_code == 200
    assert imported.json()["created"] == 2
    assert imported.json()["failed"] == []


def test_money_manager_import_respects_location_type_overrides(api_client) -> None:
    content = _xlsx_bytes((None, *EXPENSE_ROW))
    response = api_client.post(
        "/api/v1/entries/import/money-manager",
        files={"file": ("money.xlsx", content, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        data={"location_types": '{"Gcash": "vault"}'},
    )
    assert response.status_code == 400
    assert "Unknown location type" in response.json()["detail"]


def test_http_400_translation_of_money_manager_parse_error(pb) -> None:
    service = _service(pb)
    with pytest.raises(HTTPException) as exc_info:
        service.money_manager_preview(b"junk", "bad.xlsx")
    assert exc_info.value.status_code == 400
    assert "not a valid .xlsx" in str(exc_info.value.detail)
