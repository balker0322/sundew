"""
One-off cleanup: delete "price-only" commodities for an account.

After the per-user commodities migration, some accounts ended up with
commodities that have stored prices but are never referenced by an entry (they
came from the old global catalogue's price rows). This removes exactly those,
together with their price rows, for a chosen account — leaving the base
currency and anything used by entries untouched.

Runs against the live PocketBase via its superuser API (no downtime):

    export PB_SUPERUSER_EMAIL=... PB_SUPERUSER_PASSWORD=...
    POCKETBASE_URL=http://127.0.0.1:20062 uv run python scripts/cleanup_price_only_commodities.py --email me@example.com

Safety: an email (or an explicit ``--all``) is required, and commodities the
base currency points at are always kept. Idempotent.
"""
from __future__ import annotations

import argparse
import os

import httpx

POCKETBASE_URL = os.getenv("POCKETBASE_URL", "http://127.0.0.1:20062").rstrip("/")
SUPERUSER_EMAIL = os.getenv("PB_SUPERUSER_EMAIL", "admin@example.com")
SUPERUSER_PASSWORD = os.getenv("PB_SUPERUSER_PASSWORD", "change-me-now")
REQUEST_TIMEOUT = float(os.getenv("PB_BOOTSTRAP_TIMEOUT", "10"))


def _log(message: str) -> None:
    print(f"[cleanup] {message}", flush=True)


def _total(payload: dict) -> int:
    return int(payload.get("totalItems", payload.get("total", 0)) or 0)


def _records(
    client: httpx.Client, headers: dict[str, str], collection: str, filter_expr: str | None
) -> list[dict]:
    out: list[dict] = []
    page = 1
    while True:
        params: dict[str, object] = {"perPage": 200, "page": page}
        if filter_expr:
            params["filter"] = filter_expr
        response = client.get(
            f"/api/collections/{collection}/records",
            params=params,
            headers=headers,
            timeout=REQUEST_TIMEOUT,
        )
        if response.status_code != 200:
            break
        items = response.json().get("items", [])
        out.extend(items)
        if len(items) < 200:
            break
        page += 1
    return out


def _count(
    client: httpx.Client, headers: dict[str, str], collection: str, filter_expr: str
) -> int:
    response = client.get(
        f"/api/collections/{collection}/records",
        params={"filter": filter_expr, "perPage": 1},
        headers=headers,
        timeout=REQUEST_TIMEOUT,
    )
    return _total(response.json()) if response.status_code == 200 else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--email", help="clean up a single account by email")
    parser.add_argument("--all", action="store_true", help="clean up every account")
    args = parser.parse_args()
    if not args.email and not args.all:
        parser.error("provide --email <address> or --all")

    with httpx.Client(base_url=POCKETBASE_URL) as client:
        auth = client.post(
            "/api/collections/_superusers/auth-with-password",
            json={"identity": SUPERUSER_EMAIL, "password": SUPERUSER_PASSWORD},
            timeout=REQUEST_TIMEOUT,
        )
        if auth.status_code != 200:
            _log(f"superuser auth failed: {auth.status_code} {auth.text}")
            return 1
        headers = {"Authorization": auth.json()["token"]}

        users = (
            _records(client, headers, "users", f'email = "{args.email}"')
            if args.email
            else _records(client, headers, "users", None)
        )
        if args.email and not users:
            _log(f"no user with email {args.email!r}")
            return 1

        total_commodities = total_prices = 0
        for user in users:
            user_id = user["id"]
            base = user.get("base_commodity") or ""
            commodities = _records(client, headers, "commodities", f'user = "{user_id}"')
            removed = 0
            for commodity in commodities:
                commodity_id = commodity["id"]
                if commodity_id == base:
                    continue
                if _count(client, headers, "journal", f'user = "{user_id}" && commodity = "{commodity_id}"'):
                    continue
                prices = _records(client, headers, "prices", f'user = "{user_id}" && commodity = "{commodity_id}"')
                if not prices:
                    continue
                for price in prices:
                    client.delete(
                        f"/api/collections/prices/records/{price['id']}",
                        headers=headers,
                        timeout=REQUEST_TIMEOUT,
                    )
                    total_prices += 1
                client.delete(
                    f"/api/collections/commodities/records/{commodity_id}",
                    headers=headers,
                    timeout=REQUEST_TIMEOUT,
                )
                removed += 1
                total_commodities += 1
            if removed:
                _log(f"{user.get('email')}: removed {removed} price-only commodity(ies)")

        _log(f"done: {total_commodities} commodities and {total_prices} prices removed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
