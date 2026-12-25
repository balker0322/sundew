"""Tests for LedgerService against the in-memory PocketBase double."""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.core.pb_client import AuthenticatedUser
from app.models.schemas import (
    BudgetCreate,
    EntryCreate,
    EntryUpdate,
    LocationCreate,
    LocationUpdate,
)
from app.services.pb_service import LedgerService
from tests.fakes import OTHER_USER_ID, USER_ID, FakePBClient, pb_error


@pytest.fixture
def service(pb: FakePBClient, current_user: AuthenticatedUser) -> LedgerService:
    return LedgerService(client=current_user.client, user_id=current_user.user_id)


# --------------------------------------------------------------------------- #
# Locations
# --------------------------------------------------------------------------- #
def test_create_location_scopes_to_current_user(service: LedgerService, pb: FakePBClient) -> None:
    created = service.create_location(LocationCreate(name="Savings", type="internal"))
    assert created.user == USER_ID
    assert created.type.value == "internal"
    stored = pb.collection("locations").store[0]
    assert stored["user"] == USER_ID


def test_list_locations_only_returns_own_records(service: LedgerService, pb: FakePBClient) -> None:
    service.create_location(LocationCreate(name="Mine", type="internal"))
    pb.seed("locations", id="foreign", user=OTHER_USER_ID, name="Theirs", type="internal")

    names = [location.name for location in service.list_locations()]
    assert names == ["Mine"]


def test_get_location_of_other_user_returns_404(service: LedgerService, pb: FakePBClient) -> None:
    pb.seed("locations", id="foreign", user=OTHER_USER_ID, name="Theirs", type="internal")
    with pytest.raises(HTTPException) as exc:
        service.get_location("foreign")
    assert exc.value.status_code == 404


def test_update_location_patches_only_provided_fields(service: LedgerService) -> None:
    created = service.create_location(LocationCreate(name="Wallet", type="internal"))
    updated = service.update_location(created.id, LocationUpdate(type="system"))
    assert updated.name == "Wallet"
    assert updated.type.value == "system"


def test_create_illiquid_internal_location(service: LedgerService, pb: FakePBClient) -> None:
    created = service.create_location(LocationCreate(name="Time deposit", type="internal", liquid=False))
    assert created.liquid is False
    assert pb.collection("locations").store[0]["liquid"] is False


def test_non_internal_location_is_always_liquid(service: LedgerService, pb: FakePBClient) -> None:
    created = service.create_location(LocationCreate(name="Reconciler", type="system", liquid=False))
    assert created.liquid is True
    assert pb.collection("locations").store[0]["liquid"] is True


def test_update_name_preserves_liquidity(service: LedgerService) -> None:
    created = service.create_location(LocationCreate(name="Locked", type="internal", liquid=False))
    updated = service.update_location(created.id, LocationUpdate(name="Locked Savings"))
    assert updated.liquid is False


def test_retyping_location_normalises_liquidity(service: LedgerService) -> None:
    created = service.create_location(LocationCreate(name="Locked", type="internal", liquid=False))
    # Leaving the internal books resets the meaningless flag ...
    assert service.update_location(created.id, LocationUpdate(type="system")).liquid is True
    # ... and returning to internal defaults to liquid (available).
    assert service.update_location(created.id, LocationUpdate(type="internal")).liquid is True
    assert service.update_location(created.id, LocationUpdate(type="internal", liquid=False)).liquid is False


def test_delete_location_removes_record(service: LedgerService) -> None:
    created = service.create_location(LocationCreate(name="Temp", type="internal"))
    service.delete_location(created.id)
    with pytest.raises(HTTPException) as exc:
        service.get_location(created.id)
    assert exc.value.status_code == 404


def test_delete_missing_location_returns_404(service: LedgerService) -> None:
    with pytest.raises(HTTPException) as exc:
        service.delete_location("does-not-exist")
    assert exc.value.status_code == 404


def test_pocketbase_create_failure_is_translated(service: LedgerService, pb: FakePBClient) -> None:
    pb.collection("locations").fail_next_create = pb_error(400, "invalid data")
    with pytest.raises(HTTPException) as exc:
        service.create_location(LocationCreate(name="Boom", type="internal"))
    assert exc.value.status_code == 400


