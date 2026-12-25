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
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, status
from pocketbase import PocketBase
from pocketbase.errors import ClientResponseError

from app.models.domain import (
    Budget,
    Commodity,
    CommodityCandidate,
    CommodityKind,
    HoldingsReport,
    LedgerMovement,
    LedgerPosting,
    Location,
    LocationType,
    PricePoint,
    PriceSource,
    TradeSide,
)
from app.models.schemas import (
    BackupCounts,
    BackupPreviewResponse,
    BackupRestoreResult,
    BudgetCreate,
    BudgetRead,
    BudgetUpdate,
    CommodityCandidateRead,
    CommodityCreate,
    CommodityOverviewRead,
    CommodityPriceRefreshRead,
    CommodityRead,
    CommodityRefreshAllRead,
    CsvRowIssue,
    EntryCreate,
    EntryRead,
    EntryUpdate,
    ExistingLocationPlan,
    ImportPreviewResponse,
    ImportResult,
    LatestPriceRead,
    LocationCreate,
    LocationRead,
    LocationUpdate,
    NewLocationPlan,
    PriceRead,
    RestoreIssue,
    SlotAdjustResponse,
    TradeCreate,
    TradeRead,
    clean_name,
    format_money,
    format_price,
    format_quantity,
)
from app.services import prices as price_feeds
from app.services.backup import (
    APP_VERSION,
    BackupBudget,
    BackupBundle,
    BackupCommodity,
    BackupEntry,
    BackupError,
    BackupLocation,
    BackupPosting,
    BackupPrice,
    BackupProfile,
)
from app.services.backup import (
    decode as decode_backup,
)
from app.services.backup import (
    encode as encode_backup,
)
from app.services.import_rows import (
    ImportRow,
    ParsedCsv,
    natural_key,
    suggest_location_type,
)
from app.services.money_manager_io import (
    MoneyManagerParseError,
    parse_money_manager_xlsx,
)
from app.services.prices import resolve_price
from app.services.valuation import PriceBook, compute_holdings

LOCATIONS_COLLECTION = "locations"
BUDGETS_COLLECTION = "budgets"
ENTRIES_COLLECTION = "entries"
JOURNAL_COLLECTION = "journal"
COMMODITIES_COLLECTION = "commodities"
PRICES_COLLECTION = "prices"

# Only fetch columns the ledger readers actually use. A large account can have
# tens of thousands of entries and journal lines; PocketBase serialises every
# requested column, so trimming system/unused fields meaningfully reduces both
# PocketBase query work and response bytes. All fields used by the read models
# (including backup export/restore) are listed here.
_READ_FIELDS: dict[str, str] = {
    ENTRIES_COLLECTION: "id,date,note,created,updated",
    JOURNAL_COLLECTION: "id,entry,location,budget,commodity,qty,sequence",
    LOCATIONS_COLLECTION: "id,user,name,type,liquid,created,updated",
    BUDGETS_COLLECTION: "id,user,name,parent,created,updated",
    COMMODITIES_COLLECTION: "id,user,symbol,name,kind,precision,source,ref,created,updated",
    PRICES_COLLECTION: "id,user,commodity,date,price,source,as_of,created,updated",
}

# Price-feed credentials that travel in the account backup, mapped from the
# feed's name in the bundle to its ``users`` field. Add new feeds here.
FEED_API_KEY_FIELDS: dict[str, str] = {"coingecko": "coingecko_api_key"}


def _field(record: Any, name: str, default: Any = None) -> Any:
    """Read ``name`` from either a plain mapping or a PocketBase ``Record``."""
    if isinstance(record, dict):
        return record.get(name, default)
    return getattr(record, name, default)


