"""
PocketBase query abstractions and ledger validation.

A ``LedgerService`` instance is scoped to a single authenticated user; it
always sends the user's JWT so that PocketBase API rules enforce ownership.

Records are normalised through ``_field`` so the service works regardless of
whether the installed ``pocketbase`` SDK returns plain dictionaries or its
typed ``Record`` model.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, status
from pocketbase import PocketBase
from pocketbase.errors import ClientResponseError

from app.models.domain import (
    Budget,
    Commodity,
    CommodityKind,
    LedgerTransaction,
    Location,
    LocationType,
    PricePoint,
    PriceSource,
)
from app.models.schemas import (
    BudgetCreate,
    BudgetRead,
    BudgetUpdate,
    CommodityRead,
    CsvRowIssue,
    ExistingLocationPlan,
    ImportPreviewResponse,
    ImportResult,
    LatestPriceRead,
    LocationCreate,
    LocationRead,
    LocationUpdate,
    NewLocationPlan,
    PriceRead,
    TransactionCreate,
    TransactionRead,
    TransactionUpdate,
    clean_name,
    format_money,
    format_price,
)
from app.services.csv_io import (
    CsvParseError,
    ExportRow,
    ImportRow,
    ParsedCsv,
    decode_csv_bytes,
    natural_key,
    parse_transactions_csv,
    serialise_transactions_csv,
    suggest_location_type,
)
from app.services.money_manager_io import (
    MoneyManagerParseError,
    parse_money_manager_xlsx,
)
from app.services.prices import resolve_price

LOCATIONS_COLLECTION = "locations"
BUDGETS_COLLECTION = "budgets"
TRANSACTIONS_COLLECTION = "transactions"
COMMODITIES_COLLECTION = "commodities"
PRICES_COLLECTION = "prices"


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
        location_type = LocationType(_field(record, "type"))
        return LocationRead(
            id=_field(record, "id"),
            user=_field(record, "user"),
            name=_field(record, "name"),
            type=location_type,
            liquid=bool(_field(record, "liquid", True)) if location_type == LocationType.INTERNAL else True,
            created=_as_datetime(_field(record, "created")),
            updated=_as_datetime(_field(record, "updated")),
        )

    @staticmethod
    def _location_domain(record: Any) -> Location:
        location_type = LocationType(_field(record, "type"))
        return Location(
            id=_field(record, "id"),
            name=_field(record, "name"),
            location_type=location_type,
            liquid=bool(_field(record, "liquid", True)) if location_type == LocationType.INTERNAL else True,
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
        return Budget(
            id=_field(record, "id"),
            name=_field(record, "name"),
            parent_id=_field(record, "parent"),
        )

    @staticmethod
    def _commodity_read(record: Any) -> CommodityRead:
        return CommodityRead(
            id=_field(record, "id"),
            symbol=_field(record, "symbol"),
            name=_field(record, "name"),
            kind=CommodityKind(_field(record, "kind")),
            precision=int(_field(record, "precision", 2)),
            created=_as_datetime(_field(record, "created")),
            updated=_as_datetime(_field(record, "updated")),
        )

    @staticmethod
    def _commodity_domain(record: Any) -> Commodity:
        return Commodity(
            id=_field(record, "id"),
            symbol=_field(record, "symbol"),
            name=_field(record, "name"),
            kind=CommodityKind(_field(record, "kind")),
            precision=int(_field(record, "precision", 2)),
        )

    @staticmethod
    def _price_read(record: Any, symbol: str) -> PriceRead:
        return PriceRead(
            id=_field(record, "id"),
            commodity=_field(record, "commodity"),
            symbol=symbol,
            date=_as_datetime(_field(record, "date")),
            price=format_price(_field(record, "price")),
            source=PriceSource(_field(record, "source")),
            as_of=_as_datetime(_field(record, "as_of")),
            created=_as_datetime(_field(record, "created")),
            updated=_as_datetime(_field(record, "updated")),
        )

    @staticmethod
    def _price_domain(record: Any) -> PricePoint:
        return PricePoint(
            commodity_id=_field(record, "commodity"),
            date=_as_datetime(_field(record, "date")),
            price=Decimal(str(_field(record, "price"))),
            source=PriceSource(_field(record, "source")),
            as_of=_as_datetime(_field(record, "as_of")),
        )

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

    def _fetch_global_collection(self, collection: str, order: str = "symbol") -> list[Any]:
        """Fetch a user-independent collection (e.g. the commodity catalogue)."""
        try:
            return list(
                self.client.collection(collection).get_full_list(query_params={"order": order})
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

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
    # Commodities (global catalogue)
    # ------------------------------------------------------------------ #
    def list_commodities(self) -> list[CommodityRead]:
        return [self._commodity_read(record) for record in self._fetch_global_collection(COMMODITIES_COLLECTION)]

    def load_commodities(self) -> list[Commodity]:
        return [self._commodity_domain(record) for record in self._fetch_global_collection(COMMODITIES_COLLECTION)]

    # ------------------------------------------------------------------ #
    # Prices
    # ------------------------------------------------------------------ #
    def get_base_currency(self) -> str:
        """The signed-in user's reporting currency (defaults to USD)."""
        record = self.client.collection("users").get_one(self.user_id)
        return str(_field(record, "base_currency") or "USD")

    def list_prices(self, commodity_id: str | None = None) -> list[PriceRead]:
        symbols = {item.id: item.symbol for item in self.load_commodities()}
        records = self._fetch_collection(PRICES_COLLECTION, "-date")
        prices = [
            self._price_read(record, symbols.get(_field(record, "commodity"), "")) for record in records
        ]
        if commodity_id is not None:
            prices = [price for price in prices if price.commodity == commodity_id]
        return prices

    def load_prices(self, commodity_id: str | None = None) -> list[PricePoint]:
        records = self._fetch_collection(PRICES_COLLECTION, "-date")
        points = [self._price_domain(record) for record in records]
        if commodity_id is not None:
            points = [point for point in points if point.commodity_id == commodity_id]
        return points

    def _find_price_on(self, commodity_id: str, when: datetime) -> Any:
        """The existing price row for a commodity on ``when``'s calendar day, if any."""
        for record in self._fetch_collection(PRICES_COLLECTION, "-date"):
            if _field(record, "commodity") != commodity_id:
                continue
            if _as_datetime(_field(record, "date")).date() == when.date():
                return record
        return None

    def upsert_price(
        self,
        commodity_id: str,
        when: datetime,
        price: Decimal,
        source: PriceSource,
        as_of: datetime | None = None,
    ) -> bool:
        """Create/refresh a feed price; refuse to overwrite a manual override.

        Returns ``True`` when a row was written, ``False`` when an existing
        manual price for the same day took precedence.
        """
        existing = self._find_price_on(commodity_id, when)
        if existing is not None and PriceSource(_field(existing, "source")) == PriceSource.MANUAL:
            return False
        data = {
            "user": self.user_id,
            "commodity": commodity_id,
            "date": _encode_pb_datetime(when),
            "price": format_price(price),
            "source": source.value,
            "as_of": _encode_pb_datetime(as_of or datetime.now(UTC)),
        }
        try:
            if existing is not None:
                self.client.collection(PRICES_COLLECTION).update(_field(existing, "id"), data)
            else:
                self.client.collection(PRICES_COLLECTION).create(data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return True

    def set_manual_price(self, commodity_id: str, when: datetime, price: Decimal) -> PriceRead:
        """Store a manual override, replacing a feed value for the same day."""
        symbols = {item.id: item.symbol for item in self.load_commodities()}
        if commodity_id not in symbols:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown commodity")
        existing = self._find_price_on(commodity_id, when)
        data = {
            "user": self.user_id,
            "commodity": commodity_id,
            "date": _encode_pb_datetime(when),
            "price": format_price(price),
            "source": PriceSource.MANUAL.value,
            "as_of": _encode_pb_datetime(datetime.now(UTC)),
        }
        try:
            if existing is not None:
                record = self.client.collection(PRICES_COLLECTION).update(_field(existing, "id"), data)
            else:
                record = self.client.collection(PRICES_COLLECTION).create(data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._price_read(record, symbols.get(commodity_id, ""))

    def latest_prices(self, before: datetime | None = None) -> list[LatestPriceRead]:
        """Resolve the latest stored price per commodity at or before ``before``."""
        target = before or datetime.now(UTC)
        by_commodity: dict[str, list[PricePoint]] = defaultdict(list)
        for point in self.load_prices():
            by_commodity[point.commodity_id].append(point)
        results: list[LatestPriceRead] = []
        for commodity in self.load_commodities():
            resolved = resolve_price(by_commodity.get(commodity.id, []), target)
            if resolved is None:
                continue
            results.append(
                LatestPriceRead(
                    commodity=commodity.id,
                    symbol=commodity.symbol,
                    date=resolved.date,
                    price=format_price(resolved.price),
                    source=resolved.source,
                )
            )
        return results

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
            # Liquidity only applies to internal accounts; every other node is
            # stored (and reads back) as liquid.
            "liquid": payload.liquid if payload.type == LocationType.INTERNAL else True,
        }
        try:
            record = self.client.collection(LOCATIONS_COLLECTION).create(data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._location_read(record)

    def update_location(self, location_id: str, payload: LocationUpdate) -> LocationRead:
        current = self._fetch_one(LOCATIONS_COLLECTION, location_id)
        current_type = LocationType(_field(current, "type"))
        next_type = payload.type or current_type

        data: dict[str, Any] = {}
        if payload.name is not None:
            data["name"] = payload.name
        if payload.type is not None:
            data["type"] = payload.type.value

        if next_type != LocationType.INTERNAL:
            # Liquidity is meaningless off the internal books; keep the stored
            # value clean so a later retype back to internal is unambiguous.
            data["liquid"] = True
        elif payload.liquid is not None:
            data["liquid"] = payload.liquid
        elif current_type != LocationType.INTERNAL:
            # Becoming an internal account defaults to liquid (available).
            data["liquid"] = True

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

    # ------------------------------------------------------------------ #
    # CSV import / export
    # ------------------------------------------------------------------ #
    @staticmethod
    def _detail_text(detail: Any) -> str:
        if isinstance(detail, str):
            return detail
        return str(detail)

    def _location_by_name(self) -> dict[str, Location]:
        index: dict[str, Location] = {}
        for location in self.load_locations():
            index.setdefault(location.name, location)
        return index

    def _budget_by_name(self) -> dict[str, Budget]:
        index: dict[str, Budget] = {}
        for budget in self.load_budgets():
            index.setdefault(budget.name, budget)
        return index

    def _existing_ledger_keys(self) -> set[tuple[object, ...]]:
        location_names = {location.id: location.name for location in self.load_locations()}
        budget_names = {budget.id: budget.name for budget in self.load_budgets()}

        keys: set[tuple[object, ...]] = set()
        for transaction in self.load_transactions():
            keys.add(
                (
                    transaction.transaction_date.date(),
                    format_money(transaction.amount),
                    location_names.get(transaction.source_location_id, transaction.source_location_id),
                    budget_names.get(transaction.source_budget_id, transaction.source_budget_id),
                    location_names.get(transaction.destination_location_id, transaction.destination_location_id),
                    budget_names.get(transaction.destination_budget_id, transaction.destination_budget_id),
                    transaction.description or "",
                )
            )
        return keys

    def _parse_csv(self, content: bytes) -> ParsedCsv:
        """Parse uploaded bytes, translating structural errors to HTTP 400."""
        try:
            text = decode_csv_bytes(content)
            return parse_transactions_csv(text)
        except CsvParseError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    def _parse_money_manager(self, content: bytes) -> ParsedCsv:
        """Parse a Money Manager export workbook, translating errors to HTTP 400."""
        try:
            return parse_money_manager_xlsx(content)
        except MoneyManagerParseError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    def export_transactions_csv(self) -> str:
        location_names = {location.id: location.name for location in self.load_locations()}
        budget_names = {budget.id: budget.name for budget in self.load_budgets()}

        rows: list[ExportRow] = []
        for transaction in self.load_transactions():
            rows.append(
                ExportRow(
                    transaction_date=transaction.transaction_date,
                    amount=transaction.amount,
                    source_location_name=location_names.get(transaction.source_location_id, transaction.source_location_id),
                    source_budget_name=budget_names.get(transaction.source_budget_id, transaction.source_budget_id),
                    destination_location_name=location_names.get(
                        transaction.destination_location_id, transaction.destination_location_id
                    ),
                    destination_budget_name=budget_names.get(
                        transaction.destination_budget_id, transaction.destination_budget_id
                    ),
                    description=transaction.description,
                )
            )
        return serialise_transactions_csv(rows)

    def import_preview(
        self, content: bytes, file_name: str, only_after_last: bool = True
    ) -> ImportPreviewResponse:
        return self._preview_parsed(self._parse_csv(content), file_name, only_after_last)

    def money_manager_preview(
        self, content: bytes, file_name: str, only_after_last: bool = True
    ) -> ImportPreviewResponse:
        return self._preview_parsed(self._parse_money_manager(content), file_name, only_after_last)

    def _latest_transaction_date(self) -> datetime | None:
        """Most recent transaction_date across the user's ledger (or None)."""
        dates = [transaction.transaction_date for transaction in self.load_transactions()]
        return max(dates) if dates else None

    def _gate_rows_to_after_last(
        self, rows: list[ImportRow], only_after_last: bool
    ) -> tuple[list[ImportRow], int, datetime | None]:
        """
        Restrict parsed rows to those strictly newer than the latest ledger day.

        When ``only_after_last`` is true, any row dated on or before the latest
        existing transaction is excluded (the whole last day is dropped) and
        counted separately. Returns ``(kept_rows, skipped_count, last_date)``.
        With an empty ledger there is no reference date and nothing is skipped.
        """
        if not only_after_last:
            return rows, 0, None
        last_date = self._latest_transaction_date()
        if last_date is None:
            return rows, 0, None
        cutoff = last_date.date()
        kept: list[ImportRow] = []
        skipped = 0
        for row in rows:
            if row.transaction_date.date() <= cutoff:
                skipped += 1
            else:
                kept.append(row)
        return kept, skipped, last_date

    def _preview_parsed(
        self, parsed: ParsedCsv, file_name: str, only_after_last: bool = True
    ) -> ImportPreviewResponse:
        existing_keys = self._existing_ledger_keys()
        gated_rows, skipped_before_last, last_date = self._gate_rows_to_after_last(
            parsed.rows, only_after_last
        )
        rows_to_create = [row for row in gated_rows if natural_key(row) not in existing_keys]

        existing_locations = self._location_by_name()
        existing_budgets = self._budget_by_name()

        location_names: list[str] = []
        budget_names: list[str] = []
        for row in rows_to_create:
            for name in (row.source_location, row.destination_location):
                if name not in location_names:
                    location_names.append(name)
            for name in (row.source_budget, row.destination_budget):
                if name not in budget_names:
                    budget_names.append(name)

        existing_location_plans = [
            ExistingLocationPlan(name=name, type=existing_locations[name].location_type)
            for name in location_names
            if name in existing_locations
        ]
        new_location_plans = [
            NewLocationPlan(name=name, suggested_type=suggest_location_type(name))
            for name in location_names
            if name not in existing_locations
        ]
        budgets_to_create = [name for name in budget_names if name not in existing_budgets]

        return ImportPreviewResponse(
            file_name=file_name,
            total_rows=len(parsed.rows) + len(parsed.zero_row_numbers),
            rows_to_create=len(rows_to_create),
            rows_to_skip_duplicates=len(gated_rows) - len(rows_to_create),
            rows_to_skip_before_last=skipped_before_last,
            rows_to_skip_zero=len(parsed.zero_row_numbers),
            last_transaction_date=last_date,
            invalid_rows=[CsvRowIssue(row_number=issue.row_number, reason=issue.reason) for issue in parsed.issues],
            existing_locations=existing_location_plans,
            new_locations=new_location_plans,
            budgets_to_create=budgets_to_create,
        )

    def import_csv(
        self,
        content: bytes,
        location_types: dict[str, str] | None = None,
        only_after_last: bool = True,
    ) -> ImportResult:
        return self._import_parsed(self._parse_csv(content), location_types, only_after_last)

    def import_money_manager(
        self,
        content: bytes,
        location_types: dict[str, str] | None = None,
        only_after_last: bool = True,
    ) -> ImportResult:
        return self._import_parsed(self._parse_money_manager(content), location_types, only_after_last)

    def _import_parsed(
        self,
        parsed: ParsedCsv,
        location_types: dict[str, str] | None = None,
        only_after_last: bool = True,
    ) -> ImportResult:
        existing_keys = self._existing_ledger_keys()
        gated_rows, skipped_before_last, last_date = self._gate_rows_to_after_last(
            parsed.rows, only_after_last
        )
        rows_to_create = [row for row in gated_rows if natural_key(row) not in existing_keys]
        duplicates_skipped = len(gated_rows) - len(rows_to_create)

        resolved_types: dict[str, LocationType] = {}
        location_types = location_types or {}
        for raw_name, raw_type in location_types.items():
            name = clean_name(raw_name)
            if not name:
                continue
            try:
                location_type = LocationType(str(raw_type).strip().lower())
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Unknown location type {raw_type!r} for {name!r}",
                ) from exc
            resolved_types[name] = location_type

        existing_locations = self._location_by_name()
        for name, location_type in resolved_types.items():
            current = existing_locations.get(name)
            if current is not None and current.location_type != location_type:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Location {name!r} already exists as type {current.location_type.value}, "
                    f"cannot be imported as {location_type.value}",
                )

        ordered_location_names: list[str] = []
        ordered_budget_names: list[str] = []
        for row in rows_to_create:
            for name in (row.source_location, row.destination_location):
                if name not in ordered_location_names:
                    ordered_location_names.append(name)
            for name in (row.source_budget, row.destination_budget):
                if name not in ordered_budget_names:
                    ordered_budget_names.append(name)

        existing_budgets = self._budget_by_name()
        location_ids = {location.name: location.id for location in existing_locations.values()}
        budget_ids = {budget.name: budget.id for budget in existing_budgets.values()}

        created_locations: list[str] = []
        for name in ordered_location_names:
            if name in location_ids:
                continue
            location_type = resolved_types.get(name) or suggest_location_type(name)
            record = self.create_location(LocationCreate(name=name, type=location_type))
            location_ids[name] = record.id
            created_locations.append(name)

        created_budgets: list[str] = []
        for name in ordered_budget_names:
            if name in budget_ids:
                continue
            record = self.create_budget(BudgetCreate(name=name))
            budget_ids[name] = record.id
            created_budgets.append(name)

        created = 0
        failed: list[CsvRowIssue] = []
        for row in rows_to_create:
            try:
                self.create_transaction(
                    TransactionCreate(
                        transaction_date=row.transaction_date,
                        amount=row.amount,
                        source_location=location_ids[row.source_location],
                        source_budget=budget_ids[row.source_budget],
                        destination_location=location_ids[row.destination_location],
                        destination_budget=budget_ids[row.destination_budget],
                        description=row.description,
                    )
                )
                created += 1
            except HTTPException as exc:
                failed.append(CsvRowIssue(row_number=row.row_number, reason=self._detail_text(exc.detail)))

        return ImportResult(
            created=created,
            skipped_duplicates=duplicates_skipped,
            skipped_before_last=skipped_before_last,
            skipped_zero=len(parsed.zero_row_numbers),
            failed=[CsvRowIssue(row_number=issue.row_number, reason=issue.reason) for issue in parsed.issues] + failed,
            created_locations=created_locations,
            created_budgets=created_budgets,
            last_transaction_date=last_date,
        )
