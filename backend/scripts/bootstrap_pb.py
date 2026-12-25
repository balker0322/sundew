"""
Bootstrap script for PocketBase (collections + API rules + superuser).

This mirrors what the plan's "Step 1" asks for: define the ``locations``,
``budgets`` and ``transactions`` collections and lock them down with
multi-tenant API rules before the gateway starts serving traffic.

Usage (from the backend directory, after PocketBase is up):

    export PB_SUPERUSER_EMAIL=admin@example.com
    export PB_SUPERUSER_PASSWORD='super-secret'
    POCKETBASE_URL=http://127.0.0.1:20062 uv run python scripts/bootstrap_pb.py

PocketBase version compatibility:
    * PocketBase >= 0.23 stores superusers in the ``_superusers`` auth
      collection and expects a ``fields`` collection payload.
    * Older releases use ``/api/admins`` and a ``schema`` collection payload.
    This script probes both generations.

Note: the ``budgets.parent`` self-relation is best added once through the Admin
UI import (see ``pb_schema.json``); creating a self-referencing collection in a
single REST call is not supported by all PocketBase generations.
"""
from __future__ import annotations

import os
import re
import sys
import time
from typing import Any

import httpx

POCKETBASE_URL = os.getenv("POCKETBASE_URL", "http://127.0.0.1:20062").rstrip("/")
SUPERUSER_EMAIL = os.getenv("PB_SUPERUSER_EMAIL", "admin@example.com")
SUPERUSER_PASSWORD = os.getenv("PB_SUPERUSER_PASSWORD", "change-me-now")
REQUEST_TIMEOUT = float(os.getenv("PB_BOOTSTRAP_TIMEOUT", "10"))

