"""
PocketBase query abstractions and ledger validation.

A ``LedgerService`` instance is scoped to a single authenticated user; it
always sends the user's JWT so that PocketBase API rules enforce ownership.

Records are normalised through ``_field`` so the service works regardless of
whether the installed ``pocketbase`` SDK returns plain dictionaries or its
typed ``Record`` model.
"""
from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, status
from pocketbase import PocketBase
from pocketbase.errors import ClientResponseError

from app.models.domain import Budget, LedgerTransaction, Location, LocationType
from app.models.schemas import (
    BudgetCreate,
    BudgetRead,
    BudgetUpdate,
    LocationCreate,
    LocationRead,
    LocationUpdate,
    TransactionCreate,
    TransactionRead,
    TransactionUpdate,
    format_money,
)

LOCATIONS_COLLECTION = "locations"
BUDGETS_COLLECTION = "budgets"
TRANSACTIONS_COLLECTION = "transactions"


def _field(record: Any, name: str, default: Any = None) -> Any:
    """Read ``name`` from either a plain mapping or a PocketBase ``Record``."""
    if isinstance(record, dict):
        return record.get(name, default)
    return getattr(record, name, default)


def _as_datetime(value: Any) -> datetime:
    """Coerce a PocketBase timestamp (str or datetime) into an aware datetime."""
    if isinstance(value, datetime):
        parsed = value
    elif not value:
        return datetime.now(UTC)
    else:
        text = str(value).strip().replace(" ", "T", 1)
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError:
            parsed = datetime.strptime(str(value).strip(), "%Y-%m-%d %H:%M:%S").replace(tzinfo=UTC)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed


def _encode_pb_datetime(value: datetime) -> str:
    """Encode an aware datetime into the PocketBase date string format."""
    utc_value = value.astimezone(UTC)
    return utc_value.strftime("%Y-%m-%d %H:%M:%S") + ".000Z"


