"""
One-time migration: make the ``commodities`` collection per-user.

The old model had a single global commodity catalogue with no owner, and the
new model gives every account its own commodity rows (with a ``source`` and the
source's ``ref``). This script walks every user, and for each commodity their
journal/prices/base reference ensures a row owned by that user:

* an unclaimed global row is simply claimed (its existing id is reused, so the
  owner's references need no repointing);
* a row already owned by someone else is copied for this user and the user's
  journal lines, prices and base_commodity are repointed at the copy.

Any commodity referenced by nobody is deleted, completing the removal of the
global catalogue. Run it **with PocketBase stopped** (it writes the SQLite file
directly), after ``bootstrap_pb.py`` has added the ``user``/``source``/``ref``
columns::

    docker compose stop pocketbase
    cd backend && uv run python scripts/migrate_commodities_per_user.py
    docker compose start pocketbase

It is idempotent: re-running makes no further changes.
"""
from __future__ import annotations

import os
import random
import sqlite3
import string
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.prices import COINGECKO_IDS

SOURCE_BY_KIND = {
    "currency": "open_er_api",
    "crypto": "coingecko",
    "stock": "nasdaq",
}
ID_ALPHABET = string.ascii_lowercase + string.digits
MAX_RETRIES = 10


def _new_id() -> str:
    return "".join(random.choice(ID_ALPHABET) for _ in range(15))


def _ref_for(kind: str, symbol: str) -> str:
    if kind == "crypto":
        return COINGECKO_IDS.get(symbol.upper(), symbol.lower())
    return symbol


def _data_dir() -> Path:
    configured = os.getenv("PB_DATA_DIR")
    if configured:
        return Path(os.path.expanduser(configured))
    return Path.home() / "data" / "finance-manager" / "pb_data"


def main() -> int:
    db_path = _data_dir() / "data.db"
    if not db_path.exists():
        print(f"database not found: {db_path}")
        return 1

    connection = sqlite3.connect(str(db_path), timeout=1.0)
    connection.execute("PRAGMA busy_timeout=1000")
    cursor = connection.cursor()

    columns = {row[1] for row in cursor.execute("PRAGMA table_info(commodities)")}
    missing = {"user", "source", "ref"} - columns
    if missing:
        print(f"commodities is missing {sorted(missing)}; run bootstrap_pb.py first")
        return 1

    commodities = {
        row[0]: row
        for row in cursor.execute(
            "SELECT id, symbol, name, kind, precision, "
            "IFNULL(source, ''), IFNULL(ref, ''), IFNULL(user, '') FROM commodities"
        )
    }
    users = list(
        cursor.execute(
            "SELECT id, IFNULL(base_commodity, ''), IFNULL(base_currency, 'USD') FROM users"
        )
    )

    claimed = created = repointed_journal = repointed_prices = 0
    for user_id, base_commodity, _base_currency in users:
        referenced: set[str] = set()
        referenced.update(
            row[0]
            for row in cursor.execute(
                "SELECT DISTINCT commodity FROM journal WHERE user=? AND commodity<>''",
                (user_id,),
            )
        )
        referenced.update(
            row[0]
            for row in cursor.execute(
                "SELECT DISTINCT commodity FROM prices WHERE user=? AND commodity<>''",
                (user_id,),
            )
        )
        if base_commodity:
            referenced.add(base_commodity)

        symbol_to_id: dict[str, str] = {}
        for commodity_id in sorted(referenced):
            row = commodities.get(commodity_id)
            if row is None:
                continue
            _cid, symbol, name, kind, precision, source, ref, owner = row
            key = symbol.upper()
            if key in symbol_to_id:
                target = symbol_to_id[key]
            elif owner == "":
                resolved_source = source or SOURCE_BY_KIND.get(kind) or ""
                resolved_ref = ref or _ref_for(kind, symbol)
                cursor.execute(
                    "UPDATE commodities SET user=?, source=?, ref=? WHERE id=?",
                    (user_id, resolved_source, resolved_ref, commodity_id),
                )
                commodities[commodity_id] = (
                    commodity_id, symbol, name, kind, precision,
                    resolved_source, resolved_ref, user_id,
                )
                target = symbol_to_id[key] = commodity_id
                claimed += 1
            elif owner == user_id:
                target = symbol_to_id[key] = commodity_id
            else:
                target = symbol_to_id[key] = _new_id()
                resolved_source = source or SOURCE_BY_KIND.get(kind) or ""
                resolved_ref = ref or _ref_for(kind, symbol)
                cursor.execute(
                    "INSERT INTO commodities (id, symbol, name, kind, precision, source, ref, user) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (target, symbol, name, kind, precision, resolved_source, resolved_ref, user_id),
                )
                created += 1

            if target != commodity_id:
                cursor.execute(
                    "UPDATE journal SET commodity=? WHERE user=? AND commodity=?",
                    (target, user_id, commodity_id),
                )
                repointed_journal += cursor.rowcount
                cursor.execute(
                    "UPDATE prices SET commodity=? WHERE user=? AND commodity=?",
                    (target, user_id, commodity_id),
                )
                repointed_prices += cursor.rowcount

        if base_commodity:
            base_row = commodities.get(base_commodity)
            if base_row is not None:
                target = symbol_to_id.get(base_row[1].upper())
                if target and target != base_commodity:
                    cursor.execute(
                        "UPDATE users SET base_commodity=? WHERE id=?", (target, user_id)
                    )

    deleted = cursor.execute("DELETE FROM commodities WHERE IFNULL(user, '')=''").rowcount
    connection.commit()
    connection.close()

    print(
        "commodities migration complete: "
        f"claimed={claimed} copies={created} "
        f"journal_repointed={repointed_journal} prices_repointed={repointed_prices} "
        f"global_rows_deleted={deleted}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
