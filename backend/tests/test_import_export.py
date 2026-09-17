"""Service and API tests for CSV import/export of transactions."""
from __future__ import annotations

import json

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.services.pb_service import LedgerService
from tests.fakes import USER_ID, seed_transaction

HEADER = "DATE,AMOUNT,SOURCE BUDGET,SOURCE LOCATION,DESTINATION BUDGET,DESTINATION LOCATION,NOTE"


def _csv(*rows: str) -> bytes:
    return (HEADER + "\n" + "\n".join(rows)).encode("utf-8")


def _service(pb) -> LedgerService:
    return LedgerService(client=pb, user_id=USER_ID)


def test_gate_default_skips_rows_on_or_before_the_last_ledger_date(pb) -> None:
    seed_transaction(pb, "existing", "10.00", "loc-1", "loc-2", transaction_date="2024-06-23 00:00:00.000Z")
    content = _csv(
        "2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart",  # same day as last
        "2024-06-24,30.0,Weekly Budget,Gcash,Weekly Budget,Expense,lunch",  # next day: importable
    )
    service = _service(pb)

    preview = service.import_preview(content, "transactions.csv")
    assert preview.last_transaction_date is not None
    assert preview.last_transaction_date.date().isoformat() == "2024-06-23"
    assert preview.rows_to_create == 1
    assert preview.rows_to_skip_before_last == 1
    assert preview.rows_to_skip_duplicates == 0

    result = service.import_csv(content)
    assert result.created == 1
    assert result.skipped_before_last == 1
    assert result.skipped_duplicates == 0
    imported = [row for row in pb.collection("entries").get_full_list() if row["id"] != "existing"]
    assert [row["note"] for row in imported] == ["lunch"]


def test_gate_disabled_imports_rows_before_the_last_ledger_date(pb) -> None:
    seed_transaction(pb, "existing", "10.00", "loc-1", "loc-2", transaction_date="2024-06-23 00:00:00.000Z")
    content = _csv("2024-06-20,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart")
    service = _service(pb)

    preview = service.import_preview(content, "transactions.csv", only_after_last=False)
    assert preview.rows_to_create == 1
    assert preview.rows_to_skip_before_last == 0
    assert preview.last_transaction_date is None

    result = service.import_csv(content, only_after_last=False)
    assert result.created == 1
    assert result.skipped_before_last == 0


def test_gate_is_a_no_op_when_the_ledger_is_empty(pb) -> None:
    content = _csv("2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart")
    preview = _service(pb).import_preview(content, "transactions.csv")
    assert preview.rows_to_create == 1
    assert preview.rows_to_skip_before_last == 0
    assert preview.last_transaction_date is None

    result = _service(pb).import_csv(content)
    assert result.created == 1
    assert result.skipped_before_last == 0


def test_gate_only_after_last_compares_calendar_dates(pb) -> None:
    # The latest ledger entry is late on Jun 23; an entry earlier the same
    # day must still be excluded because the whole last day is dropped.
    seed_transaction(pb, "existing", "10.00", "loc-1", "loc-2", transaction_date="2024-06-23 23:59:00.000Z")
    content = _csv("2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart")
    result = _service(pb).import_csv(content)
    assert result.created == 0
    assert result.skipped_before_last == 1