class LedgerService:
    """Thin, type-safe wrapper over PocketBase for one authenticated user."""

    def __init__(self, client: PocketBase, user_id: str) -> None:
        self.client = client
        self.user_id = user_id

    # ------------------------------------------------------------------ #
    # Record <-> schema mapping helpers
    # ------------------------------------------------------------------ #
    @staticmethod
    def _location_read(record: Any) -> LocationRead:
        return LocationRead(
            id=_field(record, "id"),
            user=_field(record, "user"),
            name=_field(record, "name"),
            type=LocationType(_field(record, "type")),
            is_active=bool(_field(record, "is_active", True)),
            created=_as_datetime(_field(record, "created")),
            updated=_as_datetime(_field(record, "updated")),
        )

    @staticmethod
    def _location_domain(record: Any) -> Location:
        return Location(
            id=_field(record, "id"),
            name=_field(record, "name"),
            location_type=LocationType(_field(record, "type")),
            is_active=bool(_field(record, "is_active", True)),
        )

    @staticmethod
    def _budget_read(record: Any) -> BudgetRead:
        return BudgetRead(
            id=_field(record, "id"),
            user=_field(record, "user"),
            name=_field(record, "name"),
            parent=_field(record, "parent"),
            created=_as_datetime(_field(record, "created")),
            updated=_as_datetime(_field(record, "updated")),
        )

    @staticmethod
    def _budget_domain(record: Any) -> Budget:
        return Budget(id=_field(record, "id"), name=_field(record, "name"), parent_id=_field(record, "parent"))

    @staticmethod
    def _transaction_read(record: Any) -> TransactionRead:
        return TransactionRead(
            id=_field(record, "id"),
            transaction_date=_as_datetime(_field(record, "transaction_date")),
            amount=format_money(_field(record, "amount")),
            source_location=_field(record, "source_location"),
            source_budget=_field(record, "source_budget"),
            destination_location=_field(record, "destination_location"),
            destination_budget=_field(record, "destination_budget"),
            description=_field(record, "description"),
            created=_as_datetime(_field(record, "created")),
            updated=_as_datetime(_field(record, "updated")),
        )

    @staticmethod
    def _transaction_domain(record: Any) -> LedgerTransaction:
        return LedgerTransaction(
            id=_field(record, "id"),
            amount=Decimal(str(_field(record, "amount"))),
            transaction_date=_as_datetime(_field(record, "transaction_date")),
            source_location_id=_field(record, "source_location"),
            source_budget_id=_field(record, "source_budget"),
            destination_location_id=_field(record, "destination_location"),
            destination_budget_id=_field(record, "destination_budget"),
            description=_field(record, "description"),
        )

    # ------------------------------------------------------------------ #
    # Low level fetch helpers (returns raw PocketBase records)
    # ------------------------------------------------------------------ #
    def _fetch_collection(self, collection: str, order: str = "-created") -> list[Any]:
        # PocketBase >= v0.40 renamed the list `sort` parameter to `order`.
        # Older generations simply ignore the unknown `order` param.
        try:
            return list(
                self.client.collection(collection).get_full_list(
                    query_params={"filter": f'user = "{self.user_id}"', "order": order}
                )
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

    def _fetch_one(self, collection: str, record_id: str) -> Any:
        try:
            record = self.client.collection(collection).get_one(record_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        if _field(record, "user") != self.user_id:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
        return record

    @staticmethod
    def _translate_error(exc: ClientResponseError) -> HTTPException:
        if exc.status == 404:
            return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
        if exc.status == 400:
            return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc.data))
        if exc.status in (401, 403):
            return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"PocketBase error: {exc}")

    # ------------------------------------------------------------------ #
    # Locations
    # ------------------------------------------------------------------ #
    def list_locations(self) -> list[LocationRead]:
        return [self._location_read(record) for record in self._fetch_collection(LOCATIONS_COLLECTION, "created")]

    def load_locations(self) -> list[Location]:
        return [self._location_domain(record) for record in self._fetch_collection(LOCATIONS_COLLECTION, "created")]

    def get_location(self, location_id: str) -> LocationRead:
        return self._location_read(self._fetch_one(LOCATIONS_COLLECTION, location_id))

    def create_location(self, payload: LocationCreate) -> LocationRead:
        data = {
            "user": self.user_id,
            "name": payload.name,
            "type": payload.type.value,
            "is_active": payload.is_active,
        }
        try:
            record = self.client.collection(LOCATIONS_COLLECTION).create(data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._location_read(record)

    def update_location(self, location_id: str, payload: LocationUpdate) -> LocationRead:
        data: dict[str, Any] = {}
        if payload.name is not None:
            data["name"] = payload.name
        if payload.type is not None:
            data["type"] = payload.type.value
        if payload.is_active is not None:
            data["is_active"] = payload.is_active
        self._fetch_one(LOCATIONS_COLLECTION, location_id)
        try:
            record = self.client.collection(LOCATIONS_COLLECTION).update(location_id, data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._location_read(record)

    def delete_location(self, location_id: str) -> None:
        self._fetch_one(LOCATIONS_COLLECTION, location_id)
        try:
            self.client.collection(LOCATIONS_COLLECTION).delete(location_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

    # ------------------------------------------------------------------ #
    # Budgets
    # ------------------------------------------------------------------ #
    def list_budgets(self) -> list[BudgetRead]:
        return [self._budget_read(record) for record in self._fetch_collection(BUDGETS_COLLECTION, "created")]

    def load_budgets(self) -> list[Budget]:
        return [self._budget_domain(record) for record in self._fetch_collection(BUDGETS_COLLECTION, "created")]

    def get_budget(self, budget_id: str) -> BudgetRead:
        return self._budget_read(self._fetch_one(BUDGETS_COLLECTION, budget_id))

    def create_budget(self, payload: BudgetCreate) -> BudgetRead:
        if payload.parent:
            self._fetch_one(BUDGETS_COLLECTION, payload.parent)
        data: dict[str, Any] = {"user": self.user_id, "name": payload.name}
        if payload.parent:
            data["parent"] = payload.parent
        try:
            record = self.client.collection(BUDGETS_COLLECTION).create(data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._budget_read(record)

    def update_budget(self, budget_id: str, payload: BudgetUpdate) -> BudgetRead:
        self._fetch_one(BUDGETS_COLLECTION, budget_id)
        if payload.parent:
            self._fetch_one(BUDGETS_COLLECTION, payload.parent)
        data: dict[str, Any] = {}
        if payload.name is not None:
            data["name"] = payload.name
        if payload.parent is not None:
            data["parent"] = payload.parent
        try:
            record = self.client.collection(BUDGETS_COLLECTION).update(budget_id, data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._budget_read(record)

    def delete_budget(self, budget_id: str) -> None:
        self._fetch_one(BUDGETS_COLLECTION, budget_id)
        try:
            self.client.collection(BUDGETS_COLLECTION).delete(budget_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

    # ------------------------------------------------------------------ #
    # Transactions
    # ------------------------------------------------------------------ #
    def list_transactions(self) -> list[TransactionRead]:
        records = self._fetch_collection(TRANSACTIONS_COLLECTION, "-transaction_date")
        return [self._transaction_read(record) for record in records]

    def load_transactions(self) -> list[LedgerTransaction]:
        records = self._fetch_collection(TRANSACTIONS_COLLECTION, "-transaction_date")
        return [self._transaction_domain(record) for record in records]

    def get_transaction(self, transaction_id: str) -> TransactionRead:
        return self._transaction_read(self._fetch_one(TRANSACTIONS_COLLECTION, transaction_id))

    def validate_ledger_nodes(
        self,
        source_location: str,
        source_budget: str,
        destination_location: str,
        destination_budget: str,
    ) -> None:
        """
        Enforce double-entry integrity rules before a transaction is persisted.

        Every referenced node must exist and belong to the authenticated user,
        and every financial movement must touch the internal economy.
        """
        locations = {location.id: location for location in self.load_locations()}
        budgets = {budget.id: budget for budget in self.load_budgets()}

        missing = []
        if source_location not in locations:
            missing.append("source_location")
        if destination_location not in locations:
            missing.append("destination_location")
        if source_budget not in budgets:
            missing.append("source_budget")
        if destination_budget not in budgets:
            missing.append("destination_budget")
        if missing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unknown ledger node(s): {', '.join(missing)}",
            )

        source = locations[source_location]
        destination = locations[destination_location]

        if source.location_type != LocationType.INTERNAL and destination.location_type != LocationType.INTERNAL:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A financial movement must involve at least one internal location",
            )
        if source.id == destination.id and source_budget == destination_budget:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source and destination must differ in at least one dimension",
            )

    def create_transaction(self, payload: TransactionCreate) -> TransactionRead:
        self.validate_ledger_nodes(
            source_location=payload.source_location,
            source_budget=payload.source_budget,
            destination_location=payload.destination_location,
            destination_budget=payload.destination_budget,
        )
        data: dict[str, Any] = {
            "user": self.user_id,
            "transaction_date": _encode_pb_datetime(payload.transaction_date),
            "amount": float(payload.amount),
            "source_location": payload.source_location,
            "source_budget": payload.source_budget,
            "destination_location": payload.destination_location,
            "destination_budget": payload.destination_budget,
        }
        if payload.description:
            data["description"] = payload.description
        try:
            record = self.client.collection(TRANSACTIONS_COLLECTION).create(data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._transaction_read(record)

    def update_transaction(self, transaction_id: str, payload: TransactionUpdate) -> TransactionRead:
        self._fetch_one(TRANSACTIONS_COLLECTION, transaction_id)
        current = self._fetch_one(TRANSACTIONS_COLLECTION, transaction_id)
        data: dict[str, Any] = {}
        if payload.transaction_date is not None:
            data["transaction_date"] = _encode_pb_datetime(payload.transaction_date)
        if payload.amount is not None:
            data["amount"] = float(payload.amount)
        if payload.source_location is not None:
            data["source_location"] = payload.source_location
        if payload.source_budget is not None:
            data["source_budget"] = payload.source_budget
        if payload.destination_location is not None:
            data["destination_location"] = payload.destination_location
        if payload.destination_budget is not None:
            data["destination_budget"] = payload.destination_budget
        if payload.description is not None:
            data["description"] = payload.description

        next_nodes = {
            "source_location": data.get("source_location", _field(current, "source_location")),
            "source_budget": data.get("source_budget", _field(current, "source_budget")),
            "destination_location": data.get("destination_location", _field(current, "destination_location")),
            "destination_budget": data.get("destination_budget", _field(current, "destination_budget")),
        }
        self.validate_ledger_nodes(**next_nodes)

        try:
            record = self.client.collection(TRANSACTIONS_COLLECTION).update(transaction_id, data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._transaction_read(record)

    def delete_transaction(self, transaction_id: str) -> None:
        self._fetch_one(TRANSACTIONS_COLLECTION, transaction_id)
        try:
            self.client.collection(TRANSACTIONS_COLLECTION).delete(transaction_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