# --------------------------------------------------------------------------- #
# Budgets
# --------------------------------------------------------------------------- #
def test_budget_parent_must_belong_to_user(service: LedgerService, pb: FakePBClient) -> None:
    pb.seed("budgets", id="foreign-parent", user=OTHER_USER_ID, name="Theirs")
    with pytest.raises(HTTPException) as exc:
        service.create_budget(BudgetCreate(name="Mine", parent="foreign-parent"))
    assert exc.value.status_code == 404


# --------------------------------------------------------------------------- #
# Transactions: ledger validation
# --------------------------------------------------------------------------- #
@pytest.fixture
def ledger(service: LedgerService, pb: FakePBClient) -> dict:
    """Create a minimal valid ledger and return node ids."""
    pb.seed("commodities", id="c-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2)
    pb.seed("users", id=USER_ID, email="owner@example.com", base_commodity="c-usd")
    checking = service.create_location(LocationCreate(name="Checking", type="internal"))
    income = service.create_location(LocationCreate(name="Salary", type="income"))
    expense = service.create_location(LocationCreate(name="Shops", type="expense"))
    available = service.create_budget(BudgetCreate(name="Available"))
    food = service.create_budget(BudgetCreate(name="Food"))
    return {
        "checking": checking.id,
        "income": income.id,
        "expense": expense.id,
        "available": available.id,
        "food": food.id,
    }


def transaction_payload(ledger: dict, **overrides) -> EntryCreate:
    defaults = {
        "transaction_date": datetime(2026, 1, 15, tzinfo=UTC),
        "amount": "100.00",
        "source_location": ledger["income"],
        "source_budget": ledger["available"],
        "destination_location": ledger["checking"],
        "destination_budget": ledger["available"],
    }
    defaults.update(overrides)
    return EntryCreate(**defaults)


def test_create_transaction_maps_money_and_dates(service: LedgerService, ledger: dict) -> None:
    created = service.create_entry(transaction_payload(ledger))
    assert created.amount == "100.00"
    assert created.source_location == ledger["income"]
    assert created.transaction_date.tzinfo is not None


def test_create_negative_amount_refund_is_allowed(service: LedgerService, ledger: dict) -> None:
    refund = service.create_entry(transaction_payload(ledger, amount="-50.00"))
    assert refund.amount == "-50.00"


def test_create_transaction_requires_known_nodes(service: LedgerService, ledger: dict) -> None:
    with pytest.raises(HTTPException) as exc:
        service.create_entry(transaction_payload(ledger, destination_budget="missing-budget"))
    assert exc.value.status_code == 400
    assert "Unknown ledger node" in exc.value.detail


def test_create_transaction_rejects_non_internal_to_non_internal(service: LedgerService, ledger: dict) -> None:
    with pytest.raises(HTTPException) as exc:
        service.create_entry(
            transaction_payload(
                ledger,
                source_location=ledger["income"],
                destination_location=ledger["expense"],
            )
        )
    assert exc.value.status_code == 400
    assert "at least one internal location" in exc.value.detail


def test_create_transaction_rejects_no_op(service: LedgerService, ledger: dict) -> None:
    with pytest.raises(HTTPException) as exc:
        service.create_entry(
            transaction_payload(
                ledger,
                source_location=ledger["checking"],
                destination_location=ledger["checking"],
            )
        )
    assert exc.value.status_code == 400
    assert "differ in at least one dimension" in exc.value.detail


def test_create_transaction_allows_internal_transfer_with_different_budget(service: LedgerService, ledger: dict) -> None:
    created = service.create_entry(
        transaction_payload(
            ledger,
            source_location=ledger["checking"],
            destination_location=ledger["checking"],
            destination_budget=ledger["food"],
        )
    )
    assert created.id


def test_update_transaction_revalidates_full_node_set(service: LedgerService, ledger: dict) -> None:
    created = service.create_entry(transaction_payload(ledger))
    # Changing the destination location to another non-internal node is invalid.
    with pytest.raises(HTTPException) as exc:
        service.update_entry(
            created.id,
            EntryUpdate(destination_location=ledger["expense"]),
        )
    assert exc.value.status_code == 400


def test_update_transaction_partial_amount_keeps_other_nodes(service: LedgerService, ledger: dict) -> None:
    created = service.create_entry(transaction_payload(ledger, amount="50.00"))
    updated = service.update_entry(created.id, EntryUpdate(amount="75.50"))
    assert updated.amount == "75.50"
    assert updated.source_location == ledger["income"]


def test_delete_transaction(service: LedgerService, ledger: dict) -> None:
    created = service.create_entry(transaction_payload(ledger))
    service.delete_entry(created.id)
    with pytest.raises(HTTPException) as exc:
        service.get_entry(created.id)
    assert exc.value.status_code == 404


def test_transaction_list_is_tenant_scoped(service: LedgerService, pb: FakePBClient, ledger: dict) -> None:
    service.create_entry(transaction_payload(ledger))
    # A foreign user's entry and lines must never surface.
    pb.seed("entries", id="foreign-entry", user=OTHER_USER_ID, date="2026-01-15 00:00:00.000Z", note=None)
    pb.seed(
        "journal",
        id="foreign-src",
        user=OTHER_USER_ID,
        entry="foreign-entry",
        sequence=1,
        location=ledger["income"],
        budget=ledger["available"],
        commodity=None,
        qty="-1",
    )
    pb.seed(
        "journal",
        id="foreign-dst",
        user=OTHER_USER_ID,
        entry="foreign-entry",
        sequence=2,
        location=ledger["checking"],
        budget=ledger["available"],
        commodity=None,
        qty="1",
    )
    transactions = service.list_entries()
    assert len(transactions) == 1
    assert transactions[0].amount == "100.00"


def test_movement_is_stored_as_entry_and_two_journal_lines(
    service: LedgerService, pb: FakePBClient, ledger: dict
) -> None:
    created = service.create_entry(transaction_payload(ledger, amount="100.00"))
    assert len(pb.collection("entries").store) == 1
    lines = sorted(pb.collection("journal").store, key=lambda line: line["sequence"])
    assert len(lines) == 2
    assert lines[0]["qty"] == "-100.00"
    assert lines[0]["location"] == ledger["income"]
    assert lines[1]["qty"] == "100.00"
    assert lines[1]["location"] == ledger["checking"]
    assert all(line["commodity"] == "c-usd" for line in lines)  # explicit base commodity
    assert created.amount == "100.00"


def test_negative_amount_round_trips_through_journal(service: LedgerService, ledger: dict) -> None:
    created = service.create_entry(transaction_payload(ledger, amount="-100.00"))
    assert created.amount == "-100.00"
    reloaded = service.get_entry(created.id)
    assert reloaded.amount == "-100.00"
    assert reloaded.source_location == ledger["income"]


def test_update_replaces_journal_lines(service: LedgerService, pb: FakePBClient, ledger: dict) -> None:
    created = service.create_entry(transaction_payload(ledger, amount="50.00"))
    service.update_entry(created.id, EntryUpdate(amount="75.50"))
    amounts = sorted(line["qty"] for line in pb.collection("journal").store)
    assert amounts == ["-75.50", "75.50"]  # replaced, not appended


def test_delete_removes_entry_and_lines(service: LedgerService, pb: FakePBClient, ledger: dict) -> None:
    created = service.create_entry(transaction_payload(ledger))
    service.delete_entry(created.id)
    assert pb.collection("entries").store == []
    assert pb.collection("journal").store == []


def test_base_currency_resolves_through_the_base_commodity_relation(
    service: LedgerService, pb: FakePBClient
) -> None:
    pb.seed("commodities", id="c-php", user=USER_ID, symbol="PHP", name="Philippine Peso", kind="currency", precision=2)
    pb.seed("users", id=USER_ID, email="owner@example.com", base_commodity="c-php")
    assert service.get_base_currency() == "PHP"


def test_coingecko_api_key_reads_from_the_users_record(
    service: LedgerService, pb: FakePBClient
) -> None:
    pb.seed("users", id=USER_ID, email="owner@example.com", coingecko_api_key="CG-demo")
    assert service.get_coingecko_api_key() == "CG-demo"


def test_coingecko_api_key_is_none_when_blank(service: LedgerService, pb: FakePBClient) -> None:
    pb.seed("users", id=USER_ID, email="owner@example.com", coingecko_api_key="   ")
    assert service.get_coingecko_api_key() is None


def test_refresh_all_passes_the_users_coingecko_key(
    service: LedgerService, pb: FakePBClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from contextlib import nullcontext

    from app.services import prices as price_feeds

    pb.seed("commodities", id="c-usd", user=USER_ID, symbol="USD", name="US Dollar", kind="currency", precision=2)
    pb.seed("commodities", id="c-btc", user=USER_ID, symbol="BTC", name="Bitcoin", kind="crypto", precision=8, source="coingecko", ref="bitcoin")
    pb.seed("users", id=USER_ID, email="owner@example.com", base_commodity="c-usd", coingecko_api_key="CG-demo")

    seen: dict[str, str | None] = {}
    monkeypatch.setattr(price_feeds, "default_client", lambda: nullcontext(object()))

    def fake_build_quotes(commodities, base_symbol, symbols, client, as_of, api_key=None):
        seen["key"] = api_key
        return price_feeds.QuoteBatch()

    monkeypatch.setattr(price_feeds, "build_quotes", fake_build_quotes)
    service.refresh_all_commodity_prices()
    assert seen["key"] == "CG-demo"


# --------------------------------------------------------------------------- #
# Request-scoped memoisation
# --------------------------------------------------------------------------- #
def _count_full_list_calls(pb: FakePBClient, counters: dict[str, int]) -> list[tuple[object, str, object]]:
    originals: list[tuple[object, str, object]] = []
    for name in ("entries", "journal", "locations", "budgets", "commodities", "prices"):
        collection = pb.collection(name)
        for method in ("get_list", "get_full_list"):
            real = getattr(collection, method)

            def counted(*args, __real=real, __name=name, **kwargs):
                counters[__name] = counters.get(__name, 0) + 1
                return __real(*args, **kwargs)

            originals.append((collection, method, real))
            setattr(collection, method, counted)
    return originals


def _restore_full_list(originals: list[tuple[object, str, object]]) -> None:
    for collection, method, real in originals:
        setattr(collection, method, real)


def test_repeated_ledger_reads_scan_the_collections_once(
    service: LedgerService, ledger: dict, pb: FakePBClient
) -> None:
    service.create_entry(transaction_payload(ledger))
    counters: dict[str, int] = {}
    originals = _count_full_list_calls(pb, counters)
    try:
        service.load_movements()
        service.load_movements()
        service.load_postings()
        service.holdings()
    finally:
        _restore_full_list(originals)

    assert counters["entries"] == 1
    assert counters["journal"] == 1
    # The commodity catalogue was already memoised by the setup write.
    assert counters.get("commodities", 0) == 0


def test_writing_an_entry_invalidates_the_ledger_memo(
    service: LedgerService, ledger: dict, pb: FakePBClient
) -> None:
    counters: dict[str, int] = {}
    originals = _count_full_list_calls(pb, counters)
    try:
        service.load_movements()
        service.create_entry(transaction_payload(ledger))
        service.load_movements()
    finally:
        _restore_full_list(originals)

    # The scan before and after the write must each re-read the entries.
    assert counters["entries"] == 2


# --------------------------------------------------------------------------- #
# Force adjust (reconcile a slot)
# --------------------------------------------------------------------------- #
def _configure_reconcile(pb: FakePBClient, location_id: str, budget_id: str) -> None:
    pb.collection("users").update(
        USER_ID,
        {
            "reconcile_location": location_id,
            "reconcile_budget": budget_id,
            "reconcile_date": "2026-01-31 00:00:00.000Z",
        },
    )


def test_adjust_slot_raises_the_slot_to_the_target(service: LedgerService, ledger: dict, pb: FakePBClient) -> None:
    reconciler = service.create_location(LocationCreate(name="Reconciler", type="system"))
    service.create_entry(transaction_payload(ledger, amount="30.00"))
    _configure_reconcile(pb, reconciler.id, ledger["available"])

    result = service.adjust_slot(ledger["checking"], None, Decimal("100.00"))

    assert result.adjusted is True
    assert result.previous == "30"
    assert result.target == "100"
    assert result.entry is not None
    assert result.entry.transaction_date.date().isoformat() == "2026-01-31"
    assert result.entry.source_location == reconciler.id
    assert result.entry.destination_location == ledger["checking"]
    assert service.location_quantity(ledger["checking"], "c-usd") == Decimal("100.00")


def test_adjust_slot_can_lower_the_slot(service: LedgerService, ledger: dict, pb: FakePBClient) -> None:
    reconciler = service.create_location(LocationCreate(name="Reconciler", type="system"))
    service.create_entry(transaction_payload(ledger, amount="30.00"))
    _configure_reconcile(pb, reconciler.id, ledger["available"])

    result = service.adjust_slot(ledger["checking"], None, Decimal("10.00"))

    assert result.entry is not None
    # Money leaves the account when the target is below the current balance.
    assert result.entry.source_location == ledger["checking"]
    assert result.entry.destination_location == reconciler.id
    assert service.location_quantity(ledger["checking"], "c-usd") == Decimal("10.00")


def test_adjust_slot_targets_the_location_total_across_budgets(
    service: LedgerService, ledger: dict, pb: FakePBClient
) -> None:
    reconciler = service.create_location(LocationCreate(name="Reconciler", type="system"))
    # The same account holds 30 in one budget and 20 in another.
    service.create_entry(transaction_payload(ledger, amount="30.00"))
    service.create_entry(
        transaction_payload(ledger, amount="20.00", destination_budget=ledger["food"])
    )
    _configure_reconcile(pb, reconciler.id, ledger["available"])

    result = service.adjust_slot(ledger["checking"], None, Decimal("100.00"))

    # The target is the account's total, not the reconciler budget's slice.
    assert result.previous == "50"
    assert service.location_quantity(ledger["checking"], "c-usd") == Decimal("100.00")
    # The other budget's slice is left untouched by the adjustment.
    untouched = sum(
        Decimal(str(line["qty"]))
        for line in pb.collection("journal").store
        if line["location"] == ledger["checking"] and line["budget"] == ledger["food"]
    )
    assert untouched == Decimal("20.00")


def test_adjust_slot_is_a_noop_at_the_target(service: LedgerService, ledger: dict, pb: FakePBClient) -> None:
    reconciler = service.create_location(LocationCreate(name="Reconciler", type="system"))
    service.create_entry(transaction_payload(ledger, amount="30.00"))
    _configure_reconcile(pb, reconciler.id, ledger["available"])

    result = service.adjust_slot(ledger["checking"], None, Decimal("30.00"))

    assert result.adjusted is False
    assert result.entry is None
    assert len(pb.collection("entries").store) == 1


def test_adjust_slot_requires_saved_settings(service: LedgerService, ledger: dict) -> None:
    with pytest.raises(HTTPException) as exc:
        service.adjust_slot(ledger["checking"], None, Decimal("1.00"))
    assert exc.value.status_code == 400


def test_adjust_slot_requires_a_system_reconciler(service: LedgerService, ledger: dict, pb: FakePBClient) -> None:
    internal = service.create_location(LocationCreate(name="Other", type="internal"))
    _configure_reconcile(pb, internal.id, ledger["available"])

    with pytest.raises(HTTPException) as exc:
        service.adjust_slot(ledger["checking"], None, Decimal("1.00"))
    assert "system" in str(exc.value.detail)


def test_adjust_slot_only_touches_internal_targets(service: LedgerService, ledger: dict, pb: FakePBClient) -> None:
    reconciler = service.create_location(LocationCreate(name="Reconciler", type="system"))
    _configure_reconcile(pb, reconciler.id, ledger["available"])

    with pytest.raises(HTTPException) as exc:
        service.adjust_slot(ledger["income"], None, Decimal("1.00"))
    assert "internal" in str(exc.value.detail)


def test_adjust_slot_rejects_the_reconciler_as_the_target(
    service: LedgerService, ledger: dict, pb: FakePBClient
) -> None:
    _configure_reconcile(pb, ledger["checking"], ledger["available"])

    with pytest.raises(HTTPException) as exc:
        service.adjust_slot(ledger["checking"], None, Decimal("1.00"))
    assert exc.value.status_code == 400


def test_missing_collections_yield_actionable_503() -> None:
    """A bare PocketBase (schema not bootstrapped) must be readable, not 404."""
    error = LedgerService._translate_error(pb_error(404, "Missing collection context."))
    assert error.status_code == 503
    assert "bootstrap" in error.detail.lower()