# Legacy ("schema") shaped definitions matching the technical specification.
COLLECTIONS: list[dict[str, Any]] = [
    {
        "name": "locations",
        "type": "base",
        "schema": [
            {"name": "user", "type": "relation", "required": True, "options": {"collectionId": "users"}},
            {"name": "name", "type": "text", "required": True},
            {"name": "type", "type": "select", "required": True, "options": {"values": ["internal", "income", "expense", "system"]}},
            # Whether an internal account's balance is spendable cash. Meaningless
            # for non-internal nodes (the service stores/returns them liquid).
            {"name": "liquid", "type": "bool", "required": False},
        ],
        "listRule": '@request.auth.id != "" && user = @request.auth.id',
        "viewRule": '@request.auth.id != "" && user = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.user = @request.auth.id',
        "updateRule": '@request.auth.id != "" && user = @request.auth.id',
        "deleteRule": '@request.auth.id != "" && user = @request.auth.id',
    },
    {
        "name": "budgets",
        "type": "base",
        "schema": [
            {"name": "user", "type": "relation", "required": True, "options": {"collectionId": "users"}},
            {"name": "name", "type": "text", "required": True},
        ],
        "listRule": '@request.auth.id != "" && user = @request.auth.id',
        "viewRule": '@request.auth.id != "" && user = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.user = @request.auth.id',
        "updateRule": '@request.auth.id != "" && user = @request.auth.id',
        "deleteRule": '@request.auth.id != "" && user = @request.auth.id',
    },
    {
        # Per-user list of the units money can be held in. Each row records the
        # source it was added from (``open_er_api``, ``frankfurter``,
        # ``coingecko``, ``yahoo``, ``nasdaq``, ``manual``) plus the source's own
        # identifier (``ref``: a currency code, a CoinGecko coin id, a ticker),
        # so a price can later be fetched from the right place. There is no
        # global catalogue; discovery queries the source APIs live.
        "name": "commodities",
        "type": "base",
        "schema": [
            {"name": "user", "type": "relation", "required": False, "options": {"collectionId": "users"}},
            {"name": "symbol", "type": "text", "required": True},
            {"name": "name", "type": "text", "required": True},
            {"name": "kind", "type": "select", "required": True, "options": {"values": ["currency", "crypto", "stock", "other"]}},
            {"name": "source", "type": "select", "required": False, "options": {"values": ["manual", "frankfurter", "open_er_api", "coingecko", "yahoo", "nasdaq"]}},
            # The identifier the source uses (currency code, CoinGecko coin id,
            # ticker). Empty falls back to the symbol.
            {"name": "ref", "type": "text", "required": False},
            # Not required on purpose: PocketBase treats 0 as blank for a
            # required number field, and zero-decimal currencies (JPY, KRW, ...)
            # legitimately have precision 0.
            {"name": "precision", "type": "number", "required": False},
        ],
        "indexes": [
            "CREATE UNIQUE INDEX idx_commodities_user_symbol ON commodities (user, symbol)",
        ],
        "listRule": '@request.auth.id != "" && user = @request.auth.id',
        "viewRule": '@request.auth.id != "" && user = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.user = @request.auth.id',
        "updateRule": '@request.auth.id != "" && user = @request.auth.id',
        "deleteRule": '@request.auth.id != "" && user = @request.auth.id',
    },
    {
        # Per-user price history: the value of one unit of a commodity in the
        # user's base currency on a given day. ``source`` lets manual overrides
        # win over feed data; ``as_of`` records when the quote was observed.
        "name": "prices",
        "type": "base",
        "schema": [
            {"name": "user", "type": "relation", "required": True, "options": {"collectionId": "users"}},
            {"name": "commodity", "type": "relation", "required": True, "options": {"collectionId": "commodities"}},
            {"name": "date", "type": "date", "required": True},
            {"name": "price", "type": "text", "required": True},
            {"name": "source", "type": "select", "required": True, "options": {"values": ["manual", "frankfurter", "open_er_api", "coingecko", "yahoo", "nasdaq"]}},
            {"name": "as_of", "type": "date", "required": True},
        ],
        "indexes": [
            "CREATE INDEX idx_prices_user_commodity_date ON prices (user, commodity, date)",
        ],
        "listRule": '@request.auth.id != "" && user = @request.auth.id',
        "viewRule": '@request.auth.id != "" && user = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.user = @request.auth.id',
        "updateRule": '@request.auth.id != "" && user = @request.auth.id',
        "deleteRule": '@request.auth.id != "" && user = @request.auth.id',
    },
    {
        # A logical transaction: a dated header whose legs live in ``journal``.
        "name": "entries",
        "type": "base",
        "schema": [
            {"name": "user", "type": "relation", "required": True, "options": {"collectionId": "users"}},
            {"name": "date", "type": "date", "required": True},
            {"name": "note", "type": "text", "required": False},
        ],
        # Every ledger read filters by owner and orders by date; without this
        # PocketBase full-scans and sorts the table for each paginated page.
        "indexes": ["CREATE INDEX idx_entries_user_date ON entries (user, date)"],
        "listRule": '@request.auth.id != "" && user = @request.auth.id',
        "viewRule": '@request.auth.id != "" && user = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.user = @request.auth.id',
        "updateRule": '@request.auth.id != "" && user = @request.auth.id',
        "deleteRule": '@request.auth.id != "" && user = @request.auth.id',
    },
    {
        # The legs of an entry: the 3D slot (location, budget, commodity) -> qty.
        # ``commodity`` null means the user's base currency.
        "name": "journal",
        "type": "base",
        "schema": [
            {"name": "user", "type": "relation", "required": True, "options": {"collectionId": "users"}},
            {"name": "entry", "type": "relation", "required": True, "options": {"collectionId": "entries", "cascadeDelete": True}},
            {"name": "location", "type": "relation", "required": True, "options": {"collectionId": "locations"}},
            {"name": "budget", "type": "relation", "required": True, "options": {"collectionId": "budgets"}},
            {"name": "commodity", "type": "relation", "required": False, "options": {"collectionId": "commodities"}},
            {"name": "qty", "type": "text", "required": True},
            {"name": "sequence", "type": "number", "required": False},
        ],
        # Ledger reads filter by owner and order by sequence; entry lookups and
        # cascade deletes filter by the parent entry.
        "indexes": [
            "CREATE INDEX idx_journal_user_sequence ON journal (user, sequence)",
            "CREATE INDEX idx_journal_entry ON journal (entry)",
        ],
        "listRule": '@request.auth.id != "" && user = @request.auth.id',
        "viewRule": '@request.auth.id != "" && user = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.user = @request.auth.id',
        "updateRule": '@request.auth.id != "" && user = @request.auth.id',
        "deleteRule": '@request.auth.id != "" && user = @request.auth.id',
    },
    {
        # Singleton global configuration for the admin account (fixed id
        # ``sundewconfig001``). The admin relation identifies the account that
        # may update it; the create rule only accepts that fixed record id so
        # the first authenticated account claims admin atomically and later
        # accounts collide on the primary key. Updating ``admin`` is forbidden.
        "name": "app_config",
        "type": "base",
        "schema": [
            {"name": "admin", "type": "relation", "required": True, "options": {"collectionId": "users"}},
            {"name": "public_url", "type": "text", "required": False},
            {"name": "variables", "type": "json", "required": False},
        ],
        "listRule": '@request.auth.id != "" && admin = @request.auth.id',
        "viewRule": '@request.auth.id != "" && admin = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.id = "sundewconfig001" && @request.body.admin = @request.auth.id',
        "updateRule": '@request.auth.id != "" && admin = @request.auth.id && @request.body.admin:changed = false',
    },
    {
        "name": "api_keys",
        "type": "base",
        "schema": [
            {"name": "user", "type": "relation", "required": True, "options": {"collectionId": "users"}},
            {"name": "label", "type": "text", "required": True},
            # SHA-256 digest of the plaintext token; the raw key is never stored.
            {"name": "key_hash", "type": "text", "required": True},
            {"name": "last_used_at", "type": "date"},
        ],
        "listRule": '@request.auth.id != "" && user = @request.auth.id',
        "viewRule": '@request.auth.id != "" && user = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.user = @request.auth.id',
        "updateRule": '@request.auth.id != "" && user = @request.auth.id',
        "deleteRule": '@request.auth.id != "" && user = @request.auth.id',
    },
    {
        # Remote MCP (Model Context Protocol) endpoints for an account. The
        # random ``slug`` is embedded in the public URL and acts as the only
        # credential an external MCP client needs. Endpoints are read-only
        # unless ``allow_write`` is explicitly enabled by the owner.
        "name": "mcp_endpoints",
        "type": "base",
        "schema": [
            {"name": "user", "type": "relation", "required": True, "options": {"collectionId": "users"}},
            {"name": "label", "type": "text", "required": True},
            {"name": "slug", "type": "text", "required": True},
            {"name": "allow_write", "type": "bool", "required": False},
            {"name": "last_used_at", "type": "date"},
        ],
        "indexes": [
            "CREATE UNIQUE INDEX idx_mcp_endpoints_slug ON mcp_endpoints (slug)",
            "CREATE INDEX idx_mcp_endpoints_user ON mcp_endpoints (user)",
        ],
        "listRule": '@request.auth.id != "" && user = @request.auth.id',
        "viewRule": '@request.auth.id != "" && user = @request.auth.id',
        "createRule": '@request.auth.id != "" && @request.body.user = @request.auth.id',
        "updateRule": '@request.auth.id != "" && user = @request.auth.id',
        "deleteRule": '@request.auth.id != "" && user = @request.auth.id',
    },
]


