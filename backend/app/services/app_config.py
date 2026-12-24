"""Global application configuration stored in PocketBase.

The ``app_config`` collection holds a single well-known record. Its ``admin``
relation identifies the account allowed to manage the configuration; the
record is claimed atomically by the first authenticated account because
PocketBase's API rules only allow creating the record with the fixed
``RECORD_ID``. Every later participant collides on that primary key, so a
second account can never promote itself.
"""
from __future__ import annotations

import json
from typing import Any

from pocketbase.errors import ClientResponseError

CONFIG_COLLECTION = "app_config"
CONFIG_RECORD_ID = "sundewconfig001"


def _field(record: Any, name: str, default: Any = None) -> Any:
    if isinstance(record, dict):
        return record.get(name, default)
    return getattr(record, name, default)


def _normalise_variables(value: Any) -> dict[str, str]:
    """Return a JSON-object config map regardless of PocketBase's encoding."""
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return {}
    if not isinstance(value, dict):
        return {}
    return {str(key): str(item) for key, item in value.items()}


def get_admin_config_record(client: Any, user_id: str) -> Any | None:
    """Return the config record only when ``user_id`` is its admin."""
    try:
        record = client.collection(CONFIG_COLLECTION).get_one(CONFIG_RECORD_ID)
    except ClientResponseError:
        return None
    if str(_field(record, "admin") or "") != str(user_id):
        return None
    return record


def is_admin(client: Any, user_id: str) -> bool:
    """Whether the account owns the singleton application config record."""
    return get_admin_config_record(client, user_id) is not None


def claim_admin_if_available(client: Any, user_id: str) -> bool:
    """Make ``user_id`` admin when no admin has claimed the install yet.

    The fixed record id makes the claim safe under concurrent first logins:
    PocketBase's unique primary key lets exactly one create succeed.
    """
    if get_admin_config_record(client, user_id) is not None:
        return True
    try:
        client.collection(CONFIG_COLLECTION).create(
            {
                "id": CONFIG_RECORD_ID,
                "admin": user_id,
                "public_url": "",
                "variables": {},
            }
        )
        return True
    except ClientResponseError:
        # Another account won the race, or the collection has not been
        # bootstrapped yet. Either way this caller is not the admin.
        return is_admin(client, user_id)


def read_config(record: Any) -> dict[str, Any]:
    """Map a config record onto the public admin configuration payload."""
    return {
        "public_url": str(_field(record, "public_url") or ""),
        "variables": _normalise_variables(_field(record, "variables")),
    }


def get_config(client: Any, user_id: str) -> dict[str, Any] | None:
    record = get_admin_config_record(client, user_id)
    return None if record is None else read_config(record)


def update_config(client: Any, user_id: str, changes: dict[str, Any]) -> dict[str, Any] | None:
    """Apply validated changes to the admin's config record."""
    record = get_admin_config_record(client, user_id)
    if record is None:
        return None
    data: dict[str, Any] = {}
    if "public_url" in changes and changes["public_url"] is not None:
        data["public_url"] = changes["public_url"]
    if "variables" in changes and changes["variables"] is not None:
        data["variables"] = changes["variables"]
    if not data:
        return read_config(record)
    updated = client.collection(CONFIG_COLLECTION).update(CONFIG_RECORD_ID, data)
    return read_config(updated)
