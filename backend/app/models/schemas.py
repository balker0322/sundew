"""
Pydantic v2 request/response schemas forming the public API boundary.

Money is always transported as decimal strings (e.g. ``"1234.56"``) to prevent
binary floating point drift between the gateway and the browser.
"""
from __future__ import annotations

import re
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.models.domain import CommodityKind, LocationType, PriceSource, TradeSide


def format_money(value: Decimal | float | str) -> str:
    """Serialize a monetary value to a fixed two-decimal-place string."""
    return f"{Decimal(str(value)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"


def format_price(value: Decimal | float | str) -> str:
    """Serialize a price with up to eight decimal places, trailing zeros trimmed.

    Prices are quoted far more finely than money (a satoshi, a cent of a cent),
    so they carry more precision than ``format_money`` while staying a string.
    """
    quantized = Decimal(str(value)).quantize(Decimal("0.00000001"), rounding=ROUND_HALF_UP)
    text = format(quantized, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def format_quantity(value: Decimal | float | str) -> str:
    """Serialize a commodity quantity with up to twelve decimal places.

    Quantities (shares, satoshis) need more precision than money; trailing
    zeros are trimmed so integers stay readable.
    """
    quantized = Decimal(str(value)).quantize(Decimal("0.000000000001"), rounding=ROUND_HALF_UP)
    text = format(quantized, "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return text or "0"


def clean_name(value: str) -> str:
    """
    Normalise a location/budget name into its canonical stored form.

    Whitespace runs (any kind) collapse to a single ASCII space, every
    character outside ``A-Z a-z 0-9`` is removed (ASCII only), and any gaps
    left behind collapse too, with the result trimmed. E.g.
    ``"  BPI   Credit - Card "`` becomes ``"BPI Credit Card"``.
    """
    ascii_word_chars = "".join(
        ch for ch in " ".join(value.split()) if ch.isascii() and (ch.isalnum() or ch == " ")
    )
    return " ".join(ascii_word_chars.split())


def clean_and_validate_name(value: str) -> str:
    """Clean a name and reject values that clean to empty or overflow 120 chars."""
    cleaned = clean_name(value)
    if not cleaned:
        raise ValueError("Name contains no valid characters")
    if len(cleaned) > 120:
        raise ValueError("Name must be at most 120 characters")
    return cleaned


def clean_symbol(value: str) -> str:
    """Normalise a commodity symbol to uppercase ASCII alphanumerics.

    ``"usd"`` -> ``"USD"``, ``" btc "`` -> ``"BTC"``. Commodity symbols are
    short by nature, so this only guards the canonical stored form.
    """
    return "".join(ch for ch in value.strip().upper() if ch.isascii() and ch.isalnum())


# --------------------------------------------------------------------------- #
# Auth
# --------------------------------------------------------------------------- #
class RegistrationRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    password_confirm: str = Field(min_length=8)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class AuthUserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: EmailStr
    username: str | None = None
    base_currency: str = "USD"
    verified: bool = False
    created: datetime
    updated: datetime
    # Settings → Reconciliation parameters used by slot adjustments.
    reconcile_location: str | None = None
    reconcile_budget: str | None = None
    reconcile_date: datetime | None = None
    # Whether the account has a CoinGecko API key stored. The key itself is
    # never returned; only its presence is exposed.
    coingecko_api_key_set: bool = False
    # Admins are a superset of normal accounts: every normal endpoint works
    # unchanged, plus the admin-only configuration API/page.
    is_admin: bool = False


class AuthTokensResponse(BaseModel):
    token: str
    user: AuthUserRead


_CONFIG_KEY_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_.-]{0,63}$")


class AdminConfigRead(BaseModel):
    """Application-wide configuration exposed to the admin account."""

    public_url: str = ""
    variables: dict[str, str] = Field(default_factory=dict)


class AdminConfigUpdateRequest(BaseModel):
    """Partial update of the application configuration."""

    public_url: str | None = Field(default=None, max_length=2048)
    variables: dict[str, str] | None = None

    @field_validator("public_url")
    @classmethod
    def validate_public_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return ""
        parsed = urlparse(cleaned)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise ValueError("Public URL must be a valid http(s) URL")
        return cleaned

    @field_validator("variables")
    @classmethod
    def validate_variables(cls, value: dict[str, str] | None) -> dict[str, str] | None:
        if value is None:
            return None
        if len(value) > 100:
            raise ValueError("At most 100 configuration variables are allowed")
        cleaned: dict[str, str] = {}
        for key, item in value.items():
            name = key.strip()
            if not _CONFIG_KEY_RE.fullmatch(name):
                raise ValueError(
                    "Variable names must start with a letter and contain only letters, digits, '_', '-' or '.'"
                )
            if len(item) > 2000:
                raise ValueError(f"Variable '{name}' is too long")
            if name in cleaned:
                raise ValueError(f"Duplicate variable name: {name}")
            cleaned[name] = item
        return cleaned


class ProfileUpdateRequest(BaseModel):
    """Editable profile fields on the PocketBase users record."""

    username: str | None = Field(default=None, min_length=1, max_length=120)
    base_currency: str | None = Field(default=None, min_length=1, max_length=12)
    reconcile_location: str | None = None
    reconcile_budget: str | None = None
    reconcile_date: str | None = None
    # Write-only: a blank string clears the stored key, ``None`` leaves it be.
    coingecko_api_key: str | None = Field(default=None, max_length=200)

    @field_validator("base_currency")
    @classmethod
    def clean_base_currency(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = clean_symbol(value)
        if not cleaned:
            raise ValueError("Base currency must contain letters or digits")
        return cleaned

    @field_validator("reconcile_date")
    @classmethod
    def clean_reconcile_date(cls, value: str | None) -> str | None:
        if value is None or value == "":
            return value
        try:
            datetime.fromisoformat(value.strip()[:10])
        except ValueError as exc:
            raise ValueError("Reconcile date must be an ISO date (YYYY-MM-DD)") from exc
        return value.strip()[:10]


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(min_length=1)
    new_password: str = Field(min_length=8)
    password_confirm: str = Field(min_length=8)


class FeedConnectionTestRequest(BaseModel):
    """Probe a price feed; ``api_key`` tests a typed value before it is saved."""

    api_key: str | None = Field(default=None, max_length=200)


class FeedConnectionRead(BaseModel):
    """Result of a price-feed connectivity/credential check."""

    ok: bool
    detail: str


# --------------------------------------------------------------------------- #
# Personal access tokens
# --------------------------------------------------------------------------- #
class ApiTokenCreate(BaseModel):
    label: str = Field(min_length=1, max_length=80)


class ApiTokenRead(BaseModel):
    id: str
    label: str
    created: datetime
    last_used_at: datetime | None = None


class ApiTokenIssued(ApiTokenRead):
    """Response after token creation; ``token`` is shown exactly once."""

    token: str


# --------------------------------------------------------------------------- #
# MCP endpoints
# --------------------------------------------------------------------------- #
class McpEndpointCreate(BaseModel):
    """Create a remote MCP endpoint for the signed-in account.

    Endpoints are read-only unless ``allow_write`` is explicitly enabled.
    """

    label: str = Field(min_length=1, max_length=80)
    allow_write: bool = False


class McpEndpointUpdate(BaseModel):
    """Change an MCP endpoint's label or grant/revoke write access."""

    label: str | None = Field(default=None, min_length=1, max_length=80)
    allow_write: bool | None = None


class McpEndpointRead(BaseModel):
    """An MCP endpoint, including the full URL clients connect to."""

    id: str
    label: str
    slug: str
    url: str
    allow_write: bool = False
    created: datetime
    last_used_at: datetime | None = None


# --------------------------------------------------------------------------- #
# Commodities
# --------------------------------------------------------------------------- #
class CommodityRead(BaseModel):
    """A unit money can be held in (fiat currency, crypto, security)."""

    id: str
    symbol: str
    name: str
    kind: CommodityKind
    precision: int
    source: PriceSource | None = None
    ref: str | None = None
    created: datetime
    updated: datetime


class CommodityCreate(BaseModel):
    """Add a commodity to the account, as discovered from a source."""

    symbol: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    kind: CommodityKind
    precision: int = 2
    source: PriceSource | None = None
    ref: str | None = Field(default=None, max_length=120)


class CommodityCandidateRead(BaseModel):
    """A commodity offered by a source's discovery API, before it is added."""

    symbol: str
    name: str
    kind: CommodityKind
    precision: int
    source: PriceSource | None = None
    ref: str | None = None


class CommodityOverviewRead(BaseModel):
    """An account commodity with its feed and last-known price in the base.

    ``source`` is the commodity's feed. ``price``, ``price_source`` and
    ``as_of`` describe the last stored price and stay ``None`` until one has
    been fetched.
    """

    id: str
    symbol: str
    name: str
    kind: CommodityKind
    precision: int
    source: PriceSource | None = None
    ref: str | None = None
    price: str | None = None
    price_source: PriceSource | None = None
    as_of: datetime | None = None


# --------------------------------------------------------------------------- #
# Prices
# --------------------------------------------------------------------------- #
class PriceRead(BaseModel):
    """A stored price point for one commodity on one day (in the user's base)."""

    id: str
    commodity: str
    symbol: str
    date: datetime
    price: str
    source: PriceSource
    as_of: datetime
    created: datetime
    updated: datetime


class ManualPriceSet(BaseModel):
    """Set a user-supplied price override for a commodity on a given day."""

    commodity: str
    date: datetime
    price: Decimal

    @field_validator("price")
    @classmethod
    def price_must_be_positive(cls, value: Decimal) -> Decimal:
        if value <= 0:
            raise ValueError("price must be greater than zero")
        return value


class LatestPriceRead(BaseModel):
    """The resolved price (latest at or before ``before``) for one commodity."""

    commodity: str
    symbol: str
    date: datetime | None = None
    price: str | None = None
    source: PriceSource | None = None
    as_of: datetime | None = None


class CommodityPriceRefreshRead(BaseModel):
    """Outcome of fetching one commodity's price from its feed."""

    updated: bool
    commodity: CommodityOverviewRead
    errors: list[str] = Field(default_factory=list)


class CommodityRefreshAllRead(BaseModel):
    """Outcome of fetching prices for every commodity in the account."""

    updated: int = 0
    skipped: int = 0
    errors: list[str] = Field(default_factory=list)


# --------------------------------------------------------------------------- #
# Trades
# --------------------------------------------------------------------------- #
class TradeCreate(BaseModel):
    """Acquire or dispose of a quantity of a commodity at a known price."""

    date: datetime
    note: str | None = Field(default=None, max_length=500)
    location: str
    budget: str
    commodity: str
    side: TradeSide
    quantity: Decimal
    price: Decimal

    @field_validator("quantity", "price")
    @classmethod
    def must_be_positive(cls, value: Decimal) -> Decimal:
        if value <= 0:
            raise ValueError("must be greater than zero")
        return value


class TradeRead(BaseModel):
    id: str
    date: datetime
    note: str | None = None
    location: str
    budget: str
    commodity: str
    symbol: str
    side: TradeSide
    quantity: str
    price: str
    base_amount: str


# --------------------------------------------------------------------------- #
# Holdings
# --------------------------------------------------------------------------- #
class HoldingRead(BaseModel):
    location_id: str
    location_name: str
    location_type: LocationType
    liquid: bool
    commodity_id: str | None = None
    symbol: str
    quantity: str
    price: str | None = None
    value: str | None = None


class HoldingsResponse(BaseModel):
    base_currency: str
    net_worth: str
    available: str
    assets: str
    liabilities: str
    holdings: list[HoldingRead]


# --------------------------------------------------------------------------- #
# Locations
# --------------------------------------------------------------------------- #
class LocationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    type: LocationType
    liquid: bool = True

    @field_validator("name")
    @classmethod
    def clean_location_name(cls, value: str) -> str:
        return clean_and_validate_name(value)


class LocationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    type: LocationType | None = None
    liquid: bool | None = None

    @field_validator("name")
    @classmethod
    def clean_location_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return clean_and_validate_name(value)


class LocationRead(BaseModel):
    id: str
    user: str
    name: str
    type: LocationType
    liquid: bool = True
    created: datetime
    updated: datetime


# --------------------------------------------------------------------------- #
# Budgets
# --------------------------------------------------------------------------- #
class BudgetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    parent: str | None = None

    @field_validator("name")
    @classmethod
    def clean_budget_name(cls, value: str) -> str:
        return clean_and_validate_name(value)


class BudgetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    parent: str | None = None

    @field_validator("name")
    @classmethod
    def clean_budget_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return clean_and_validate_name(value)


class BudgetRead(BaseModel):
    id: str
    user: str
    name: str
    parent: str | None = None
    created: datetime
    updated: datetime


# --------------------------------------------------------------------------- #
# Movements
# --------------------------------------------------------------------------- #
class EntryCreate(BaseModel):
    """A general two-sided entry.

    Each side carries its own location, budget, commodity and magnitude. The
    magnitudes are positive values: the source line is stored negated and the
    destination stored as-is. ``amount``/``commodity`` remain as a single-sided
    fallback used by the importers (both sides share them).
    """

    transaction_date: datetime
    source_location: str
    source_budget: str
    destination_location: str
    destination_budget: str
    description: str | None = Field(default=None, max_length=500)
    source_commodity: str | None = Field(default=None, max_length=64)
    destination_commodity: str | None = Field(default=None, max_length=64)
    source_amount: Decimal | None = None
    destination_amount: Decimal | None = None
    # Legacy/import single-sided fallbacks.
    amount: Decimal | None = None
    commodity: str | None = Field(default=None, max_length=64)

    @field_validator("amount")
    @classmethod
    def amount_must_be_nonzero(cls, value: Decimal) -> Decimal:
        if value == 0:
            raise ValueError("amount must not be zero")
        return value


class EntryUpdate(BaseModel):
    transaction_date: datetime | None = None
    source_location: str | None = None
    source_budget: str | None = None
    source_commodity: str | None = Field(default=None, max_length=64)
    source_amount: Decimal | None = None
    destination_location: str | None = None
    destination_budget: str | None = None
    destination_commodity: str | None = Field(default=None, max_length=64)
    destination_amount: Decimal | None = None
    description: str | None = Field(default=None, max_length=500)
    amount: Decimal | None = None
    commodity: str | None = Field(default=None, max_length=64)

    @field_validator("amount")
    @classmethod
    def amount_must_be_nonzero(cls, value: Decimal | None) -> Decimal | None:
        if value == 0:
            raise ValueError("amount must not be zero")
        return value


class EntryRead(BaseModel):
    id: str
    transaction_date: datetime
    amount: str
    base_amount: str | None = None
    source_location: str
    source_budget: str
    source_commodity: str | None = None
    source_amount: str
    destination_location: str
    destination_budget: str
    destination_commodity: str | None = None
    destination_amount: str
    description: str | None = None
    created: datetime
    updated: datetime


class SlotAdjustRequest(BaseModel):
    """Force a location's total quantity of one commodity to a target amount.

    Only that commodity is touched. The reconciler location, budget and
    transaction date come from the user's saved Settings → Reconciliation
    parameters.
    """

    location: str
    commodity: str | None = Field(default=None, max_length=64)
    target_amount: Decimal


class SlotAdjustResponse(BaseModel):
    adjusted: bool
    entry: EntryRead | None = None
    previous: str
    target: str
    message: str


# --------------------------------------------------------------------------- #
# Analytics
# --------------------------------------------------------------------------- #
class LedgerCellRead(BaseModel):
    """Money parked in one (location, top-level budget) slot."""

    location_id: str
    location_name: str
    location_type: LocationType
    budget_id: str
    budget_name: str
    amount: str
    tracked: bool


class BudgetTotalRead(BaseModel):
    id: str
    name: str
    total: str


class CashFlowResponse(BaseModel):
    total_income: str
    total_expense: str
    income_by_budget: list[BudgetTotalRead]
    expense_by_budget: list[BudgetTotalRead]


class AnalyticsBalancesResponse(BaseModel):
    tracked_total: str
    hidden_total: str
    books_balanced: bool
    cells: list[LedgerCellRead]
    budgets: list[BudgetTotalRead]


class AnalyticsOverviewResponse(AnalyticsBalancesResponse):
    entry_count: int
    total_income: str
    total_expense: str
    net_worth: str
    available: str
    illiquid: str
    assets: str
    liabilities: str
    net: str
    savings_rate: str
    income_by_budget: list[BudgetTotalRead]
    expense_by_budget: list[BudgetTotalRead]


class CashFlowBucketRead(BaseModel):
    """Income/expense totals for one calendar month (``period`` = ``YYYY-MM``)."""

    period: str
    income: str
    expense: str
    net: str


class CashFlowSeriesResponse(BaseModel):
    buckets: list[CashFlowBucketRead]


class NetWorthPointRead(BaseModel):
    """Balance-sheet snapshot at the end of one calendar month (``period`` = ``YYYY-MM``)."""

    period: str
    net_worth: str
    assets: str
    liabilities: str
    available: str
    illiquid: str


class NetWorthSeriesResponse(BaseModel):
    points: list[NetWorthPointRead]


class AnalyticsDashboardResponse(BaseModel):
    """Everything the dashboard/report pages need, fetched and valued once."""

    overview: AnalyticsOverviewResponse
    cashflow_series: CashFlowSeriesResponse
    networth_series: NetWorthSeriesResponse
    entries: list[EntryRead]
    locations: list[LocationRead]
    budgets: list[BudgetRead]


# --------------------------------------------------------------------------- #
# CSV import / export
# --------------------------------------------------------------------------- #
class CsvRowIssue(BaseModel):
    row_number: int
    reason: str


class ExistingLocationPlan(BaseModel):
    """A location name from the file that already belongs to the user."""

    name: str
    type: LocationType


class NewLocationPlan(BaseModel):
    """A location name from the file that must be created, with a suggestion."""

    name: str
    suggested_type: LocationType


class ImportPreviewResponse(BaseModel):
    file_name: str
    total_rows: int
    rows_to_create: int
    rows_to_skip_duplicates: int
    rows_to_skip_before_last: int = 0
    rows_to_skip_zero: int
    last_transaction_date: datetime | None = None
    commodity: str = "USD"
    invalid_rows: list[CsvRowIssue]
    existing_locations: list[ExistingLocationPlan]
    new_locations: list[NewLocationPlan]
    budgets_to_create: list[str]


class ImportResult(BaseModel):
    created: int
    skipped_duplicates: int
    skipped_before_last: int = 0
    skipped_zero: int
    failed: list[CsvRowIssue]
    created_locations: list[str]
    created_budgets: list[str]
    last_transaction_date: datetime | None = None
    commodity: str = "USD"


# --------------------------------------------------------------------------- #
# Full-account backup / restore
# --------------------------------------------------------------------------- #
class BackupCounts(BaseModel):
    """Row counts summarising a backup or the current ledger."""

    entries: int = 0
    locations: int = 0
    budgets: int = 0
    commodities: int = 0
    prices: int = 0


class BackupPreviewResponse(BaseModel):
    """What a restore would do, shown before the user confirms."""

    format: str
    format_version: int
    app_version: str
    exported_at: datetime
    backup: BackupCounts
    current: BackupCounts
    base_currency: str | None = None
    # Feeds whose API key the backup would restore (names only, never the key).
    feed_api_keys: list[str] = Field(default_factory=list)
    missing_commodities: list[str] = Field(default_factory=list)


class RestoreIssue(BaseModel):
    index: int
    reason: str


class BackupRestoreResult(BaseModel):
    created_entries: int
    created_locations: int
    created_budgets: int
    created_prices: int
    failed: list[RestoreIssue]