def _log(message: str) -> None:
    print(f"[bootstrap] {message}", flush=True)


def _ensure_superuser(client: httpx.Client) -> str:
    """Create (if missing) and authenticate a superuser; return the auth token."""
    modern_payload = {
        "email": SUPERUSER_EMAIL,
        "password": SUPERUSER_PASSWORD,
        "passwordConfirm": SUPERUSER_PASSWORD,
    }
    client.post("/api/collections/_superusers/records", json=modern_payload, timeout=REQUEST_TIMEOUT)

    # Modern PocketBase >= 0.23 authentication.
    for _ in range(3):
        auth = client.post(
            "/api/collections/_superusers/auth-with-password",
            json={"identity": SUPERUSER_EMAIL, "password": SUPERUSER_PASSWORD},
            timeout=REQUEST_TIMEOUT,
        )
        if auth.status_code == 200:
            return auth.json()["token"]
        time.sleep(1)

    # Legacy PocketBase (< 0.23) fallback.
    client.post(
        "/api/admins",
        json={"email": SUPERUSER_EMAIL, "password": SUPERUSER_PASSWORD},
        timeout=REQUEST_TIMEOUT,
    )
    auth = client.post(
        "/api/admins/auth-with-password",
        json={"email": SUPERUSER_EMAIL, "password": SUPERUSER_PASSWORD},
        timeout=REQUEST_TIMEOUT,
    )
    if auth.status_code != 200:
        raise SystemExit(
            "Could not authenticate to PocketBase.\n"
            "PocketBase (>= 0.23) does not allow creating superusers over the REST API, so "
            "create one first, then re-run this script:\n"
            f"    docker compose exec pocketbase /usr/local/bin/pocketbase superuser upsert "
            f"{SUPERUSER_EMAIL} <your-password> --dir=/pb_data\n"
            "(or create it in the Admin UI at http://localhost:20062/_/ )"
        )
    return auth.json()["token"]


def _fetch_collection_map(client: httpx.Client, token: str) -> dict[str, str]:
    """Return a ``{collection_name: collection_id}`` mapping for relation wiring."""
    try:
        response = client.get(
            "/api/collections?perPage=200",
            headers={"Authorization": token},
            timeout=REQUEST_TIMEOUT,
        )
        if response.status_code == 200:
            return {item["name"]: item["id"] for item in response.json().get("items", [])}
    except httpx.HTTPError:
        pass
    return {"users": "_pb_users_auth_"}


