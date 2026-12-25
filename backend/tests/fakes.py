"""
In-memory PocketBase double used to test the gateway hermetically.

It mimics just the subset of the python ``pocketbase`` SDK surface that
``app.services.pb_service.LedgerService`` relies on, including record
ownership filtering for ``user = "..."`` list filters and 404 semantics for
missing records.
"""
from __future__ import annotations

import re
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

from pocketbase.errors import ClientResponseError

USER_ID = "user-1"
OTHER_USER_ID = "user-2"

DEFAULT_SOURCE_BUDGET = "bud-available"
DEFAULT_DESTINATION_BUDGET = "bud-available"


def pb_error(status: int, message: str = "boom") -> ClientResponseError:
    return ClientResponseError(url="http://fake-pocketbase", status=status, data={"message": message})


def _equalities(filter_expression: str | None) -> list[tuple[str, str]]:
    """Extract the ``field = "value"`` equalities from a PocketBase filter."""
    if not filter_expression:
        return []
    return re.findall(r'(\w+)\s*=\s*"([^"]*)"', filter_expression)


class FakePBCollection:
    """In-memory record store emulating one PocketBase collection."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.store: list[dict[str, Any]] = []
        self.fail_next_create: ClientResponseError | None = None
        self.sequence = 0
        self.auth_record_id: str | None = None

    def _next_id(self) -> str:
        self.sequence += 1
        return f"{self.name}-{self.sequence}"

    def _scoped(self, query_params: dict[str, Any] | None) -> list[dict[str, Any]]:
        records = list(self.store)
        params = query_params or {}
        for field, value in _equalities(params.get("filter")):
            records = [record for record in records if str(record.get(field) or "") == value]
        order_expression = params.get("order")
        if order_expression:
            field = order_expression.strip().lstrip("-")
            descending = order_expression.strip().startswith("-")
            records.sort(key=lambda record: (record.get(field) is None, record.get(field)), reverse=descending)
        return records

    @staticmethod
    def _project(record: dict[str, Any], query_params: dict[str, Any] | None) -> dict[str, Any]:
        fields = (query_params or {}).get("fields")
        if not fields:
            return dict(record)
        names = [name.strip() for name in str(fields).split(",") if name.strip()]
        projected = {name: record[name] for name in names if name in record}
        projected.setdefault("id", record.get("id"))
        return projected

    def get_full_list(self, batch: int = 100, query_params: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        return [self._project(record, query_params) for record in self._scoped(query_params)]

    def get_list(
        self,
        page: int = 1,
        per_page: int = 30,
        query_params: dict[str, Any] | None = None,
    ) -> SimpleNamespace:
        records = self._scoped(query_params)
        total_items = len(records)
        total_pages = (total_items + per_page - 1) // per_page if total_items else 0
        start = (page - 1) * per_page
        return SimpleNamespace(
            page=page,
            per_page=per_page,
            total_items=total_items,
            total_pages=total_pages,
            items=[self._project(record, query_params) for record in records[start : start + per_page]],
        )

    def get_one(self, record_id: str, query_params: dict[str, Any] | None = None) -> dict[str, Any]:
        for record in self.store:
            if record["id"] == record_id:
                return dict(record)
        raise pb_error(404, "not found")

    def create(self, body_params: dict[str, Any] | None = None, query_params: dict[str, Any] | None = None) -> dict[str, Any]:
        if self.fail_next_create is not None:
            raise self.fail_next_create
        record = dict(body_params or {})
        if "id" not in record:
            record["id"] = self._next_id()
        elif any(existing["id"] == record["id"] for existing in self.store):
            raise pb_error(400, "Failed to create record. ID already exists.")
        record.setdefault("created", "2026-01-01 00:00:00.000Z")
        record.setdefault("updated", record["created"])
        self.store.append(record)
        return dict(record)

    def update(self, record_id: str, body_params: dict[str, Any] | None = None, query_params: dict[str, Any] | None = None) -> dict[str, Any]:
        body = dict(body_params or {})
        for index, record in enumerate(self.store):
            if record["id"] == record_id:
                # Mimic PocketBase: changing an auth record's password requires
                # the current password to be correct.
                if self.name == "users" and body.get("oldPassword") and record.get("password") != body.get("oldPassword"):
                    raise pb_error(400, "The current password is not correct.")
                updated = dict(record)
                updated.update(body)
                updated["updated"] = "2026-01-02 00:00:00.000Z"
                if "oldPassword" in updated:
                    updated.pop("oldPassword")
                self.store[index] = updated
                return dict(updated)
        raise pb_error(404, "not found")

    def auth_with_password(self, identity: str, password: str, query_params: dict[str, Any] | None = None) -> SimpleNamespace:
        for record in self.store:
            if record.get("email") == identity and record.get("password") == password:
                self.auth_record_id = record["id"]
                return SimpleNamespace(token=f"jwt-{record['id']}", record=dict(record))
        raise pb_error(400, "invalid credentials")

    def auth_refresh(self, query_params: dict[str, Any] | None = None) -> SimpleNamespace:
        if not self.store:
            raise pb_error(401, "invalid or expired token")
        record = next(
            (dict(record) for record in self.store if record["id"] == self.auth_record_id),
            dict(self.store[0]),
        )
        return SimpleNamespace(token=f"jwt-{record['id']}", record=record)

    def delete(self, record_id: str, query_params: dict[str, Any] | None = None) -> bool:
        for index, record in enumerate(self.store):
            if record["id"] == record_id:
                del self.store[index]
                return True
        raise pb_error(404, "not found")


class FakePBClient:
    """In-memory PocketBase client exposing ``collection(name)``."""

    def __init__(self) -> None:
        self.collections: dict[str, FakePBCollection] = {}

    def collection(self, name: str) -> FakePBCollection:
        if name not in self.collections:
            self.collections[name] = FakePBCollection(name)
        return self.collections[name]

    def seed(self, collection: str, **fields: Any) -> dict[str, Any]:
        """Insert a record directly (bypassing create rules) and return it."""
        record = dict(fields)
        created = self.collection(collection).create(record)
        created["id"] = created["id"]
        return created


def seed_transaction(
    pb: FakePBClient,
    record_id: str,
    amount: str,
    source_location: str,
    destination_location: str,
    transaction_date: str = "2026-01-15 00:00:00.000Z",
    source_budget: str = DEFAULT_SOURCE_BUDGET,
    destination_budget: str = DEFAULT_DESTINATION_BUDGET,
    user: str = USER_ID,
) -> dict:
    """Seed a movement the way the service stores it: one entry + two lines."""
    value = Decimal(str(amount))
    entry = pb.seed("entries", id=record_id, user=user, date=transaction_date, note=None)
    pb.seed(
        "journal",
        id=f"{record_id}-src",
        user=user,
        entry=record_id,
        sequence=1,
        location=source_location,
        budget=source_budget,
        commodity=None,
        qty=format(-value, "f"),
    )
    pb.seed(
        "journal",
        id=f"{record_id}-dst",
        user=user,
        entry=record_id,
        sequence=2,
        location=destination_location,
        budget=destination_budget,
        commodity=None,
        qty=format(value, "f"),
    )
    return entry