def _is_movement(lines: list[Any]) -> bool:
    """A movement is two postings in the *same* commodity.

    A transfer, income or expense moves one commodity between slots; a trade's
    two legs are in different commodities and is a general journal entry, so it
    is excluded from the base-currency movement view.
    """
    if len(lines) != 2:
        return False
    return _field(lines[0], "commodity") == _field(lines[1], "commodity")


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
        # Request-scoped memo for expensive, read-only collection fetches. A
        # service instance lives for exactly one request, so analytics that read
        # the whole ledger several times (e.g. overview cells + cash flow +
        # holdings) only pay for one scan.
        self._memo: dict[str, Any] = {}

    def _memoized(self, key: str, loader: Callable[[], Any]) -> Any:
        if key not in self._memo:
            self._memo[key] = loader()
        return self._memo[key]

    def _invalidate(self) -> None:
        """Drop the request-scoped memo after any write."""
        self._memo.clear()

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
        source = _field(record, "source")
        return CommodityRead(
            id=_field(record, "id"),
            symbol=_field(record, "symbol"),
            name=_field(record, "name"),
            kind=CommodityKind(_field(record, "kind")),
            precision=int(_field(record, "precision", 2)),
            source=PriceSource(source) if source else None,
            ref=_field(record, "ref") or None,
            created=_as_datetime(_field(record, "created")),
            updated=_as_datetime(_field(record, "updated")),
        )

    @staticmethod
    def _commodity_domain(record: Any) -> Commodity:
        source = _field(record, "source")
        return Commodity(
            id=_field(record, "id"),
            symbol=_field(record, "symbol"),
            name=_field(record, "name"),
            kind=CommodityKind(_field(record, "kind")),
            precision=int(_field(record, "precision", 2)),
            source=PriceSource(source) if source else None,
            ref=_field(record, "ref") or None,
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

    @classmethod
    def _movement(cls, entry: Any, lines: list[Any]) -> tuple[Any, Decimal, Any, Any]:
        """Reconstruct ``(entry, amount, source_line, destination_line)``.

        A movement is stored as two ordered journal lines: the source
        (sequence 1, ``qty = -amount``) and the destination (sequence 2,
        ``qty = +amount``). Ordering, not the sign, identifies the two sides so
        negative amounts survive a round trip.
        """
        ordered = sorted(lines, key=lambda line: _field(line, "sequence") or 0)
        source = ordered[0] if ordered else {}
        destination = ordered[1] if len(ordered) > 1 else source
        amount = -Decimal(str(_field(source, "qty", "0")))
        return entry, amount, source, destination

    @classmethod
    def _entry_read(
        cls, entry: Any, lines: list[Any], price_book: PriceBook | None = None
    ) -> EntryRead:
        entry, amount, source, destination = cls._movement(entry, lines)
        commodity = _field(source, "commodity")
        base_amount: str | None = None
        if price_book is not None:
            _, _, value = price_book.value(commodity, amount, _as_datetime(_field(entry, "date")))
            base_amount = None if value is None else format_money(value)
        return EntryRead(
            id=_field(entry, "id"),
            transaction_date=_as_datetime(_field(entry, "date")),
            amount=format_money(amount),
            base_amount=base_amount,
            source_location=_field(source, "location"),
            source_budget=_field(source, "budget"),
            source_commodity=commodity,
            source_amount=format_quantity(amount),
            destination_location=_field(destination, "location"),
            destination_budget=_field(destination, "budget"),
            destination_commodity=_field(destination, "commodity"),
            destination_amount=format_quantity(_field(destination, "qty", "0")),
            description=_field(entry, "note"),
            created=_as_datetime(_field(entry, "created")),
            updated=_as_datetime(_field(entry, "updated")),
        )

    @classmethod
    def _entry_domain(cls, entry: Any, lines: list[Any]) -> LedgerMovement:
        entry, amount, source, destination = cls._movement(entry, lines)
        return LedgerMovement(
            id=_field(entry, "id"),
            amount=amount,
            transaction_date=_as_datetime(_field(entry, "date")),
            source_location_id=_field(source, "location"),
            source_budget_id=_field(source, "budget"),
            destination_location_id=_field(destination, "location"),
            destination_budget_id=_field(destination, "budget"),
            description=_field(entry, "note"),
            commodity=_field(source, "commodity"),
        )

    # ------------------------------------------------------------------ #
    # Low level fetch helpers (returns raw PocketBase records)
    # ------------------------------------------------------------------ #
    def _fetch_collection(self, collection: str, order: str = "-created") -> list[Any]:
        # PocketBase >= v0.40 renamed the list `sort` parameter to `order`.
        # Older generations simply ignore the unknown `order` param. Read a
        # full page first to learn the page count, then fetch remaining pages
        # concurrently: a large ledger otherwise makes dozens of sequential
        # round trips, which dominated dashboard/report load time.
        params: dict[str, Any] = {
            "filter": f'user = "{self.user_id}"',
            "order": order,
        }
        if collection in _READ_FIELDS:
            params["fields"] = _READ_FIELDS[collection]
        service = self.client.collection(collection)
        try:
            get_list = getattr(service, "get_list", None)
            if get_list is None:
                # Older SDK/double without get_list support.
                return list(service.get_full_list(batch=1000, query_params=params))

            first = get_list(page=1, per_page=1000, query_params=dict(params))
            items = list(first.items)
            total_pages = int(getattr(first, "total_pages", 0) or 0)
            if total_pages <= 1:
                return items

            def fetch_page(page: int) -> list[Any]:
                result = get_list(
                    page=page,
                    per_page=1000,
                    # Subsequent pages do not need a total count; skipping it
                    # avoids an extra COUNT(*) per page in PocketBase.
                    query_params={**params, "skipTotal": 1},
                )
                return list(result.items)

            workers = min(6, total_pages - 1)
            with ThreadPoolExecutor(max_workers=workers) as pool:
                for page_items in pool.map(fetch_page, range(2, total_pages + 1)):
                    items.extend(page_items)
            return items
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
            message = ""
            if isinstance(exc.data, dict):
                message = str(exc.data.get("message") or "")
            if "collection" in message.lower():
                return HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=(
                        "PocketBase collections are not initialised yet. Run "
                        "backend/scripts/bootstrap_pb.py to create them."
                    ),
                )
            return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
        if exc.status == 400:
            return HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc.data))
        if exc.status in (401, 403):
            return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")
        return HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"PocketBase error: {exc}")

    # ------------------------------------------------------------------ #
    # Commodities (per-user; discovery is live, nothing global is stored)
    # ------------------------------------------------------------------ #
    def _commodity_records(self) -> list[Any]:
        """The account's commodity records (fetched once per request)."""
        return self._memoized(
            "commodity_records",
            lambda: self._fetch_collection(COMMODITIES_COLLECTION, "symbol"),
        )

    def load_commodities(self) -> list[Commodity]:
        """The account's commodities as domain objects."""
        return self._memoized(
            "commodities",
            lambda: [self._commodity_domain(record) for record in self._commodity_records()],
        )

    def list_commodities(self) -> list[CommodityRead]:
        """The account's commodities (what the ledger pickers show)."""
        return [self._commodity_read(record) for record in self._commodity_records()]

    def add_commodity(self, payload: CommodityCreate) -> CommodityRead:
        """Add a source-discovered commodity to the account.

        Idempotent by symbol: re-adding an existing symbol returns the stored
        row rather than creating a duplicate.
        """
        symbol = payload.symbol.strip().upper()
        existing = next(
            (
                record
                for record in self._commodity_records()
                if str(_field(record, "symbol", "")).upper() == symbol
            ),
            None,
        )
        if existing is not None:
            return self._commodity_read(existing)
        data = {
            "user": self.user_id,
            "symbol": symbol,
            "name": payload.name.strip(),
            "kind": payload.kind.value,
            "precision": payload.precision,
            "source": payload.source.value if payload.source else "",
            "ref": (payload.ref or "").strip(),
        }
        try:
            record = self.client.collection(COMMODITIES_COLLECTION).create(data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        self._invalidate()
        return self._commodity_read(record)

    def discover_commodities(
        self, source: PriceSource | None, query: str
    ) -> list[CommodityCandidateRead]:
        """Search sources for commodities to add (nothing is stored until added).

        With no ``source`` the query is run across every source and merged.
        """
        api_key = self.get_coingecko_api_key()
        with price_feeds.default_client() as client:
            candidates: list[CommodityCandidate] = (
                price_feeds.discover_commodities(client, source, query, api_key)
                if source is not None
                else price_feeds.discover_all(client, query, api_key)
            )
        return [
            CommodityCandidateRead(
                symbol=item.symbol,
                name=item.name,
                kind=item.kind,
                precision=item.precision,
                source=item.source,
                ref=item.ref,
            )
            for item in candidates
        ]

    def _any_matching(self, collection: str, filter_expr: str) -> bool:
        """Whether any of the user's records in ``collection`` match a filter."""
        try:
            records = self.client.collection(collection).get_full_list(
                batch=500,
                query_params={"filter": f'({filter_expr}) && user = "{self.user_id}"'},
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return bool(records)

    def _commodity_referenced(self, commodity_id: str) -> str | None:
        """The reason a commodity cannot be removed, or ``None`` when it can.

        Stored prices do not block removal: they are deleted along with the
        commodity (see :meth:`remove_commodity`) since a price without its
        commodity is meaningless. Only the base currency and commodities used by
        entries are protected.
        """
        if commodity_id == self._base_commodity_id():
            return "it is your base currency"
        if self._any_matching(JOURNAL_COLLECTION, f'commodity = "{commodity_id}"'):
            return "it is used by existing entries"
        return None

    def remove_commodity(self, commodity_id: str) -> None:
        """Remove a commodity from the account, deleting its stored prices.

        Refused while the commodity is the base currency or is referenced by
        entries, so removing it can never orphan ledger history. Its prices are
        removed with it.
        """
        record = self._fetch_one(COMMODITIES_COLLECTION, commodity_id)
        reason = self._commodity_referenced(commodity_id)
        if reason is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Cannot remove this commodity: {reason}",
            )
        try:
            for price in self._fetch_collection(PRICES_COLLECTION, "-date"):
                if _field(price, "commodity") == commodity_id:
                    self.client.collection(PRICES_COLLECTION).delete(_field(price, "id"))
            self.client.collection(COMMODITIES_COLLECTION).delete(_field(record, "id"))
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        self._invalidate()

    # ------------------------------------------------------------------ #
    # Prices
    # ------------------------------------------------------------------ #
    def get_base_currency(self) -> str:
        """The signed-in user's reporting currency symbol (defaults to USD).

        The base is only a presentation default: it may be stored as a
        ``base_commodity`` relation or legacy ``base_currency`` text.
        """

        def resolve() -> str:
            try:
                record = self.client.collection("users").get_one(self.user_id)
            except ClientResponseError:
                return "USD"
            commodity_id = _field(record, "base_commodity")
            if commodity_id:
                for commodity in self.load_commodities():
                    if commodity.id == commodity_id:
                        return commodity.symbol
            return str(_field(record, "base_currency") or "USD")

        return self._memoized("base_currency", resolve)

    def get_coingecko_api_key(self) -> str | None:
        """The user's stored CoinGecko Demo API key, or ``None`` when unset.

        Raises no error when the key is missing or unreadable: price feeds fall
        back to the shared keyless pool.
        """

        def resolve() -> str | None:
            try:
                record = self.client.collection("users").get_one(self.user_id)
            except ClientResponseError:
                return None
            return str(_field(record, "coingecko_api_key") or "").strip() or None

        return self._memoized("coingecko_api_key", resolve)

    def test_coingecko_connection(self, api_key: str | None = None) -> price_feeds.FeedCheck:
        """Probe CoinGecko with ``api_key`` (or the stored one) and report back.

        An explicit key lets the user try a value before saving it; when it is
        blank the stored key is used, and with neither the check is keyless.
        """
        key = (api_key or "").strip() or self.get_coingecko_api_key()
        with price_feeds.default_client() as client:
            return price_feeds.check_coingecko(client, key)

    def _base_commodity_id(self) -> str | None:
        """The commodity id matching the user's base symbol, if catalogued.

        Returns ``None`` only when the commodity catalogue has no base row (e.g.
        an unseeded environment); production catalogues always contain it.
        """
        symbol = self.get_base_currency()
        for commodity in self.load_commodities():
            if commodity.symbol == symbol:
                return commodity.id
        return None

    def _resolve_commodity(self, value: str | None) -> Commodity | None:
        """Resolve a commodity id or symbol to a commodity (base when omitted)."""
        commodities = self.load_commodities()
        if not value:
            base_symbol = self.get_base_currency()
            return next((item for item in commodities if item.symbol == base_symbol), None)
        key = value.strip().upper()
        for commodity in commodities:
            if commodity.id == value or commodity.symbol.upper() == key:
                return commodity
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=f"Unknown commodity {value!r}"
        )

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
        points = self._memoized(
            "prices",
            lambda: [
                self._price_domain(record)
                for record in self._fetch_collection(PRICES_COLLECTION, "-date")
            ],
        )
        if commodity_id is not None:
            return [point for point in points if point.commodity_id == commodity_id]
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
        self._invalidate()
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
        self._invalidate()
        return self._price_read(record, symbols.get(commodity_id, ""))

    def latest_prices(self, before: datetime | None = None) -> list[LatestPriceRead]:
        """Resolve the latest stored price per commodity at or before ``before``."""
        return self._memoized(
            ("latest_prices", before),
            lambda: self._latest_prices_uncached(before),
        )

    def _latest_prices_uncached(self, before: datetime | None) -> list[LatestPriceRead]:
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
                    as_of=resolved.as_of,
                )
            )
        return results

    def commodities_overview(self) -> list[CommodityOverviewRead]:
        """The account's commodities with their last-known price in the base.

        A pure read: it never calls a feed. Commodities with no stored price
        come back with ``price=None``.
        """
        latest = {item.commodity: item for item in self.latest_prices()}
        rows: list[CommodityOverviewRead] = []
        for commodity in self.load_commodities():
            price = latest.get(commodity.id)
            rows.append(
                CommodityOverviewRead(
                    id=commodity.id,
                    symbol=commodity.symbol,
                    name=commodity.name,
                    kind=commodity.kind,
                    precision=commodity.precision,
                    source=commodity.source,
                    ref=commodity.ref,
                    price=price.price if price else None,
                    price_source=price.source if price else None,
                    as_of=price.as_of if price else None,
                )
            )
        return rows

    def refresh_commodity_price(self, commodity_id: str) -> CommodityPriceRefreshRead:
        """Fetch one commodity's current price from its feed and store it.

        Deliberately per-commodity and best-effort: only the requested symbol
        is persisted. Feed failures are reported rather than raised so the
        caller can show the connection result.
        """
        commodities = self.load_commodities()
        commodity = next((item for item in commodities if item.id == commodity_id), None)
        if commodity is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown commodity")
        if commodity.kind not in (
            CommodityKind.CURRENCY,
            CommodityKind.CRYPTO,
            CommodityKind.STOCK,
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"No price feed is available for {commodity.kind.value} commodities",
            )

        base_symbol = self.get_base_currency()
        as_of = datetime.now(UTC)
        with price_feeds.default_client() as client:
            batch = price_feeds.build_quotes(
                commodities,
                base_symbol,
                {commodity.symbol},
                client,
                as_of,
                self.get_coingecko_api_key(),
            )

        updated = False
        for quote in batch.quotes:
            if self.upsert_price(quote.commodity_id, quote.date, quote.price, quote.source, quote.as_of):
                updated = True

        row = next(
            (item for item in self.commodities_overview() if item.id == commodity_id), None
        )
        assert row is not None  # commodities_overview covers the same catalogue
        if updated:
            # A price was stored, so provider fallbacks (e.g. Yahoo → Nasdaq)
            # are not failures worth surfacing.
            errors: list[str] = []
        else:
            errors = list(batch.errors) or [
                f"No price feed returned a value for {commodity.symbol}"
            ]
        return CommodityPriceRefreshRead(updated=updated, commodity=row, errors=errors)

    def refresh_all_commodity_prices(self) -> CommodityRefreshAllRead:
        """Fetch current prices for every feedable commodity in the account.

        One feed pull values every commodity a provider covers (FX, crypto,
        stocks). A stored price is refreshed unless a manual override exists for
        the day, in which case it is left untouched.
        """
        commodities = self.load_commodities()
        base_symbol = self.get_base_currency()
        as_of = datetime.now(UTC)
        with price_feeds.default_client() as client:
            batch = price_feeds.build_quotes(
                commodities, base_symbol, None, client, as_of, self.get_coingecko_api_key()
            )

        updated = 0
        for quote in batch.quotes:
            if self.upsert_price(quote.commodity_id, quote.date, quote.price, quote.source, quote.as_of):
                updated += 1
        return CommodityRefreshAllRead(
            updated=updated,
            skipped=batch.skipped,
            errors=list(batch.errors),
        )

    # ------------------------------------------------------------------ #
    # Locations
    # ------------------------------------------------------------------ #
    def _location_records(self) -> list[Any]:
        return self._memoized(
            "location_records",
            lambda: self._fetch_collection(LOCATIONS_COLLECTION, "created"),
        )

    def list_locations(self) -> list[LocationRead]:
        return [self._location_read(record) for record in self._location_records()]

    def load_locations(self) -> list[Location]:
        return self._memoized(
            "locations",
            lambda: [self._location_domain(record) for record in self._location_records()],
        )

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
        self._invalidate()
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
        self._invalidate()
        return self._location_read(record)

    def delete_location(self, location_id: str) -> None:
        self._fetch_one(LOCATIONS_COLLECTION, location_id)
        try:
            self.client.collection(LOCATIONS_COLLECTION).delete(location_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        self._invalidate()

    # ------------------------------------------------------------------ #
    # Budgets
    # ------------------------------------------------------------------ #
    def _budget_records(self) -> list[Any]:
        return self._memoized(
            "budget_records",
            lambda: self._fetch_collection(BUDGETS_COLLECTION, "created"),
        )

    def list_budgets(self) -> list[BudgetRead]:
        return [self._budget_read(record) for record in self._budget_records()]

    def load_budgets(self) -> list[Budget]:
        return self._memoized(
            "budgets",
            lambda: [self._budget_domain(record) for record in self._budget_records()],
        )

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
        self._invalidate()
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
        self._invalidate()
        return self._budget_read(record)

    def delete_budget(self, budget_id: str) -> None:
        self._fetch_one(BUDGETS_COLLECTION, budget_id)
        try:
            self.client.collection(BUDGETS_COLLECTION).delete(budget_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        self._invalidate()

    # ------------------------------------------------------------------ #
    # Movements (movements stored as an entry + two journal lines)
    # ------------------------------------------------------------------ #
    def _all_entry_lines(self) -> tuple[list[Any], dict[str, list[Any]]]:
        """Every entry (any shape) and its lines, ordered newest-first.

        Memoised for the request: the overview, cash flow and holdings all read
        the whole ledger, and re-scanning it per reader dominated load time.
        """
        return self._memoized("all_entry_lines", self._fetch_all_entry_lines)

    def _fetch_all_entry_lines(self) -> tuple[list[Any], dict[str, list[Any]]]:
        # Fetch headers and legs at the same time; each full scan is
        # paginated in parallel, so doing them sequentially doubles latency.
        with ThreadPoolExecutor(max_workers=2) as pool:
            entries_future = pool.submit(self._fetch_collection, ENTRIES_COLLECTION, "-date")
            journal_future = pool.submit(self._fetch_collection, JOURNAL_COLLECTION, "sequence")
            entries = entries_future.result()
            journal = journal_future.result()
        by_entry: dict[str, list[Any]] = defaultdict(list)
        for line in journal:
            by_entry[_field(line, "entry")].append(line)
        return entries, by_entry

    def _entry_lines(self) -> tuple[list[Any], dict[str, list[Any]]]:
        """Movement entries (base-currency, two postings) and their lines."""
        entries, by_entry = self._all_entry_lines()
        movements = [entry for entry in entries if _is_movement(by_entry.get(_field(entry, "id"), []))]
        return movements, by_entry

    def _lines_for(self, entry_id: str) -> list[Any]:
        """Ordered journal lines belonging to one entry."""
        try:
            lines = list(
                self.client.collection(JOURNAL_COLLECTION).get_full_list(
                    batch=500,
                    query_params={
                        "filter": f'user = "{self.user_id}" && entry = "{entry_id}"',
                        "order": "sequence",
                    },
                )
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return sorted(lines, key=lambda line: _field(line, "sequence") or 0)

    def list_entries(self) -> list[EntryRead]:
        entries, by_entry = self._all_entry_lines()
        book = self.price_book()
        return [
            self._entry_read(entry, by_entry.get(_field(entry, "id"), []), book)
            for entry in entries
        ]

    def movement_count(self) -> int:
        """Number of two-leg base-currency movements in the account."""
        return len(self._entry_lines()[0])

    def load_movements(self) -> list[LedgerMovement]:
        return self._memoized("movements", self._load_movements_uncached)

    def _load_movements_uncached(self) -> list[LedgerMovement]:
        entries, by_entry = self._entry_lines()
        return [
            self._entry_domain(entry, by_entry.get(_field(entry, "id"), [])) for entry in entries
        ]

    def load_valued_movements(self, price_book: PriceBook, latest: bool = False) -> list[LedgerMovement]:
        """Movements with ``amount`` converted to base currency.

        Flow reports value at each movement's movement date; stock reports
        pass ``latest=True`` to value at the most recent price. Unpriced
        movements are dropped so a missing price never becomes a silent zero.
        """
        return self._memoized(
            ("valued_movements", latest, id(price_book)),
            lambda: self._load_valued_movements_uncached(price_book, latest),
        )

    def _load_valued_movements_uncached(
        self, price_book: PriceBook, latest: bool
    ) -> list[LedgerMovement]:
        movements = self.load_movements()
        now = datetime.now(UTC) if latest else None
        valued: list[LedgerMovement] = []
        for movement in movements:
            target = now or movement.transaction_date
            _, _, value = price_book.value(movement.commodity, movement.amount, target)
            if value is None:
                continue
            valued.append(replace(movement, amount=value))
        return valued

    def get_entry(self, entry_id: str) -> EntryRead:
        entry = self._fetch_one(ENTRIES_COLLECTION, entry_id)
        return self._entry_read(entry, self._lines_for(entry_id), self.price_book())

    def _write_entry_lines(self, entry_id: str, lines: list[dict[str, Any]]) -> None:
        """Persist the ordered journal lines that make up an entry.

        Each line carries its own location, budget, commodity and signed
        quantity, so a movement (two same-commodity legs) and a trade (two
        different-commodity legs) are written the same way.
        """
        self._invalidate()
        for line in lines:
            self.client.collection(JOURNAL_COLLECTION).create(
                {"user": self.user_id, "entry": entry_id, **line}
            )

    def _delete_lines(self, entry_id: str) -> None:
        self._invalidate()
        for line in self._lines_for(entry_id):
            self.client.collection(JOURNAL_COLLECTION).delete(_field(line, "id"))

    def validate_ledger_nodes(
        self,
        source_location: str,
        source_budget: str,
        destination_location: str,
        destination_budget: str,
        source_commodity: str | None = None,
        destination_commodity: str | None = None,
    ) -> None:
        """
        Enforce double-entry integrity rules before a movement is persisted.

        Every referenced node must exist and belong to the authenticated user,
        and every financial movement must touch the internal economy. The two
        sides may share a location/budget only when they differ in commodity
        (e.g. buying crypto inside the same account).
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
        if (
            source.id == destination.id
            and source_budget == destination_budget
            and (source_commodity or None) == (destination_commodity or None)
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source and destination must differ in at least one dimension",
            )

    def _entry_sides(
        self,
        source_amount: Decimal | None,
        destination_amount: Decimal | None,
        source_commodity: str | None,
        destination_commodity: str | None,
        fallback_amount: Decimal | None = None,
        fallback_commodity: str | None = None,
    ) -> tuple[Decimal, Decimal, Commodity | None, Commodity | None]:
        """Normalise a two-sided entry's amounts and commodities.

        Missing side amounts fall back to ``fallback_amount`` (the importer's
        single value) and missing commodities to ``fallback_commodity`` then the
        user's base. Amounts are magnitudes; the source is stored negated.
        """
        source_value = source_amount if source_amount is not None else fallback_amount
        destination_value = destination_amount if destination_amount is not None else fallback_amount
        if source_value is None or destination_value is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Both source and destination amounts are required",
            )
        source_commodity = self._resolve_commodity(
            source_commodity if source_commodity is not None else fallback_commodity
        )
        destination_commodity = self._resolve_commodity(
            destination_commodity if destination_commodity is not None else fallback_commodity
        )
        if (
            source_commodity is not None
            and destination_commodity is not None
            and source_commodity.id == destination_commodity.id
            and source_value != destination_value
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A same-commodity entry must balance: source and destination amounts must match",
            )
        return source_value, destination_value, source_commodity, destination_commodity

    def create_entry(self, payload: EntryCreate) -> EntryRead:
        source_amount, destination_amount, source_commodity, destination_commodity = self._entry_sides(
            payload.source_amount,
            payload.destination_amount,
            payload.source_commodity,
            payload.destination_commodity,
            payload.amount,
            payload.commodity,
        )
        self.validate_ledger_nodes(
            source_location=payload.source_location,
            source_budget=payload.source_budget,
            destination_location=payload.destination_location,
            destination_budget=payload.destination_budget,
            source_commodity=source_commodity.id if source_commodity else None,
            destination_commodity=destination_commodity.id if destination_commodity else None,
        )
        entry_data: dict[str, Any] = {
            "user": self.user_id,
            "date": _encode_pb_datetime(payload.transaction_date),
        }
        if payload.description:
            entry_data["note"] = payload.description
        try:
            entry = self.client.collection(ENTRIES_COLLECTION).create(entry_data)
            entry_id = _field(entry, "id")
            self._write_entry_lines(
                entry_id,
                [
                    {
                        "sequence": 1,
                        "location": payload.source_location,
                        "budget": payload.source_budget,
                        "commodity": source_commodity.id if source_commodity else None,
                        "qty": format(-source_amount, "f"),
                    },
                    {
                        "sequence": 2,
                        "location": payload.destination_location,
                        "budget": payload.destination_budget,
                        "commodity": destination_commodity.id if destination_commodity else None,
                        "qty": format(destination_amount, "f"),
                    },
                ],
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._entry_read(entry, self._lines_for(entry_id), self.price_book())

    def update_entry(self, entry_id: str, payload: EntryUpdate) -> EntryRead:
        entry = self._fetch_one(ENTRIES_COLLECTION, entry_id)
        _, source_amount, source, destination = self._movement(entry, self._lines_for(entry_id))
        destination_amount = Decimal(str(_field(destination, "qty", "0")))

        next_source_location = payload.source_location or _field(source, "location")
        next_source_budget = payload.source_budget or _field(source, "budget")
        next_destination_location = payload.destination_location or _field(destination, "location")
        next_destination_budget = payload.destination_budget or _field(destination, "budget")

        next_source_amount = payload.source_amount
        if next_source_amount is None:
            next_source_amount = payload.amount if payload.amount is not None else source_amount
        next_destination_amount = payload.destination_amount
        if next_destination_amount is None:
            next_destination_amount = payload.amount if payload.amount is not None else destination_amount

        source_value = payload.source_commodity if payload.source_commodity is not None else payload.commodity
        destination_value = payload.destination_commodity if payload.destination_commodity is not None else payload.commodity
        source_commodity = self._resolve_commodity(
            source_value if source_value is not None else _field(source, "commodity")
        )
        destination_commodity = self._resolve_commodity(
            destination_value if destination_value is not None else _field(destination, "commodity")
        )
        if (
            source_commodity is not None
            and destination_commodity is not None
            and source_commodity.id == destination_commodity.id
            and next_source_amount != next_destination_amount
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A same-commodity entry must balance: source and destination amounts must match",
            )

        self.validate_ledger_nodes(
            source_location=next_source_location,
            source_budget=next_source_budget,
            destination_location=next_destination_location,
            destination_budget=next_destination_budget,
            source_commodity=source_commodity.id if source_commodity else None,
            destination_commodity=destination_commodity.id if destination_commodity else None,
        )

        entry_data: dict[str, Any] = {}
        if payload.transaction_date is not None:
            entry_data["date"] = _encode_pb_datetime(payload.transaction_date)
        if payload.description is not None:
            entry_data["note"] = payload.description

        try:
            if entry_data:
                entry = self.client.collection(ENTRIES_COLLECTION).update(entry_id, entry_data)
            self._delete_lines(entry_id)
            self._write_entry_lines(
                entry_id,
                [
                    {
                        "sequence": 1,
                        "location": next_source_location,
                        "budget": next_source_budget,
                        "commodity": source_commodity.id if source_commodity else None,
                        "qty": format(-next_source_amount, "f"),
                    },
                    {
                        "sequence": 2,
                        "location": next_destination_location,
                        "budget": next_destination_budget,
                        "commodity": destination_commodity.id if destination_commodity else None,
                        "qty": format(next_destination_amount, "f"),
                    },
                ],
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        return self._entry_read(entry, self._lines_for(entry_id), self.price_book())

    def delete_entry(self, entry_id: str) -> None:
        entry = self._fetch_one(ENTRIES_COLLECTION, entry_id)
        try:
            self._delete_lines(entry_id)
            self.client.collection(ENTRIES_COLLECTION).delete(_field(entry, "id"))
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

    # ------------------------------------------------------------------ #
    # Reconciliation (force-adjust a commodity slot)
    # ------------------------------------------------------------------ #
    def reconcile_settings(self) -> tuple[str, str, datetime]:
        """The saved Settings → Reconciliation parameters for this user."""
        record = self.client.collection("users").get_one(self.user_id)
        location_id = _field(record, "reconcile_location")
        budget_id = _field(record, "reconcile_budget")
        raw_date = _field(record, "reconcile_date")
        if not location_id or not budget_id or not raw_date:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Set the reconciliation parameters in Settings first",
            )
        return str(location_id), str(budget_id), _as_datetime(raw_date)

    def location_quantity(self, location_id: str, commodity_id: str | None) -> Decimal:
        """The location's total quantity of one commodity, summed across budgets.

        A location's holding is budget-agnostic (see ``compute_holdings``); the
        budget only decides which slot an adjustment is booked on.
        """
        total = Decimal(0)
        for posting in self.load_postings():
            if posting.location_id == location_id and (posting.commodity or None) == (
                commodity_id or None
            ):
                total += posting.qty
        return total

    def adjust_slot(
        self, location: str, commodity: str | None, target: Decimal
    ) -> SlotAdjustResponse:
        """Force a location's total quantity of a commodity to ``target``.

        Only the requested commodity is touched. The difference is booked as one
        movement on the reconciler budget, offset by the reconciler location,
        which must be a ``system`` node: the adjustment is dated on the saved
        reconcile date and never counts as income or expense.
        """
        reconciler_id, budget_id, when = self.reconcile_settings()

        locations = {entry.id: entry for entry in self.load_locations()}
        budgets = {entry.id: entry for entry in self.load_budgets()}
        target_location = locations.get(location)
        reconciler = locations.get(reconciler_id)

        if target_location is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown location")
        if target_location.location_type != LocationType.INTERNAL:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only internal locations can be reconciled",
            )
        if reconciler_id == location:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The reconciler location must differ from the adjusted location",
            )
        if reconciler is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The reconciler location no longer exists",
            )
        if reconciler.location_type != LocationType.SYSTEM:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The reconciler location must be a system location",
            )
        if budget_id not in budgets:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The reconciler budget no longer exists",
            )

        resolved = self._resolve_commodity(commodity)
        commodity_id = resolved.id if resolved else None
        symbol = resolved.symbol if resolved else self.get_base_currency()

        previous = self.location_quantity(location, commodity_id)
        delta = target - previous
        if delta == 0:
            return SlotAdjustResponse(
                adjusted=False,
                entry=None,
                previous=format_quantity(previous),
                target=format_quantity(target),
                message="Already at the target amount",
            )

        amount = abs(delta)
        if delta > 0:
            source_location, destination_location = reconciler_id, location
        else:
            source_location, destination_location = location, reconciler_id

        entry = self.create_entry(
            EntryCreate(
                transaction_date=when,
                amount=amount,
                commodity=commodity_id,
                source_location=source_location,
                source_budget=budget_id,
                destination_location=destination_location,
                destination_budget=budget_id,
                description=f"Reconcile {symbol} to {format(target, 'f')}",
            )
        )
        return SlotAdjustResponse(
            adjusted=True,
            entry=entry,
            previous=format_quantity(previous),
            target=format_quantity(target),
            message="Slot reconciled",
        )

    # ------------------------------------------------------------------ #
    # Postings, trades and holdings
    # ------------------------------------------------------------------ #
    def load_postings(self) -> list[LedgerPosting]:
        """Every journal leg as a posting, with its entry's date.

        Reuses the memoised ledger scan so holding/valuation readers in the same
        request do not trigger another full fetch.
        """
        return self._memoized("postings", self._load_postings_uncached)

    def _load_postings_uncached(self) -> list[LedgerPosting]:
        entries, by_entry = self._all_entry_lines()
        entry_by_id = {_field(entry, "id"): entry for entry in entries}
        postings: list[LedgerPosting] = []
        for entry_id, lines in by_entry.items():
            entry = entry_by_id.get(entry_id)
            if entry is None:
                continue
            for line in lines:
                postings.append(
                    LedgerPosting(
                        id=_field(line, "id"),
                        entry_id=_field(line, "entry"),
                        transaction_date=_as_datetime(_field(entry, "date")),
                        location_id=_field(line, "location"),
                        budget_id=_field(line, "budget"),
                        commodity=_field(line, "commodity") or None,
                        qty=Decimal(str(_field(line, "qty", "0"))),
                    )
                )
        return postings

    def commodity_symbols(self) -> dict[str, str]:
        return self._memoized(
            "commodity_symbols",
            lambda: {commodity.id: commodity.symbol for commodity in self.load_commodities()},
        )

    def price_index(self) -> dict[str, Decimal]:
        """Latest known price per commodity id, in the user's base currency."""

        def resolve() -> dict[str, Decimal]:
            prices: dict[str, Decimal] = {}
            for latest in self.latest_prices():
                if latest.price is not None:
                    prices[latest.commodity] = Decimal(latest.price)
            return prices

        return self._memoized("price_index", resolve)

    def price_book(self) -> PriceBook:
        """Dated price lookup for valuing movements at a point in time."""

        def build() -> PriceBook:
            points_by: dict[str, list[PricePoint]] = defaultdict(list)
            for point in self.load_prices():
                points_by[point.commodity_id].append(point)
            return PriceBook(
                base_symbol=self.get_base_currency(),
                symbol_of=self.commodity_symbols(),
                points_by_commodity=points_by,
            )

        return self._memoized("price_book", build)

    def holdings(self) -> HoldingsReport:
        return compute_holdings(
            postings=self.load_postings(),
            locations=self.load_locations(),
            base_symbol=self.get_base_currency(),
            symbol_of=self.commodity_symbols(),
            price_index=self.price_index(),
        )

    def create_trade(self, payload: TradeCreate) -> TradeRead:
        """Record a buy/sell as an entry with a commodity leg and a cash leg."""
        locations = {location.id: location for location in self.load_locations()}
        budgets = {budget.id: budget for budget in self.load_budgets()}
        commodities = {commodity.id: commodity for commodity in self.load_commodities()}

        location = locations.get(payload.location)
        if location is None or location.location_type != LocationType.INTERNAL:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Trades must target an internal account",
            )
        if payload.budget not in budgets:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown budget")
        commodity = commodities.get(payload.commodity)
        if commodity is None:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown commodity")
        if commodity.symbol == self.get_base_currency():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot trade the base currency against itself",
            )

        base_amount = payload.quantity * payload.price
        if payload.side == TradeSide.BUY:
            commodity_qty, base_qty = payload.quantity, -base_amount
        else:
            commodity_qty, base_qty = -payload.quantity, base_amount

        entry_data: dict[str, Any] = {
            "user": self.user_id,
            "date": _encode_pb_datetime(payload.date),
        }
        if payload.note:
            entry_data["note"] = payload.note
        try:
            entry = self.client.collection(ENTRIES_COLLECTION).create(entry_data)
            entry_id = _field(entry, "id")
            cash_leg = {
                "location": payload.location,
                "budget": payload.budget,
                "commodity": self._base_commodity_id(),
                "qty": format(base_qty, "f"),
            }
            commodity_leg = {
                "location": payload.location,
                "budget": payload.budget,
                "commodity": payload.commodity,
                "qty": format(commodity_qty, "f"),
            }
            # Source (sequence 1) is the leg leaving the account: cash on a buy,
            # the commodity on a sell. The destination (sequence 2) is received.
            ordered = [cash_leg, commodity_leg] if payload.side == TradeSide.BUY else [commodity_leg, cash_leg]
            self._write_entry_lines(
                entry_id,
                [{**line, "sequence": index} for index, line in enumerate(ordered, start=1)],
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

        return TradeRead(
            id=entry_id,
            date=payload.date,
            note=payload.note,
            location=payload.location,
            budget=payload.budget,
            commodity=payload.commodity,
            symbol=commodity.symbol,
            side=payload.side,
            quantity=format_quantity(payload.quantity),
            price=format_price(payload.price),
            base_amount=format_money(base_amount),
        )

    def list_trades(self) -> list[TradeRead]:
        """Every two-leg entry with exactly one commodity leg, newest first."""
        entries = {
            _field(entry, "id"): entry for entry in self._fetch_collection(ENTRIES_COLLECTION, "-date")
        }
        symbols = self.commodity_symbols()
        base_id = self._base_commodity_id()
        by_entry: dict[str, list[Any]] = defaultdict(list)
        for line in self._fetch_collection(JOURNAL_COLLECTION, "sequence"):
            by_entry[_field(line, "entry")].append(line)

        trades: list[TradeRead] = []
        for entry_id, lines in by_entry.items():
            entry = entries.get(entry_id)
            if entry is None or len(lines) != 2:
                continue
            commodity_lines = [
                line for line in lines if _field(line, "commodity") and _field(line, "commodity") != base_id
            ]
            base_lines = [
                line
                for line in lines
                if not _field(line, "commodity") or _field(line, "commodity") == base_id
            ]
            if len(commodity_lines) != 1 or len(base_lines) != 1:
                continue
            commodity_line, base_line = commodity_lines[0], base_lines[0]
            commodity_qty = Decimal(str(_field(commodity_line, "qty", "0")))
            base_qty = Decimal(str(_field(base_line, "qty", "0")))
            if commodity_qty == 0:
                continue
            side = TradeSide.BUY if commodity_qty > 0 else TradeSide.SELL
            quantity = abs(commodity_qty)
            base_amount = -base_qty if side == TradeSide.BUY else base_qty
            price = base_amount / quantity if quantity else Decimal(0)
            commodity_id = _field(commodity_line, "commodity")
            trades.append(
                TradeRead(
                    id=entry_id,
                    date=_as_datetime(_field(entry, "date")),
                    note=_field(entry, "note"),
                    location=_field(commodity_line, "location"),
                    budget=_field(commodity_line, "budget"),
                    commodity=commodity_id,
                    symbol=symbols.get(commodity_id, commodity_id),
                    side=side,
                    quantity=format_quantity(quantity),
                    price=format_price(price),
                    base_amount=format_money(base_amount),
                )
            )
        trades.sort(key=lambda trade: trade.date, reverse=True)
        return trades

    # ------------------------------------------------------------------ #
    # Money Manager import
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
        symbols = self.commodity_symbols()
        base_symbol = self.get_base_currency()
        entries, by_entry = self._entry_lines()

        keys: set[tuple[object, ...]] = set()
        for entry in entries:
            _, amount, source, destination = self._movement(entry, by_entry.get(_field(entry, "id"), []))
            commodity_id = _field(source, "commodity")
            symbol = symbols.get(commodity_id, base_symbol) if commodity_id else base_symbol
            keys.add(
                (
                    _as_datetime(_field(entry, "date")).date(),
                    format_money(amount),
                    symbol,
                    location_names.get(_field(source, "location"), _field(source, "location")),
                    budget_names.get(_field(source, "budget"), _field(source, "budget")),
                    location_names.get(_field(destination, "location"), _field(destination, "location")),
                    budget_names.get(_field(destination, "budget"), _field(destination, "budget")),
                    _field(entry, "note") or "",
                )
            )
        return keys

    def _parse_money_manager(self, content: bytes) -> ParsedCsv:
        """Parse a Money Manager export workbook, translating errors to HTTP 400."""
        try:
            return parse_money_manager_xlsx(content)
        except MoneyManagerParseError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    def money_manager_preview(
        self, content: bytes, file_name: str, only_after_last: bool = True, commodity: str | None = None
    ) -> ImportPreviewResponse:
        return self._preview_parsed(
            self._parse_money_manager(content), file_name, only_after_last, commodity
        )

    def _latest_entry_date(self) -> datetime | None:
        """Most recent transaction_date across the user's ledger (or None)."""
        dates = [movement.transaction_date for movement in self.load_movements()]
        return max(dates) if dates else None

    def _gate_rows_to_after_last(
        self, rows: list[ImportRow], only_after_last: bool
    ) -> tuple[list[ImportRow], int, datetime | None]:
        """
        Restrict parsed rows to those strictly newer than the latest ledger day.

        When ``only_after_last`` is true, any row dated on or before the latest
        existing movement is excluded (the whole last day is dropped) and
        counted separately. Returns ``(kept_rows, skipped_count, last_date)``.
        With an empty ledger there is no reference date and nothing is skipped.
        """
        if not only_after_last:
            return rows, 0, None
        last_date = self._latest_entry_date()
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
        self,
        parsed: ParsedCsv,
        file_name: str,
        only_after_last: bool = True,
        commodity: str | None = None,
    ) -> ImportPreviewResponse:
        resolved = self._resolve_commodity(commodity)
        symbol = resolved.symbol if resolved else self.get_base_currency()
        existing_keys = self._existing_ledger_keys()
        gated_rows, skipped_before_last, last_date = self._gate_rows_to_after_last(
            parsed.rows, only_after_last
        )
        rows_to_create = [row for row in gated_rows if natural_key(row, symbol) not in existing_keys]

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
            commodity=symbol,
            invalid_rows=[CsvRowIssue(row_number=issue.row_number, reason=issue.reason) for issue in parsed.issues],
            existing_locations=existing_location_plans,
            new_locations=new_location_plans,
            budgets_to_create=budgets_to_create,
        )

    def import_money_manager(
        self,
        content: bytes,
        location_types: dict[str, str] | None = None,
        only_after_last: bool = True,
        commodity: str | None = None,
        on_progress: Callable[[int, int], None] | None = None,
    ) -> ImportResult:
        return self._import_parsed(
            self._parse_money_manager(content), location_types, only_after_last, commodity, on_progress
        )

    def _import_parsed(
        self,
        parsed: ParsedCsv,
        location_types: dict[str, str] | None = None,
        only_after_last: bool = True,
        commodity: str | None = None,
        on_progress: Callable[[int, int], None] | None = None,
    ) -> ImportResult:
        resolved = self._resolve_commodity(commodity)
        symbol = resolved.symbol if resolved else self.get_base_currency()
        commodity_id = resolved.id if resolved else None
        existing_keys = self._existing_ledger_keys()
        gated_rows, skipped_before_last, last_date = self._gate_rows_to_after_last(
            parsed.rows, only_after_last
        )
        rows_to_create = [row for row in gated_rows if natural_key(row, symbol) not in existing_keys]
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
        location_type_by_id = {
            location.id: location.location_type for location in existing_locations.values()
        }
        budget_ids = {budget.name: budget.id for budget in existing_budgets.values()}

        created_locations: list[str] = []
        for name in ordered_location_names:
            if name in location_ids:
                continue
            location_type = resolved_types.get(name) or suggest_location_type(name)
            record = self.create_location(LocationCreate(name=name, type=location_type))
            location_ids[name] = record.id
            location_type_by_id[record.id] = record.type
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
        total = len(rows_to_create)
        if on_progress is not None:
            on_progress(0, total)
        for processed, row in enumerate(rows_to_create, start=1):
            try:
                self._create_imported_entry(
                    row,
                    location_ids=location_ids,
                    location_type_by_id=location_type_by_id,
                    budget_ids=budget_ids,
                    commodity_id=commodity_id,
                )
                created += 1
            except HTTPException as exc:
                failed.append(CsvRowIssue(row_number=row.row_number, reason=self._detail_text(exc.detail)))
            if on_progress is not None:
                on_progress(processed, total)

        return ImportResult(
            created=created,
            skipped_duplicates=duplicates_skipped,
            skipped_before_last=skipped_before_last,
            skipped_zero=len(parsed.zero_row_numbers),
            failed=[CsvRowIssue(row_number=issue.row_number, reason=issue.reason) for issue in parsed.issues] + failed,
            created_locations=created_locations,
            created_budgets=created_budgets,
            last_transaction_date=last_date,
            commodity=symbol,
        )

    def _create_imported_entry(
        self,
        row: ImportRow,
        location_ids: dict[str, str],
        location_type_by_id: dict[str, LocationType],
        budget_ids: dict[str, str],
        commodity_id: str | None,
    ) -> None:
        """Persist one parsed import row with the fewest round trips.

        Mirrors :meth:`create_entry`'s integrity rules but reuses the location,
        budget and commodity lookups resolved once per import instead of
        re-reading whole collections (and revaluing every price) per row.
        """
        source_location = location_ids[row.source_location]
        destination_location = location_ids[row.destination_location]
        source_budget = budget_ids[row.source_budget]
        destination_budget = budget_ids[row.destination_budget]

        if (
            location_type_by_id.get(source_location) != LocationType.INTERNAL
            and location_type_by_id.get(destination_location) != LocationType.INTERNAL
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A financial movement must involve at least one internal location",
            )
        if source_location == destination_location and source_budget == destination_budget:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Source and destination must differ in at least one dimension",
            )

        entry_data: dict[str, Any] = {
            "user": self.user_id,
            "date": _encode_pb_datetime(row.transaction_date),
        }
        if row.description:
            entry_data["note"] = row.description
        try:
            entry = self.client.collection(ENTRIES_COLLECTION).create(entry_data)
            self._write_entry_lines(
                _field(entry, "id"),
                [
                    {
                        "sequence": 1,
                        "location": source_location,
                        "budget": source_budget,
                        "commodity": commodity_id,
                        "qty": format(-row.amount, "f"),
                    },
                    {
                        "sequence": 2,
                        "location": destination_location,
                        "budget": destination_budget,
                        "commodity": commodity_id,
                        "qty": format(row.amount, "f"),
                    },
                ],
            )
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

    # ------------------------------------------------------------------ #
    # Full-account backup / restore
    # ------------------------------------------------------------------ #
    def _user_record(self) -> Any:
        try:
            return self.client.collection("users").get_one(self.user_id)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc

    def _update_user_fields(self, data: dict[str, Any]) -> None:
        if not data:
            return
        try:
            self.client.collection("users").update(self.user_id, data)
        except ClientResponseError as exc:
            raise self._translate_error(exc) from exc
        self._invalidate()

    @staticmethod
    def _backup_reference_issues(bundle: BackupBundle) -> list[str]:
        """Postings that name a location, budget or commodity the bundle omits."""
        location_names = {item.name for item in bundle.locations}
        budget_names = {item.name for item in bundle.budgets}
        commodity_symbols = {item.symbol.upper() for item in bundle.commodities}
        issues: list[str] = []
        for index, entry in enumerate(bundle.entries, start=1):
            for posting in entry.postings:
                if posting.location not in location_names:
                    issues.append(f"entry {index}: unknown location {posting.location!r}")
                if posting.budget not in budget_names:
                    issues.append(f"entry {index}: unknown budget {posting.budget!r}")
                if posting.commodity and posting.commodity.upper() not in commodity_symbols:
                    issues.append(f"entry {index}: unknown commodity {posting.commodity!r}")
        for price in bundle.prices:
            if price.commodity.upper() not in commodity_symbols:
                issues.append(f"price: unknown commodity {price.commodity!r}")
        return issues

    def _parse_backup(self, content: bytes) -> BackupBundle:
        try:
            return decode_backup(content)
        except BackupError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    def export_backup(self) -> bytes:
        """Serialise the whole account into a portable ``.json.gz`` bundle."""
        locations = self.load_locations()
        budgets = self.load_budgets()
        commodities = self.load_commodities()
        symbol_of = {commodity.id: commodity.symbol for commodity in commodities}
        location_names = {location.id: location.name for location in locations}
        budget_names = {budget.id: budget.name for budget in budgets}

        entries, by_entry = self._all_entry_lines()
        bundle_entries: list[BackupEntry] = []
        for entry in sorted(entries, key=lambda item: _as_datetime(_field(item, "date"))):
            lines = sorted(
                by_entry.get(_field(entry, "id"), []),
                key=lambda line: _field(line, "sequence") or 0,
            )
            postings = []
            for line in lines:
                commodity_id = _field(line, "commodity") or None
                postings.append(
                    BackupPosting(
                        location=location_names.get(
                            _field(line, "location"), _field(line, "location")
                        ),
                        budget=budget_names.get(_field(line, "budget"), _field(line, "budget")),
                        commodity=symbol_of.get(commodity_id) if commodity_id else None,
                        qty=str(_field(line, "qty", "0")),
                        sequence=int(_field(line, "sequence") or 0),
                    )
                )
            bundle_entries.append(
                BackupEntry(
                    date=_as_datetime(_field(entry, "date")),
                    note=_field(entry, "note") or None,
                    postings=postings,
                )
            )

        bundle_prices = [
            BackupPrice(
                commodity=symbol_of.get(point.commodity_id, point.commodity_id),
                date=point.date,
                price=format_price(point.price),
                source=point.source,
                as_of=point.as_of,
            )
            for point in self.load_prices()
        ]

        profile_record = self._user_record()
        raw_reconcile_date = _field(profile_record, "reconcile_date")
        bundle = BackupBundle(
            app_version=APP_VERSION,
            exported_at=datetime.now(UTC),
            profile=BackupProfile(
                base_currency=self.get_base_currency(),
                reconcile_location=location_names.get(
                    _field(profile_record, "reconcile_location") or ""
                ),
                reconcile_budget=budget_names.get(_field(profile_record, "reconcile_budget") or ""),
                reconcile_date=_as_datetime(raw_reconcile_date) if raw_reconcile_date else None,
                feed_api_keys={
                    name: str(_field(profile_record, field) or "").strip()
                    for name, field in FEED_API_KEY_FIELDS.items()
                },
            ),
            locations=[
                BackupLocation(
                    name=location.name, type=location.location_type, liquid=location.liquid
                )
                for location in locations
            ],
            budgets=[
                BackupBudget(
                    name=budget.name,
                    parent=budget_names.get(budget.parent_id) if budget.parent_id else None,
                )
                for budget in budgets
            ],
            commodities=[
                BackupCommodity(
                    symbol=item.symbol,
                    name=item.name,
                    kind=item.kind,
                    precision=item.precision,
                    source=item.source,
                    ref=item.ref,
                )
                for item in commodities
            ],
            entries=bundle_entries,
            prices=bundle_prices,
        )
        bundle.counts = {
            "entries": len(bundle_entries),
            "locations": len(bundle.locations),
            "budgets": len(bundle.budgets),
            "commodities": len(bundle.commodities),
            "prices": len(bundle.prices),
        }
        return encode_backup(bundle)

    def restore_preview(self, content: bytes) -> BackupPreviewResponse:
        """Summarise what a restore would replace, without changing anything."""
        bundle = self._parse_backup(content)
        return BackupPreviewResponse(
            format=bundle.format,
            format_version=bundle.format_version,
            app_version=bundle.app_version,
            exported_at=bundle.exported_at,
            backup=BackupCounts(
                entries=len(bundle.entries),
                locations=len(bundle.locations),
                budgets=len(bundle.budgets),
                commodities=len(bundle.commodities),
                prices=len(bundle.prices),
            ),
            current=BackupCounts(
                entries=len(self._all_entry_lines()[0]),
                locations=len(self.load_locations()),
                budgets=len(self.load_budgets()),
                commodities=len(self.load_commodities()),
                prices=len(self.load_prices()),
            ),
            base_currency=bundle.profile.base_currency,
            feed_api_keys=[
                name for name, key in bundle.profile.feed_api_keys.items() if key.strip()
            ],
            missing_commodities=[],
        )

    def _delete_records(
        self, collection: str, records: list[Any], tick: Callable[[], None]
    ) -> None:
        for record in records:
            try:
                self.client.collection(collection).delete(_field(record, "id"))
            except ClientResponseError as exc:
                raise self._translate_error(exc) from exc
            tick()

    @staticmethod
    def _profile_restore_data(
        bundle: BackupBundle,
        commodity_ids: dict[str, str],
        location_ids: dict[str, str],
        budget_ids: dict[str, str],
    ) -> dict[str, Any]:
        profile = bundle.profile
        data: dict[str, Any] = {}
        if profile.base_currency:
            symbol = profile.base_currency.strip().upper()
            data["base_currency"] = symbol
            match = commodity_ids.get(symbol)
            if match is not None:
                data["base_commodity"] = match
        if profile.reconcile_location is not None:
            data["reconcile_location"] = location_ids.get(profile.reconcile_location) or None
        if profile.reconcile_budget is not None:
            data["reconcile_budget"] = budget_ids.get(profile.reconcile_budget) or None
        if profile.reconcile_date is not None:
            data["reconcile_date"] = _encode_pb_datetime(profile.reconcile_date)
        # Feed credentials the bundle carries replace the account's own; a feed
        # the bundle omits (e.g. an older backup) is left untouched.
        for name, field in FEED_API_KEY_FIELDS.items():
            if name in profile.feed_api_keys:
                data[field] = profile.feed_api_keys[name].strip()
        return data

    def restore_backup(
        self, content: bytes, on_progress: Callable[[int, int], None] | None = None
    ) -> BackupRestoreResult:
        """Replace the account with the bundle's exact contents.

        Destructive by design: the user's entries, prices, locations, budgets and
        commodities are removed and rebuilt from the backup. Commodities are
        per-user data, so they travel with the bundle and are recreated rather
        than matched against a shared catalogue.
        """
        bundle = self._parse_backup(content)
        issues = self._backup_reference_issues(bundle)
        if issues:
            detail = "; ".join(issues[:5])
            if len(issues) > 5:
                detail += f" (+{len(issues) - 5} more)"
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="The backup references unknown ledger nodes: " + detail,
            )

        journal = self._fetch_collection(JOURNAL_COLLECTION, "sequence")
        entries = self._fetch_collection(ENTRIES_COLLECTION)
        prices = self._fetch_collection(PRICES_COLLECTION)
        locations = self._fetch_collection(LOCATIONS_COLLECTION)
        budgets = self._fetch_collection(BUDGETS_COLLECTION)
        commodities = self._fetch_collection(COMMODITIES_COLLECTION, "symbol")

        total = (
            len(journal)
            + len(entries)
            + len(prices)
            + len(locations)
            + len(budgets)
            + len(commodities)
            + len(bundle.commodities)
            + len(bundle.locations)
            + len(bundle.budgets)
            + len(bundle.entries)
            + len(bundle.prices)
        )
        done = 0

        def tick() -> None:
            nonlocal done
            done += 1
            if on_progress is not None:
                on_progress(done, total)

        if on_progress is not None:
            on_progress(0, total)

        # Drop the saved reconciliation/base refs before their nodes disappear.
        self._update_user_fields(
            {
                "reconcile_location": None,
                "reconcile_budget": None,
                "reconcile_date": "",
                "base_commodity": None,
            }
        )
        self._delete_records(JOURNAL_COLLECTION, journal, tick)
        self._delete_records(ENTRIES_COLLECTION, entries, tick)
        self._delete_records(PRICES_COLLECTION, prices, tick)
        self._delete_records(LOCATIONS_COLLECTION, locations, tick)
        # Budgets reference each other: detach parents so a child never blocks
        # its parent's deletion.
        for record in budgets:
            if _field(record, "parent"):
                try:
                    self.client.collection(BUDGETS_COLLECTION).update(
                        _field(record, "id"), {"parent": None}
                    )
                except ClientResponseError as exc:
                    raise self._translate_error(exc) from exc
        self._delete_records(BUDGETS_COLLECTION, budgets, tick)
        self._delete_records(COMMODITIES_COLLECTION, commodities, tick)

        commodity_ids: dict[str, str] = {}
        for item in bundle.commodities:
            record = self.client.collection(COMMODITIES_COLLECTION).create(
                {
                    "user": self.user_id,
                    "symbol": item.symbol.upper(),
                    "name": item.name,
                    "kind": item.kind.value,
                    "precision": item.precision,
                    "source": item.source.value if item.source else "",
                    "ref": item.ref or "",
                }
            )
            commodity_ids[item.symbol.upper()] = _field(record, "id")
            tick()

        location_ids: dict[str, str] = {}
        for item in bundle.locations:
            record = self.client.collection(LOCATIONS_COLLECTION).create(
                {
                    "user": self.user_id,
                    "name": item.name,
                    "type": item.type.value,
                    "liquid": item.liquid if item.type == LocationType.INTERNAL else True,
                }
            )
            location_ids[item.name] = _field(record, "id")
            tick()

        budget_ids: dict[str, str] = {}
        for item in bundle.budgets:
            record = self.client.collection(BUDGETS_COLLECTION).create(
                {"user": self.user_id, "name": item.name}
            )
            budget_ids[item.name] = _field(record, "id")
            tick()
        for item in bundle.budgets:
            if item.parent and item.parent in budget_ids:
                self.client.collection(BUDGETS_COLLECTION).update(
                    budget_ids[item.name], {"parent": budget_ids[item.parent]}
                )

        failed: list[RestoreIssue] = []
        for index, item in enumerate(bundle.entries, start=1):
            try:
                entry_data: dict[str, Any] = {
                    "user": self.user_id,
                    "date": _encode_pb_datetime(item.date),
                }
                if item.note:
                    entry_data["note"] = item.note
                entry = self.client.collection(ENTRIES_COLLECTION).create(entry_data)
                entry_id = _field(entry, "id")
                for posting in sorted(item.postings, key=lambda line: line.sequence):
                    commodity_id = (
                        commodity_ids.get(posting.commodity.upper()) if posting.commodity else None
                    )
                    self.client.collection(JOURNAL_COLLECTION).create(
                        {
                            "user": self.user_id,
                            "entry": entry_id,
                            "location": location_ids[posting.location],
                            "budget": budget_ids[posting.budget],
                            "commodity": commodity_id,
                            "qty": posting.qty,
                            "sequence": posting.sequence,
                        }
                    )
            except ClientResponseError as exc:
                failed.append(RestoreIssue(index=index, reason=self._detail_text(exc.data)))
            tick()

        for item in bundle.prices:
            commodity_id = commodity_ids.get(item.commodity.upper())
            if commodity_id is None:
                continue
            self.client.collection(PRICES_COLLECTION).create(
                {
                    "user": self.user_id,
                    "commodity": commodity_id,
                    "date": _encode_pb_datetime(item.date),
                    "price": item.price,
                    "source": item.source.value,
                    "as_of": _encode_pb_datetime(item.as_of or datetime.now(UTC)),
                }
            )
            tick()

        # Rebuild the account's commodities from the bundle (source travels too).
        self._update_user_fields(
            self._profile_restore_data(bundle, commodity_ids, location_ids, budget_ids)
        )
        self._invalidate()

        return BackupRestoreResult(
            created_entries=len(bundle.entries) - len(failed),
            created_locations=len(location_ids),
            created_budgets=len(budget_ids),
            created_prices=len(bundle.prices),
            failed=failed,
        )