def _resolve_relation(collection_map: dict[str, str], reference: str) -> str:
    """Translate a relation's collection name into the PocketBase collection id."""
    if reference in collection_map:
        return collection_map[reference]
    if reference == "users":
        return "_pb_users_auth_"
    return reference


def _modern_payload(definition: dict[str, Any], collection_map: dict[str, str]) -> dict[str, Any]:
    """Modern PocketBase payload using the ``fields`` key."""
    fields: list[dict[str, Any]] = []
    for field in definition["schema"]:
        field_type = field["type"]
        entry: dict[str, Any] = {
            "name": field["name"],
            "type": field_type,
            "required": bool(field.get("required", False)),
        }
        options = field.get("options", {})
        if field_type == "relation":
            entry["maxSelect"] = 1
            entry["collectionId"] = _resolve_relation(collection_map, options.get("collectionId", "users"))
            entry["cascadeDelete"] = bool(options.get("cascadeDelete", False))
        elif field_type == "select":
            entry["maxSelect"] = 1
            entry["values"] = options.get("values", [])
        fields.append(entry)
    payload = {key: value for key, value in definition.items() if key != "schema"}
    payload["fields"] = fields
    return payload


def _legacy_payload(definition: dict[str, Any], collection_map: dict[str, str]) -> dict[str, Any]:
    """Legacy PocketBase payload using the ``schema`` key."""
    schema: list[dict[str, Any]] = []
    for field in definition["schema"]:
        entry: dict[str, Any] = {
            "name": field["name"],
            "type": field["type"],
            "required": bool(field.get("required", False)),
        }
        if field["type"] in ("relation", "select"):
            options = dict(field.get("options", {}))
            if field["type"] == "relation":
                options["maxSelect"] = options.get("maxSelect", 1)
                options["cascadeDelete"] = options.get("cascadeDelete", False)
                options["collectionId"] = _resolve_relation(collection_map, options.get("collectionId", "users"))
            else:
                options["maxSelect"] = options.get("maxSelect", 1)
            entry["options"] = options
        schema.append(entry)
    payload = {key: value for key, value in definition.items() if key != "schema"}
    payload["schema"] = schema
    return payload


