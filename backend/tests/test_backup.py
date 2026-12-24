"""Round-trip and safety tests for the full-account backup / restore flow."""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.models.domain import LocationType
from app.models.schemas import BudgetCreate, EntryCreate, LocationCreate
from app.services import backup as backup_io
from app.services.backup import (
    BackupBudget,
    BackupBundle,
    BackupEntry,
    BackupLocation,
    BackupPosting,
    BackupProfile,
)
from app.services.pb_service import LedgerService
from tests.fakes import USER_ID


def _service(pb) -> LedgerService:
    return LedgerService(client=pb, user_id=USER_ID)


def _catalogue(pb) -> None:
    pb.seed("commodities", id="com-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2, source="open_er_api", ref="USD")
    pb.seed("commodities", id="com-php", user=USER_ID, symbol="PHP", name="Peso", kind="currency", precision=2, source="open_er_api", ref="PHP")


def _user(pb, **fields) -> None:
    pb.seed("users", id=USER_ID, email="owner@example.com", base_currency="USD", **fields)


def _build_account(service: LedgerService) -> dict[str, str]:
    checking = service.create_location(LocationCreate(name="Checking", type=LocationType.INTERNAL))
    salary = service.create_location(LocationCreate(name="Salary", type=LocationType.INCOME))
    shops = service.create_location(LocationCreate(name="Shops", type=LocationType.EXPENSE))
    reconciler = service.create_location(
        LocationCreate(name="Reconciler", type=LocationType.SYSTEM)
    )
    available = service.create_budget(BudgetCreate(name="Available"))
    food = service.create_budget(BudgetCreate(name="Food", parent=available.id))
    service.create_entry(
        EntryCreate(
            transaction_date=datetime(2026, 1, 15, tzinfo=UTC),
            amount=Decimal("100.00"),
            source_location=salary.id,
            source_budget=available.id,
            destination_location=checking.id,
            destination_budget=available.id,
            description="pay",
        )
    )
    service.create_entry(
        EntryCreate(
            transaction_date=datetime(2026, 1, 16, tzinfo=UTC),
            amount=Decimal("25.50"),
            source_location=checking.id,
            source_budget=food.id,
            destination_location=shops.id,
            destination_budget=food.id,
            description="lunch",
        )
    )
    service.set_manual_price("com-php", datetime(2026, 1, 16, tzinfo=UTC), Decimal("0.017"))
    return {
        "checking": checking.id,
        "salary": salary.id,
        "shops": shops.id,
        "reconciler": reconciler.id,
        "available": available.id,
        "food": food.id,
    }


def test_export_backup_captures_the_whole_account(pb) -> None:
    _catalogue(pb)
    _user(pb)
    service = _service(pb)
    ids = _build_account(service)

    bundle = backup_io.decode(service.export_backup())

    assert bundle.format == backup_io.FORMAT
    assert bundle.profile.base_currency == "USD"
    assert {item.name for item in bundle.locations} == {"Checking", "Salary", "Shops", "Reconciler"}
    assert {item.name: item.parent for item in bundle.budgets} == {
        "Available": None,
        "Food": "Available",
    }
    assert len(bundle.entries) == 2
    postings = {posting.location for entry in bundle.entries for posting in entry.postings}
    assert postings == {"Checking", "Salary", "Shops"}
    assert [price.commodity for price in bundle.prices] == ["PHP"]
    # Natural keys only: no PocketBase ids leak into the bundle.
    assert ids["checking"] not in {item.name for item in bundle.locations}
    assert bundle.counts["entries"] == 2


def test_restore_replaces_the_account_and_round_trips(pb) -> None:
    _catalogue(pb)
    _user(pb)
    service = _service(pb)
    ids = _build_account(service)
    bundle = service.export_backup()

    # Mutate the account, then restore the snapshot over it.
    junk = service.create_location(LocationCreate(name="Junk", type=LocationType.INTERNAL))
    service.create_budget(BudgetCreate(name="Junk Budget"))
    service.create_entry(
        EntryCreate(
            transaction_date=datetime(2026, 2, 1, tzinfo=UTC),
            amount=Decimal("1.00"),
            source_location=ids["checking"],
            source_budget=ids["available"],
            destination_location=junk.id,
            destination_budget=ids["available"],
            description="later",
        )
    )
    assert len(service.list_entries()) == 3

    result = service.restore_backup(bundle)

    assert result.created_entries == 2
    assert result.created_locations == 4
    assert result.created_budgets == 2
    assert result.created_prices == 1
    assert result.failed == []

    names = {location.name for location in service.load_locations()}
    assert names == {"Checking", "Salary", "Shops", "Reconciler"}
    assert "Junk" not in names
    budget_names = {budget.name for budget in service.load_budgets()}
    assert budget_names == {"Available", "Food"}

    entries = service.list_entries()
    assert len(entries) == 2
    assert {entry.description for entry in entries} == {"pay", "lunch"}

    prices = service.list_prices()
    assert len(prices) == 1
    assert prices[0].symbol == "PHP"


def test_restore_remaps_reconciliation_settings_by_name(pb) -> None:
    _catalogue(pb)
    _user(
        pb,
        reconcile_location="loc-1",
        reconcile_budget="bud-1",
        reconcile_date="2026-02-01 00:00:00.000Z",
    )
    service = _service(pb)
    ids = _build_account(service)
    # Point the saved reconciliation at the real nodes before exporting.
    service.client.collection("users").update(
        USER_ID,
        {
            "reconcile_location": ids["reconciler"],
            "reconcile_budget": ids["available"],
            "reconcile_date": "2026-02-01 00:00:00.000Z",
        },
    )
    bundle = service.export_backup()

    service.restore_backup(bundle)

    location_id, budget_id, when = service.reconcile_settings()
    assert service.get_location(location_id).name == "Reconciler"
    assert service.get_budget(budget_id).name == "Available"
    assert when.date().isoformat() == "2026-02-01"


def test_backup_carries_and_restores_feed_api_keys(pb) -> None:
    _catalogue(pb)
    _user(pb, coingecko_api_key="CG-original")
    service = _service(pb)
    _build_account(service)

    bundle = service.export_backup()
    decoded = backup_io.decode(bundle)
    assert decoded.profile.feed_api_keys == {"coingecko": "CG-original"}

    # Change the key, then restore the snapshot over it.
    pb.collection("users").update(USER_ID, {"coingecko_api_key": "CG-changed"})
    service.restore_backup(bundle)
    assert pb.collection("users").get_one(USER_ID)["coingecko_api_key"] == "CG-original"


def test_restore_clears_feed_api_keys_when_the_backup_has_none(pb) -> None:
    _catalogue(pb)
    _user(pb, coingecko_api_key="")
    service = _service(pb)
    _build_account(service)
    bundle = service.export_backup()
    assert backup_io.decode(bundle).profile.feed_api_keys == {"coingecko": ""}

    # The account gains a key after the backup was taken; restoring wipes it.
    pb.collection("users").update(USER_ID, {"coingecko_api_key": "CG-later"})
    service.restore_backup(bundle)
    assert pb.collection("users").get_one(USER_ID)["coingecko_api_key"] == ""


def test_restore_preview_lists_feed_api_keys(pb) -> None:
    _catalogue(pb)
    _user(pb, coingecko_api_key="CG-original")
    service = _service(pb)
    _build_account(service)

    preview = service.restore_preview(service.export_backup())
    assert preview.feed_api_keys == ["coingecko"]

    pb.collection("users").update(USER_ID, {"coingecko_api_key": ""})
    preview = _service(pb).restore_preview(service.export_backup())
    assert preview.feed_api_keys == []


def test_restore_aborts_on_undefined_commodity_reference(pb) -> None:
    _catalogue(pb)
    _user(pb)
    service = _service(pb)
    bundle = BackupBundle(
        exported_at=datetime(2026, 1, 1, tzinfo=UTC),
        commodities=[],
        locations=[BackupLocation(name="Checking", type=LocationType.INTERNAL)],
        budgets=[BackupBudget(name="Available")],
        entries=[
            BackupEntry(
                date=datetime(2026, 1, 1, tzinfo=UTC),
                postings=[
                    BackupPosting(location="Checking", budget="Available", commodity="ZZZ", qty="1")
                ],
            )
        ],
    )
    with pytest.raises(HTTPException) as exc_info:
        service.restore_backup(backup_io.encode(bundle))
    assert exc_info.value.status_code == 400
    assert "ZZZ" in str(exc_info.value.detail)
    # Nothing was deleted.
    assert pb.collection("commodities").get_full_list() != []


def test_restore_aborts_on_unknown_ledger_node(pb) -> None:
    _catalogue(pb)
    _user(pb)
    service = _service(pb)
    bundle = BackupBundle(
        exported_at=datetime(2026, 1, 1, tzinfo=UTC),
        profile=BackupProfile(base_currency="USD"),
        locations=[BackupLocation(name="Checking", type=LocationType.INTERNAL)],
        budgets=[],
        entries=[
            BackupEntry(
                date=datetime(2026, 1, 1, tzinfo=UTC),
                postings=[BackupPosting(location="Ghost", budget="Nowhere", qty="1")],
            )
        ],
    )
    with pytest.raises(HTTPException) as exc_info:
        service.restore_backup(backup_io.encode(bundle))
    assert exc_info.value.status_code == 400
    assert "Ghost" in str(exc_info.value.detail)


def test_restore_preview_reports_counts(pb) -> None:
    _catalogue(pb)
    _user(pb)
    service = _service(pb)
    _build_account(service)
    bundle = service.export_backup()

    preview = service.restore_preview(bundle)
    assert preview.backup.entries == 2
    assert preview.backup.locations == 4
    assert preview.backup.commodities == 2
    assert preview.current.entries == 2
    assert preview.current.commodities == 2
    assert preview.missing_commodities == []


def test_backup_export_and_restore_through_api(api_client, pb) -> None:
    _catalogue(pb)
    _user(pb)
    service = _service(pb)
    _build_account(service)

    exported = api_client.get("/api/v1/backup/export")
    assert exported.status_code == 200
    assert exported.headers["content-type"] == "application/gzip"
    assert "sundew_backup_" in exported.headers["content-disposition"]

    preview = api_client.post(
        "/api/v1/backup/restore/preview",
        files={"file": ("backup.json.gz", exported.content, "application/gzip")},
    )
    assert preview.status_code == 200
    assert preview.json()["backup"]["entries"] == 2

    restored = api_client.post(
        "/api/v1/backup/restore",
        files={"file": ("backup.json.gz", exported.content, "application/gzip")},
    )
    assert restored.status_code == 200
    assert restored.json()["created_entries"] == 2
    assert restored.json()["failed"] == []


def test_backup_restore_stream_reports_a_result(api_client, pb) -> None:
    _catalogue(pb)
    _user(pb)
    service = _service(pb)
    _build_account(service)
    exported = api_client.get("/api/v1/backup/export")

    response = api_client.post(
        "/api/v1/backup/restore/stream",
        files={"file": ("backup.json.gz", exported.content, "application/gzip")},
    )
    assert response.status_code == 200
    assert '"type": "start"' in response.text
    assert '"type": "result"' in response.text


def test_restore_rejects_a_non_backup_file(pb) -> None:
    _catalogue(pb)
    _user(pb)
    service = _service(pb)
    with pytest.raises(HTTPException) as exc_info:
        service.restore_backup(b"definitely not gzip")
    assert exc_info.value.status_code == 400
    assert ".json.gz" in str(exc_info.value.detail)
