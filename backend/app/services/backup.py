"""
Portable backup bundle for a single user's ledger.

A backup is a gzip-compressed JSON document (``.json.gz``) that captures the
whole account: profile settings, locations, budgets, the commodity catalogue,
every entry with its ordered postings, and stored prices. It deliberately uses
human-readable natural keys (names and symbols) rather than PocketBase ids so a
bundle produced on one instance can be restored anywhere: locations and budgets
are matched by name and commodities by symbol.

This module is free of PocketBase / transport concerns; ``LedgerService`` builds
the bundle and replays it.
"""
from __future__ import annotations

import gzip
import json
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.models.domain import CommodityKind, LocationType, PriceSource

FORMAT = "sundew-backup"
LEGACY_FORMATS = {"finance-manager-backup"}
FORMAT_VERSION = 1
APP_VERSION = "0.1.0"


class BackupError(ValueError):
    """Raised when a backup payload is unreadable, malformed or unsupported."""


class BackupLocation(BaseModel):
    name: str
    type: LocationType
    liquid: bool = True


class BackupBudget(BaseModel):
    name: str
    parent: str | None = None


class BackupCommodity(BaseModel):
    symbol: str
    name: str
    kind: CommodityKind
    precision: int = 2
    source: PriceSource | None = None
    ref: str | None = None


class BackupPosting(BaseModel):
    location: str
    budget: str
    commodity: str | None = None
    qty: str
    sequence: int = 0


class BackupEntry(BaseModel):
    date: datetime
    note: str | None = None
    postings: list[BackupPosting] = Field(default_factory=list)


class BackupPrice(BaseModel):
    commodity: str
    date: datetime
    price: str
    source: PriceSource
    as_of: datetime | None = None


class BackupProfile(BaseModel):
    """Account settings, with location/budget references as names.

    ``feed_api_keys`` carries the account's own price-feed credentials keyed by
    feed name (e.g. ``{"coingecko": "CG-…"}``); they travel with the backup so
    a restore reconnects the same feeds.
    """

    base_currency: str | None = None
    reconcile_location: str | None = None
    reconcile_budget: str | None = None
    reconcile_date: datetime | None = None
    feed_api_keys: dict[str, str] = Field(default_factory=dict)


class BackupBundle(BaseModel):
    """The complete, self-describing payload stored in a ``.json.gz`` backup."""

    model_config = ConfigDict(extra="ignore")

    format: str = FORMAT
    format_version: int = FORMAT_VERSION
    app_version: str = APP_VERSION
    exported_at: datetime
    counts: dict[str, int] = Field(default_factory=dict)
    profile: BackupProfile = Field(default_factory=BackupProfile)
    locations: list[BackupLocation] = Field(default_factory=list)
    budgets: list[BackupBudget] = Field(default_factory=list)
    commodities: list[BackupCommodity] = Field(default_factory=list)
    entries: list[BackupEntry] = Field(default_factory=list)
    prices: list[BackupPrice] = Field(default_factory=list)


def encode(bundle: BackupBundle) -> bytes:
    """Serialise a bundle to gzip-compressed UTF-8 JSON."""
    payload = json.dumps(
        bundle.model_dump(mode="json"), separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")
    return gzip.compress(payload, mtime=0)


def decode(content: bytes) -> BackupBundle:
    """Parse a ``.json.gz`` backup, raising :class:`BackupError` on any problem."""
    try:
        raw = gzip.decompress(content)
    except (OSError, EOFError) as exc:
        raise BackupError("The backup file is not a valid .json.gz archive") from exc
    try:
        payload: Any = json.loads(raw)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise BackupError("The backup file does not contain valid JSON") from exc
    if not isinstance(payload, dict) or payload.get("format") not in {FORMAT, *LEGACY_FORMATS}:
        raise BackupError("This file is not a Sundew backup")
    version = payload.get("format_version")
    if not isinstance(version, int) or version > FORMAT_VERSION:
        raise BackupError(
            f"Unsupported backup version {version!r}; this build reads up to {FORMAT_VERSION}"
        )
    try:
        return BackupBundle.model_validate(payload)
    except ValidationError as exc:
        reason = exc.errors()[0].get("msg", "invalid data") if exc.errors() else "invalid data"
        raise BackupError(f"The backup file is malformed: {reason}") from exc