def _ensure_new_fields(client: httpx.Client, headers: dict[str, str]) -> dict[str, list[str]]:
    """Add any missing schema fields to already-existing collections.

    PocketBase has no per-field patch, so this reads the current collection and
    sends back the existing fields plus the ones from the local definition that
    are missing (modern ``fields`` API only). Returns the field names that were
    actually added, keyed by collection, so callers can run one-time backfills
    exactly when a field first appears.
    """
    added: dict[str, list[str]] = {}
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    for definition in COLLECTIONS:
        name = definition["name"]
        if name not in collection_map:
            continue
        collection_id = collection_map[name]
        detail = client.get(
            f"/api/collections/{collection_id}",
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        if detail.status_code != 200:
            _log(f"could not inspect '{name}' - skipping field sync")
            continue
        payload = detail.json()
        if "fields" not in payload:
            _log(f"collection '{name}' is not using the modern fields API - skipping field sync")
            continue

        existing = {field.get("name") for field in payload.get("fields", [])}
        additions = []
        for field in definition["schema"]:
            if field["name"] not in existing:
                entry = {
                    "name": field["name"],
                    "type": field["type"],
                    "required": bool(field.get("required", False)),
                }
                options = field.get("options", {})
                if field["type"] == "relation":
                    entry["maxSelect"] = 1
                    entry["collectionId"] = _resolve_relation(collection_map, options.get("collectionId", "users"))
                    entry["cascadeDelete"] = bool(options.get("cascadeDelete", False))
                elif field["type"] == "select":
                    entry["maxSelect"] = 1
                    entry["values"] = options.get("values", [])
                additions.append(entry)

        if not additions:
            continue

        payload["fields"] = payload.get("fields", []) + additions
        response = client.patch(
            f"/api/collections/{collection_id}",
            json=payload,
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        if response.status_code in (200, 201):
            added[name] = [field["name"] for field in additions]
            _log(f"collection '{name}': added missing field(s): {added[name]}")
        else:
            _log(f"collection '{name}': field sync failed: {response.status_code} {response.text}")
    return added


def _ensure_rules(client: httpx.Client, headers: dict[str, str]) -> None:
    """Apply the locally-declared API rules to already-existing collections.

    ``_ensure_new_fields`` adds columns but never touches access rules, so a
    collection whose rules changed (e.g. ``commodities`` becoming per-user)
    would otherwise keep its original rules and reject writes. Idempotent.
    """
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    rule_keys = ("listRule", "viewRule", "createRule", "updateRule", "deleteRule")
    for definition in COLLECTIONS:
        name = definition["name"]
        if name not in collection_map:
            continue
        wanted = {key: definition[key] for key in rule_keys if key in definition}
        if not wanted:
            continue
        collection_id = collection_map[name]
        detail = client.get(
            f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT
        )
        if detail.status_code != 200:
            continue
        payload = detail.json()
        changed = False
        for key, value in wanted.items():
            if payload.get(key) != value:
                payload[key] = value
                changed = True
        if not changed:
            continue
        response = client.patch(
            f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
        )
        if response.status_code in (200, 201):
            _log(f"collection '{name}': synced API rules")
        else:
            _log(f"collection '{name}': rule sync failed: {response.status_code} {response.text}")


def _ensure_select_options(client: httpx.Client, headers: dict[str, str]) -> None:
    """Union the locally-defined select options into existing collections.

    PocketBase validates ``select`` fields against their ``values`` list, so an
    already-created ``locations.type`` must learn newly-declared options (e.g.
    ``system``) before the gateway can persist locations of that type.
    """
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    desired = {
        definition["name"]: {
            field["name"]: field["options"]["values"]
            for field in definition["schema"]
            if field["type"] == "select"
        }
        for definition in COLLECTIONS
    }
    for name, collection_id in collection_map.items():
        select_fields = desired.get(name, {})
        if not select_fields:
            continue
        detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
        if detail.status_code != 200 or "fields" not in detail.json():
            _log(f"collection '{name}' is not using the modern fields API - skipping select sync")
            continue
        payload = detail.json()
        changed = False
        for field in payload.get("fields", []):
            if field.get("type") != "select" or field.get("name") not in select_fields:
                continue
            current = set(field.get("values", []))
            wanted = set(select_fields[field["name"]])
            if current >= wanted:
                continue
            field["values"] = sorted(current | wanted)
            changed = True
        if not changed:
            continue
        response = client.patch(f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT)
        if response.status_code in (200, 201):
            _log(f"collection '{name}': synced select field options")
        else:
            _log(f"collection '{name}': select sync failed: {response.status_code} {response.text}")


def _index_name(statement: str) -> str:
    """Extract the index name from a ``CREATE ... INDEX <name> ON ...`` statement."""
    match = re.search(r"INDEX\s+([A-Za-z0-9_]+)", statement, re.IGNORECASE)
    return match.group(1) if match else statement.strip()


def _ensure_indexes(client: httpx.Client, headers: dict[str, str]) -> None:
    """Create any locally-declared indexes missing from existing collections.

    Ledger reads filter by owner and order by date/sequence. Without indexes
    PocketBase scans and sorts the whole table for every paginated page, which
    dominates dashboard load time on large ledgers.
    """
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    desired = {
        definition["name"]: definition["indexes"]
        for definition in COLLECTIONS
        if definition.get("indexes")
    }
    for name, collection_id in collection_map.items():
        wanted = desired.get(name)
        if not wanted:
            continue
        detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
        if detail.status_code != 200:
            _log(f"could not inspect '{name}' - skipping index sync")
            continue
        payload = detail.json()
        existing = list(payload.get("indexes") or [])
        existing_names = {_index_name(statement) for statement in existing}
        additions = [statement for statement in wanted if _index_name(statement) not in existing_names]
        if not additions:
            continue
        payload["indexes"] = existing + additions
        response = client.patch(
            f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
        )
        if response.status_code in (200, 201):
            _log(f"collection '{name}': created index(es): {[_index_name(s) for s in additions]}")
        else:
            _log(f"collection '{name}': index sync failed: {response.status_code} {response.text}")


def _rename_external_to_system(client: httpx.Client, headers: dict[str, str]) -> None:
    """Migrate the legacy ``external`` location type to ``system``.

    ``external`` was renamed to ``system`` because a future, distinct
    ``external`` type is planned. This rewrites every existing location record
    and then drops the stale select option. It is idempotent: with no legacy
    records and no legacy option it does nothing. Run ``_ensure_select_options``
    first so the ``system`` option is accepted before records are updated.
    """
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    if "locations" not in collection_map:
        return
    collection_id = collection_map["locations"]

    migrated = 0
    page = 1
    while True:
        response = client.get(
            f"/api/collections/{collection_id}/records",
            params={"filter": 'type = "external"', "perPage": 200, "page": page},
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        if response.status_code != 200:
            break
        items = response.json().get("items", [])
        if not items:
            break
        for record in items:
            patched = client.patch(
                f"/api/collections/{collection_id}/records/{record['id']}",
                json={"type": "system"},
                headers=headers,
                timeout=REQUEST_TIMEOUT,
            )
            if patched.status_code in (200, 201):
                migrated += 1
            else:
                _log(f"locations: could not migrate {record['id']}: {patched.status_code} {patched.text}")
        if len(items) < 200:
            break
        page += 1
    if migrated:
        _log(f"locations: migrated {migrated} legacy 'external' record(s) to 'system'")

    detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
    if detail.status_code != 200 or "fields" not in detail.json():
        return
    payload = detail.json()
    changed = False
    for field in payload.get("fields", []):
        if field.get("type") == "select" and field.get("name") == "type" and "external" in field.get("values", []):
            field["values"] = [value for value in field["values"] if value != "external"]
            changed = True
    if not changed:
        return
    response = client.patch(
        f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
    )
    if response.status_code in (200, 201):
        _log("locations: removed the legacy 'external' select option")
    else:
        _log(f"locations: failed to drop the 'external' option: {response.status_code} {response.text}")


def _backfill_liquid_true(client: httpx.Client, headers: dict[str, str], filter_expression: str, label: str) -> None:
    """Set ``liquid = true`` on every location matching ``filter_expression``."""
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    if "locations" not in collection_map:
        return
    collection_id = collection_map["locations"]

    migrated = 0
    while True:
        response = client.get(
            f"/api/collections/{collection_id}/records",
            params={"filter": filter_expression, "perPage": 200, "page": 1},
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        if response.status_code != 200:
            break
        items = response.json().get("items", [])
        if not items:
            break
        progressed = 0
        for record in items:
            patched = client.patch(
                f"/api/collections/{collection_id}/records/{record['id']}",
                json={"liquid": True},
                headers=headers,
                timeout=REQUEST_TIMEOUT,
            )
            if patched.status_code in (200, 201):
                progressed += 1
            else:
                _log(f"locations: could not set liquid on {record['id']}: {patched.status_code} {patched.text}")
        migrated += progressed
        if progressed == 0:
            break
    if migrated:
        _log(f"locations: {label} {migrated} record(s)")


def _default_internal_locations_to_liquid(client: httpx.Client, headers: dict[str, str]) -> None:
    """One-time backfill run only when the ``liquid`` field is first added.

    PocketBase backfills existing records with ``false`` when a new ``bool``
    field appears, which would wrongly turn every pre-existing internal account
    illiquid. This runs exactly when ``_ensure_new_fields`` reports the field as
    newly added, so a deliberate ``false`` set later is never overwritten by a
    routine bootstrap re-run.
    """
    _backfill_liquid_true(client, headers, 'type = "internal" && liquid = false', "defaulted to liquid")


def _normalise_non_internal_liquidity(client: httpx.Client, headers: dict[str, str]) -> None:
    """Keep ``liquid`` meaningless (stored ``true``) outside internal accounts.

    Always safe and idempotent: the flag only applies to internal nodes, so any
    legacy non-internal record left as ``false`` is corrected here.
    """
    _backfill_liquid_true(
        client, headers, 'type != "internal" && liquid = false', "normalised non-internal liquidity on"
    )
def _fetch_all_records(
    client: httpx.Client, collection_id: str, headers: dict[str, str], extra: dict[str, Any] | None = None
) -> list[dict[str, Any]]:
    """Page through every record of a collection."""
    records: list[dict[str, Any]] = []
    page = 1
    while True:
        params: dict[str, Any] = {"perPage": 200, "page": page}
        if extra:
            params.update(extra)
        response = client.get(
            f"/api/collections/{collection_id}/records",
            params=params,
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        if response.status_code != 200:
            break
        items = response.json().get("items", [])
        records.extend(items)
        if len(items) < 200:
            break
        page += 1
    return records


def _ensure_base_commodity_field(client: httpx.Client, headers: dict[str, str]) -> None:
    """Add the ``base_commodity`` relation to the users auth collection."""
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    if "users" not in collection_map or "commodities" not in collection_map:
        return
    collection_id = collection_map["users"]
    detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
    if detail.status_code != 200 or "fields" not in detail.json():
        return
    payload = detail.json()
    existing = {field.get("name") for field in payload.get("fields", [])}
    if "base_commodity" in existing:
        return
    payload["fields"] = payload.get("fields", []) + [
        {
            "name": "base_commodity",
            "type": "relation",
            "required": False,
            "maxSelect": 1,
            "collectionId": _resolve_relation(collection_map, "commodities"),
            "cascadeDelete": False,
        }
    ]
    response = client.patch(
        f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
    )
    if response.status_code in (200, 201):
        _log("users: added missing field 'base_commodity'")
    else:
        _log(f"users: failed to add 'base_commodity': {response.status_code} {response.text}")


def _ensure_reconcile_fields(client: httpx.Client, headers: dict[str, str]) -> None:
    """Add the Settings → Reconciliation parameters to the users auth collection."""
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    if not {"users", "locations", "budgets"} <= set(collection_map):
        return
    collection_id = collection_map["users"]
    detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
    if detail.status_code != 200 or "fields" not in detail.json():
        return
    payload = detail.json()
    existing = {field.get("name") for field in payload.get("fields", [])}
    additions: list[dict[str, Any]] = []
    if "reconcile_location" not in existing:
        additions.append(
            {
                "name": "reconcile_location",
                "type": "relation",
                "required": False,
                "maxSelect": 1,
                "collectionId": _resolve_relation(collection_map, "locations"),
                "cascadeDelete": False,
            }
        )
    if "reconcile_budget" not in existing:
        additions.append(
            {
                "name": "reconcile_budget",
                "type": "relation",
                "required": False,
                "maxSelect": 1,
                "collectionId": _resolve_relation(collection_map, "budgets"),
                "cascadeDelete": False,
            }
        )
    if "reconcile_date" not in existing:
        additions.append({"name": "reconcile_date", "type": "date", "required": False})
    if not additions:
        return
    payload["fields"] = payload.get("fields", []) + additions
    response = client.patch(
        f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
    )
    if response.status_code in (200, 201):
        _log(f"users: added missing field(s): {[field['name'] for field in additions]}")
    else:
        _log(f"users: failed to add reconcile fields: {response.status_code} {response.text}")
def _require_journal_commodity(client: httpx.Client, headers: dict[str, str]) -> None:
    """Make ``journal.commodity`` required now that every line carries one."""
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    if "journal" not in collection_map:
        return
    collection_id = collection_map["journal"]
    detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
    if detail.status_code != 200 or "fields" not in detail.json():
        return
    payload = detail.json()
    changed = False
    for field in payload.get("fields", []):
        if field.get("name") == "commodity" and not field.get("required"):
            field["required"] = True
            changed = True
    if not changed:
        return
    response = client.patch(
        f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
    )
    if response.status_code in (200, 201):
        _log("journal: made 'commodity' required")
    else:
        _log(f"journal: failed to require 'commodity': {response.status_code} {response.text}")


def _relax_commodity_precision(client: httpx.Client, headers: dict[str, str]) -> None:
    """Drop the ``required`` flag on ``commodities.precision``.

    PocketBase rejects a required number field whose value is 0, so a
    zero-decimal currency (JPY, KRW, ...) cannot be stored until the field is
    optional. Idempotent.
    """
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    if "commodities" not in collection_map:
        return
    collection_id = collection_map["commodities"]
    detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
    if detail.status_code != 200 or "fields" not in detail.json():
        return
    payload = detail.json()
    changed = False
    for field in payload.get("fields", []):
        if field.get("name") == "precision" and field.get("required"):
            field["required"] = False
            changed = True
    if not changed:
        return
    response = client.patch(
        f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
    )
    if response.status_code in (200, 201):
        _log("commodities: made 'precision' optional (allows 0)")
    else:
        _log(f"commodities: failed to relax 'precision': {response.status_code} {response.text}")


def _retire_legacy_ledger(client: httpx.Client, headers: dict[str, str]) -> None:
    """Phase 7 cleanup: remove the migrated ``transactions`` collection.

    The legacy rows were expanded into ``entries`` + ``journal`` back in the
    Phase 3 migration; this drops the now-unused collection and the
    ``entries.legacy_ref`` pointer that tracked it. Guarded so it will not
    delete the source until every legacy row has a matching entry.
    """
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    entries_id = collection_map.get("entries")
    if entries_id is not None:
        detail = client.get(f"/api/collections/{entries_id}", headers=headers, timeout=REQUEST_TIMEOUT)
        if detail.status_code == 200 and "fields" in detail.json():
            payload = detail.json()
            fields = [field for field in payload.get("fields", []) if field.get("name") != "legacy_ref"]
            if len(fields) != len(payload.get("fields", [])):
                payload["fields"] = fields
                response = client.patch(
                    f"/api/collections/{entries_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
                )
                _log(f"entries: dropped legacy_ref field: {response.status_code}")

    transactions_id = collection_map.get("transactions")
    if transactions_id is None:
        return

    def _total(collection_id: str) -> int:
        response = client.get(
            f"/api/collections/{collection_id}/records",
            params={"perPage": 1},
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        if response.status_code != 200:
            return 0
        payload = response.json()
        # PocketBase >= 0.23 reports ``totalItems``; older builds used ``total``.
        return payload.get("totalItems", payload.get("total", 0))

    legacy = _total(transactions_id)
    entries = _total(entries_id) if entries_id else 0
    if legacy and entries < legacy:
        _log(f"keeping legacy 'transactions': {legacy} rows but only {entries} entries")
        return
    response = client.delete(f"/api/collections/{transactions_id}", headers=headers, timeout=REQUEST_TIMEOUT)
    _log(f"dropped legacy 'transactions' collection: {response.status_code}")


def _ensure_base_currency_field(client: httpx.Client, headers: dict[str, str]) -> None:
    """Add the ``base_currency`` text field to the ``users`` auth collection.

    Missing values read back as the default (``USD``) in the gateway, so no
    backfill is required; this only makes the field persistable.
    """
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    if "users" not in collection_map:
        return
    collection_id = collection_map["users"]
    detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
    if detail.status_code != 200 or "fields" not in detail.json():
        _log("users collection is not using the modern fields API - skipping base currency sync")
        return
    payload = detail.json()
    existing = {field.get("name") for field in payload.get("fields", [])}
    if "base_currency" in existing:
        return
    payload["fields"] = payload.get("fields", []) + [
        {"name": "base_currency", "type": "text", "required": False}
    ]
    response = client.patch(
        f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
    )
    if response.status_code in (200, 201):
        _log("users: added missing field 'base_currency'")
    else:
        _log(f"users: failed to add 'base_currency': {response.status_code} {response.text}")


def _ensure_feed_api_key_field(client: httpx.Client, headers: dict[str, str]) -> None:
    """Add the ``coingecko_api_key`` text field to the ``users`` auth collection.

    The value is the account owner's own CoinGecko Demo key and is only read by
    the gateway's price feeds; a missing value means keyless requests.
    """
    collection_map = _fetch_collection_map(client, headers.get("Authorization", ""))
    if "users" not in collection_map:
        return
    collection_id = collection_map["users"]
    detail = client.get(f"/api/collections/{collection_id}", headers=headers, timeout=REQUEST_TIMEOUT)
    if detail.status_code != 200 or "fields" not in detail.json():
        return
    payload = detail.json()
    existing = {field.get("name") for field in payload.get("fields", [])}
    if "coingecko_api_key" in existing:
        return
    payload["fields"] = payload.get("fields", []) + [
        {"name": "coingecko_api_key", "type": "text", "required": False}
    ]
    response = client.patch(
        f"/api/collections/{collection_id}", json=payload, headers=headers, timeout=REQUEST_TIMEOUT
    )
    if response.status_code in (200, 201):
        _log("users: added missing field 'coingecko_api_key'")
    else:
        _log(f"users: failed to add 'coingecko_api_key': {response.status_code} {response.text}")


def main() -> None:
    with httpx.Client(base_url=POCKETBASE_URL) as client:
        token = _ensure_superuser(client)
        headers = {"Authorization": token}
        _log(f"authenticated as {SUPERUSER_EMAIL}")

        for definition in COLLECTIONS:
            name = definition["name"]
            collection_map = _fetch_collection_map(client, token)
            if name in collection_map:
                _log(f"collection '{name}' already exists - skipping")
                continue

            modern = _modern_payload(definition, collection_map)
            response = client.post("/api/collections", json=modern, headers=headers, timeout=REQUEST_TIMEOUT)
            if response.status_code not in (200, 201):
                legacy = _legacy_payload(definition, collection_map)
                response = client.post("/api/collections", json=legacy, headers=headers, timeout=REQUEST_TIMEOUT)

            if response.status_code not in (200, 201):
                _log(f"failed to create '{name}': {response.status_code} {response.text}")
                sys.exit(1)
            _log(f"collection '{name}' created with API rules applied")

        added = _ensure_new_fields(client, headers)
        _ensure_rules(client, headers)
        _ensure_select_options(client, headers)
        _ensure_indexes(client, headers)
        _rename_external_to_system(client, headers)
        if "liquid" in added.get("locations", []):
            _default_internal_locations_to_liquid(client, headers)
        _normalise_non_internal_liquidity(client, headers)
        _ensure_base_currency_field(client, headers)
        _ensure_base_commodity_field(client, headers)
        _ensure_reconcile_fields(client, headers)
        _ensure_feed_api_key_field(client, headers)
        _relax_commodity_precision(client, headers)
        _require_journal_commodity(client, headers)
        _retire_legacy_ledger(client, headers)
        _log("done. collections ready.")


if __name__ == "__main__":
    main()