def test_import_preview_defaults_the_gate_on_through_the_api(api_client: TestClient, pb) -> None:
    seed_transaction(pb, "existing", "10.00", "loc-1", "loc-2", transaction_date="2024-06-23 00:00:00.000Z")
    content = _csv("2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart")
    response = api_client.post(
        "/api/v1/entries/import/preview", files={"file": ("migration.csv", content, "text/csv")}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["rows_to_create"] == 0
    assert body["rows_to_skip_before_last"] == 1
    assert body["last_transaction_date"].startswith("2024-06-23")


def test_import_api_flag_disables_the_gate(api_client: TestClient, pb) -> None:
    seed_transaction(pb, "existing", "10.00", "loc-1", "loc-2", transaction_date="2024-06-23 00:00:00.000Z")
    content = _csv("2024-06-20,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart")
    imported = api_client.post(
        "/api/v1/entries/import",
        files={"file": ("migration.csv", content, "text/csv")},
        data={"only_after_last": "false"},
    )
    assert imported.status_code == 200
    assert imported.json()["created"] == 1
    assert imported.json()["skipped_before_last"] == 0


def test_import_preview_reports_new_nodes(pb) -> None:
    content = _csv(
        "2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart",
        "2024-06-23,2000.0,Payroll,Income,Payroll,Gcash,salary",
    )
    preview = _service(pb).import_preview(content, "transactions.csv")

    assert preview.file_name == "transactions.csv"
    assert preview.total_rows == 2
    assert preview.rows_to_create == 2
    assert preview.rows_to_skip_duplicates == 0
    assert preview.rows_to_skip_zero == 0
    assert preview.invalid_rows == []
    assert preview.existing_locations == []
    assert [(plan.name, plan.suggested_type.value) for plan in preview.new_locations] == [
        ("Gcash", "internal"),
        ("Expense", "expense"),
        ("Income", "income"),
    ]
    assert preview.budgets_to_create == ["Weekly Budget", "Payroll"]


def test_import_commit_creates_nodes_and_transactions(pb) -> None:
    content = _csv(
        "2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart",
        "2024-06-23,2000.0,Payroll,Income,Payroll,Gcash,salary",
    )
    service = _service(pb)
    result = service.import_csv(content)

    assert result.created == 2
    assert result.failed == []
    assert result.skipped_zero == 0
    assert result.skipped_duplicates == 0
    assert result.created_locations == ["Gcash", "Expense", "Income"]
    assert result.created_budgets == ["Weekly Budget", "Payroll"]

    types = {record["name"]: record["type"] for record in pb.collection("locations").get_full_list()}
    assert types == {"Gcash": "internal", "Expense": "expense", "Income": "income"}
    assert len(pb.collection("entries").get_full_list()) == 2

    # Re-importing the same content is a no-op thanks to the natural key.
    # The date gate is disabled so duplicate detection is what's exercised.
    second = service.import_csv(content, only_after_last=False)
    assert second.created == 0
    assert second.skipped_duplicates == 2
    assert second.skipped_before_last == 0
    assert second.created_locations == []
    assert second.created_budgets == []
    assert len(pb.collection("entries").get_full_list()) == 2


def test_import_respects_type_overrides(pb) -> None:
    content = _csv("2022-11-22,43403.41,Adjustment,Adjustment Source,Unallocated,BDO,")
    result = _service(pb).import_csv(content, {"Adjustment Source": "income"})
    assert result.created == 1
    assert result.failed == []

    records = {record["name"]: record["type"] for record in pb.collection("locations").get_full_list()}
    assert records == {"Adjustment Source": "income", "BDO": "internal"}


def test_import_rejects_conflicting_type_override(seeded_pb) -> None:
    content = _csv("2024-06-23,10.0,Weekly Budget,Checking,Weekly Budget,Shops,lunch")
    with pytest.raises(HTTPException) as exc:
        _service(seeded_pb).import_csv(content, {"Checking": "income"})
    assert exc.value.status_code == 400
    assert "already exists" in str(exc.value.detail)


def test_import_rejects_unknown_type_override(pb) -> None:
    content = _csv("2024-06-23,10.0,Weekly Budget,Gcash,Weekly Budget,Expense,lunch")
    with pytest.raises(HTTPException) as exc:
        _service(pb).import_csv(content, {"Gcash": "vault"})
    assert exc.value.status_code == 400
    assert "Unknown location type" in str(exc.value.detail)


def test_import_skips_zero_rows_and_reports_invalid(pb) -> None:
    content = _csv(
        "2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart",
        "2024-04-28,0.0,Unallocated,Gcash,Unallocated,Splitwise,lunch",
        "2024-06-23,10.0,Weekly Budget,Gcash,Weekly Budget,,",
    )
    result = _service(pb).import_csv(content)

    assert result.created == 1
    assert result.skipped_zero == 1
    assert len(result.failed) == 1
    assert result.failed[0].row_number == 4
    assert "missing DESTINATION LOCATION" in result.failed[0].reason


def test_import_cleans_location_and_budget_names_from_csv(pb) -> None:
    content = _csv("2024-06-23,50.0,Weekly   Budget,Gcash   ,Weekly   Budget,Expense !!,alfamart")
    service = _service(pb)

    preview = service.import_preview(content, "dirty.csv")
    assert [(plan.name, plan.suggested_type.value) for plan in preview.new_locations] == [
        ("Gcash", "internal"),
        ("Expense", "expense"),
    ]
    assert preview.budgets_to_create == ["Weekly Budget"]

    result = service.import_csv(content)
    assert result.created == 1
    names = {record["name"] for record in pb.collection("locations").get_full_list()}
    assert names == {"Gcash", "Expense"}
    assert {record["name"] for record in pb.collection("budgets").get_full_list()} == {"Weekly Budget"}

    # Re-importing the same (dirty) file is recognised thanks to cleaned keys.
    second = service.import_csv(content, only_after_last=False)
    assert second.created == 0
    assert second.skipped_duplicates == 1


def test_import_reports_ledger_invalid_rows(pb) -> None:
    # Income -> expense without touching an internal account is not a movement.
    content = _csv("2024-06-23,100.0,Weekly Budget,Income,Weekly Budget,Expense,lunch")
    result = _service(pb).import_csv(content, {"Income": "income", "Expense": "expense"})
    assert result.created == 0
    assert len(result.failed) == 1
    assert "internal" in result.failed[0].reason


def test_export_round_trip_via_service(seeded_pb, seeded_user: dict[str, str]) -> None:
    pb = seeded_pb
    seed_transaction(
        pb,
        "tx-a",
        "10.00",
        seeded_user["checking"],
        seeded_user["shops"],
        transaction_date="2026-01-10 00:00:00.000Z",
        source_budget=seeded_user["available"],
        destination_budget=seeded_user["food"],
    )
    seed_transaction(
        pb,
        "tx-b",
        "12.50",
        seeded_user["checking"],
        seeded_user["shops"],
        transaction_date="2026-01-20 00:00:00.000Z",
        source_budget=seeded_user["available"],
        destination_budget=seeded_user["food"],
    )
    # A different tenant's transaction must never leak into the export.
    seed_transaction(pb, "tx-foreign", "99.00", "loc-foreign", "loc-foreign", user="user-other", source_budget="bud-foreign")

    text = _service(pb).export_entries_csv()
    lines = text.splitlines()
    assert lines[0] == HEADER
    assert len(lines) == 3  # header + two rows

    from app.services.csv_io import parse_transactions_csv

    parsed = parse_transactions_csv(text)
    # Newest transaction_date first.
    assert [row.transaction_date.date().isoformat() for row in parsed.rows] == ["2026-01-20", "2026-01-10"]
    assert parsed.rows[0].source_location == "Checking"
    assert parsed.rows[0].destination_location == "Shops"
    assert [row.description for row in parsed.rows] == [None, None]


def test_export_and_import_round_trip_through_api(api_client: TestClient, pb) -> None:
    content = _csv(
        "2024-06-23,50.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart",
        "2024-06-23,2000.0,Payroll,Income,Payroll,Gcash,salary",
    )
    preview = api_client.post(
        "/api/v1/entries/import/preview", files={"file": ("migration.csv", content, "text/csv")}
    )
    assert preview.status_code == 200
    body = preview.json()
    assert body["rows_to_create"] == 2
    assert [plan["name"] for plan in body["new_locations"]] == ["Gcash", "Expense", "Income"]

    imported = api_client.post(
        "/api/v1/entries/import",
        files={"file": ("migration.csv", content, "text/csv")},
        data={"location_types": json.dumps({"Income": "income", "Expense": "expense"})},
    )
    assert imported.status_code == 200
    assert imported.json()["created"] == 2
    assert imported.json()["failed"] == []

    exported = api_client.get("/api/v1/entries/export")
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/csv")
    assert "attachment" in exported.headers["content-disposition"]
    assert exported.text.splitlines()[0] == HEADER
    assert len(exported.text.splitlines()) == 3

    listed = api_client.get("/api/v1/entries").json()
    assert len(listed) == 2
    assert {transaction["description"] for transaction in listed} == {"alfamart", "salary"}


def test_import_structural_error_via_api(api_client: TestClient) -> None:
    response = api_client.post(
        "/api/v1/entries/import/preview", files={"file": ("bad.csv", b"col1,col2\n1,2\n", "text/csv")}
    )
    assert response.status_code == 400
    assert "header" in response.json()["detail"]


def _seed_currencies(pb) -> None:
    pb.seed("commodities", id="c-usd", symbol="USD", name="US Dollar", kind="currency", precision=2)
    pb.seed("commodities", id="c-php", symbol="PHP", name="Philippine Peso", kind="currency", precision=2)
    pb.seed("users", id=USER_ID, email="owner@example.com", base_currency="USD")


def test_import_tags_rows_with_the_source_commodity(pb) -> None:
    _seed_currencies(pb)
    content = _csv("2024-06-23,1500.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart")
    service = _service(pb)

    preview = service.import_preview(content, "f.csv", commodity="PHP")
    assert preview.commodity == "PHP"

    result = service.import_csv(content, commodity="PHP")
    assert result.created == 1
    assert result.commodity == "PHP"
    lines = pb.collection("journal").store
    assert lines and all(line["commodity"] == "c-php" for line in lines)


def test_import_defaults_to_the_base_commodity(pb) -> None:
    _seed_currencies(pb)
    content = _csv("2024-06-23,10.0,Weekly Budget,Gcash,Weekly Budget,Expense,coffee")
    result = _service(pb).import_csv(content)
    assert result.commodity == "USD"
    assert all(line["commodity"] == "c-usd" for line in pb.collection("journal").store)


def test_import_dedup_distinguishes_commodities(pb) -> None:
    _seed_currencies(pb)
    content = _csv("2024-06-23,100.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart")
    service = _service(pb)

    first = service.import_csv(content, commodity="USD")
    assert first.created == 1
    # Same amount/nodes/note but a different commodity is a distinct movement.
    second = service.import_csv(content, only_after_last=False, commodity="PHP")
    assert second.created == 1
    assert second.skipped_duplicates == 0


def test_import_rejects_an_unknown_commodity(pb) -> None:
    _seed_currencies(pb)
    content = _csv("2024-06-23,10.0,Weekly Budget,Gcash,Weekly Budget,Expense,coffee")
    with pytest.raises(HTTPException) as exc:
        _service(pb).import_csv(content, commodity="XXX")
    assert exc.value.status_code == 400


def test_import_commodity_via_api(api_client: TestClient, pb) -> None:
    _seed_currencies(pb)
    content = _csv("2024-06-23,1500.0,Weekly Budget,Gcash,Weekly Budget,Expense,alfamart")
    response = api_client.post(
        "/api/v1/entries/import",
        files={"file": ("f.csv", content, "text/csv")},
        data={"commodity": "PHP"},
    )
    assert response.status_code == 200
    assert response.json()["commodity"] == "PHP"
    assert all(line["commodity"] == "c-php" for line in pb.collection("journal").store)


def _count_full_list_calls(pb, counters: dict[str, int]) -> list[tuple[object, object]]:
    """Wrap each collection's ``get_full_list`` so full scans can be counted."""
    originals: list[tuple[object, object]] = []
    for name in ("entries", "journal", "locations", "budgets", "commodities", "prices"):
        collection = pb.collection(name)
        real = collection.get_full_list

        def counted(*args, __real=real, __name=name, **kwargs):
            counters[__name] = counters.get(__name, 0) + 1
            return __real(*args, **kwargs)

        originals.append((collection, real))
        collection.get_full_list = counted
    return originals


def test_import_does_not_scan_collections_per_row(pb) -> None:
    """Regression guard: importing N rows must not cost O(N) full-list reads.

    The original implementation rebuilt locations, budgets, commodities, the
    price book and every journal line for *each* row, which made large imports
    run for minutes and block the single API worker.
    """
    counts: list[dict[str, int]] = []

    def import_rows(rows: int, first_day: int) -> int:
        counters: dict[str, int] = {}
        originals = _count_full_list_calls(pb, counters)
        try:
            content = _csv(
                *[
                    f"2024-06-{first_day + offset:02d},10.0,Weekly Budget,Gcash,Expense,Expense,row {first_day + offset}"
                    for offset in range(rows)
                ]
            )
            result = _service(pb).import_csv(content, only_after_last=False)
        finally:
            for collection, real in originals:
                collection.get_full_list = real
        counts.append(counters)
        return result.created

    assert import_rows(5, first_day=1) == 5
    assert import_rows(25, first_day=6) == 25

    # Five times the rows must not mean more full-collection scans.
    assert sum(counts[0].values()) == sum(counts[1].values())
    assert sum(counts[1].values()) <= 12


def test_import_reports_progress_to_the_callback(pb) -> None:
    content = _csv(
        *[
            f"2024-06-{day:02d},10.0,Weekly Budget,Gcash,Expense,Expense,row {day}"
            for day in range(1, 6)
        ]
    )
    seen: list[tuple[int, int]] = []

    result = _service(pb).import_csv(
        content, only_after_last=False, on_progress=lambda done, total: seen.append((done, total))
    )

    assert result.created == 5
    assert seen[0] == (0, 5)
    assert seen[-1] == (5, 5)
    assert [done for done, _ in seen] == sorted(done for done, _ in seen)


def test_streaming_import_endpoint_emits_progress_and_result(api_client: TestClient, pb) -> None:
    content = _csv(
        *[
            f"2024-06-{day:02d},10.0,Weekly Budget,Gcash,Expense,Expense,row {day}"
            for day in range(1, 4)
        ]
    )
    response = api_client.post(
        "/api/v1/entries/import/stream",
        files={"file": ("f.csv", content, "text/csv")},
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events = [
        json.loads(line[len("data:") :])
        for line in response.text.splitlines()
        if line.startswith("data:")
    ]
    assert events[0]["type"] == "start"

    progress = [event for event in events if event["type"] == "progress"]
    assert progress[0]["total"] == 3
    assert progress[-1]["done"] == 3

    assert events[-1]["type"] == "result"
    assert events[-1]["result"]["created"] == 3
