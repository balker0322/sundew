"""
MCP tool catalog for the Sundew finance ledger.

Read tools are always advertised. Write tools are only advertised (and only
callable) when the endpoint was explicitly granted write access. Tool input
schemas are plain JSON Schema objects; handlers validate arguments through the
existing Pydantic request models so MCP and the REST API enforce the same rules.
"""
from __future__ import annotations

import json
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, ValidationError

from app.models.schemas import (
    BudgetCreate,
    BudgetUpdate,
    EntryCreate,
    EntryUpdate,
    LocationCreate,
    LocationUpdate,
    SlotAdjustRequest,
)
from app.services.pb_service import LedgerService


class McpToolError(Exception):
    """A tool-level failure reported back as an ``isError`` tool result."""


class McpToolNotFound(Exception):
    """The requested tool does not exist or is not permitted on this endpoint."""


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    input_schema: dict[str, Any]
    handler: Callable[[LedgerService, dict[str, Any]], Any]
    write: bool = False


def _schema(
    properties: dict[str, Any] | None = None,
    required: list[str] | None = None,
) -> dict[str, Any]:
    schema: dict[str, Any] = {
        "type": "object",
        "properties": properties or {},
        "additionalProperties": False,
    }
    if required:
        schema["required"] = required
    return schema


def _coerce_args(args: Any) -> dict[str, Any]:
    if args is None:
        return {}
    if not isinstance(args, dict):
        raise McpToolError("Tool arguments must be a JSON object")
    return args


def _validate[T: BaseModel](model: type[T], args: dict[str, Any]) -> T:
    try:
        return model.model_validate(args)
    except ValidationError as exc:
        messages = []
        for error in exc.errors():
            location = ".".join(str(part) for part in error.get("loc", ()))
            message = error.get("msg", "invalid value")
            messages.append(f"{location}: {message}" if location else str(message))
        raise McpToolError("Invalid arguments: " + "; ".join(messages)) from exc


def _require_str(args: dict[str, Any], key: str) -> str:
    value = args.get(key)
    if not isinstance(value, str) or not value.strip():
        raise McpToolError(f"Missing required string argument '{key}'")
    return value


def _optional_int(args: dict[str, Any], key: str, *, minimum: int, maximum: int) -> int | None:
    value = args.get(key)
    if value is None:
        return None
    if isinstance(value, bool):
        raise McpToolError(f"'{key}' must be an integer")
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise McpToolError(f"'{key}' must be an integer") from exc
    if parsed < minimum or parsed > maximum:
        raise McpToolError(f"'{key}' must be between {minimum} and {maximum}")
    return parsed


def _jsonable(value: Any) -> Any:
    if isinstance(value, list):
        return [_jsonable(item) for item in value]
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json")
    if isinstance(value, dict):
        return {key: _jsonable(item) for key, item in value.items()}
    return value


# --------------------------------------------------------------------------- #
# Read tools
# --------------------------------------------------------------------------- #
def _overview(service: LedgerService, _args: dict[str, Any]) -> Any:
    from app.routers.analytics import overview

    return overview(service=service)


def _balances(service: LedgerService, _args: dict[str, Any]) -> Any:
    from app.routers.analytics import balances

    return balances(service=service)


def _cashflow(service: LedgerService, _args: dict[str, Any]) -> Any:
    from app.routers.analytics import cashflow

    return cashflow(service=service)


def _holdings(service: LedgerService, _args: dict[str, Any]) -> Any:
    from app.routers.analytics import holdings

    return holdings(service=service)


def _cashflow_series(service: LedgerService, args: dict[str, Any]) -> Any:
    from app.routers.analytics import cashflow_series

    months = _optional_int(args, "months", minimum=1, maximum=600)
    return cashflow_series(months=months, service=service)


def _networth_series(service: LedgerService, args: dict[str, Any]) -> Any:
    from app.routers.analytics import networth_series

    months = _optional_int(args, "months", minimum=1, maximum=600)
    return networth_series(months=months, service=service)


def _list_locations(service: LedgerService, _args: dict[str, Any]) -> Any:
    return service.list_locations()


def _list_budgets(service: LedgerService, _args: dict[str, Any]) -> Any:
    return service.list_budgets()


def _list_entries(service: LedgerService, args: dict[str, Any]) -> Any:
    limit = _optional_int(args, "limit", minimum=1, maximum=5000)
    entries = service.list_entries()
    return entries[:limit] if limit is not None else entries


def _list_commodities(service: LedgerService, _args: dict[str, Any]) -> Any:
    return service.list_commodities()


def _list_trades(service: LedgerService, _args: dict[str, Any]) -> Any:
    return service.list_trades()


def _latest_prices(service: LedgerService, _args: dict[str, Any]) -> Any:
    return service.latest_prices()


# --------------------------------------------------------------------------- #
# Write tools (only exposed when allow_write is true)
# --------------------------------------------------------------------------- #
def _create_entry(service: LedgerService, args: dict[str, Any]) -> Any:
    return service.create_entry(_validate(EntryCreate, args))


def _update_entry(service: LedgerService, args: dict[str, Any]) -> Any:
    entry_id = _require_str(args, "entry_id")
    payload = _validate(EntryUpdate, {key: value for key, value in args.items() if key != "entry_id"})
    return service.update_entry(entry_id, payload)


def _delete_entry(service: LedgerService, args: dict[str, Any]) -> Any:
    entry_id = _require_str(args, "entry_id")
    service.delete_entry(entry_id)
    return {"deleted": True, "entry_id": entry_id}


def _create_location(service: LedgerService, args: dict[str, Any]) -> Any:
    return service.create_location(_validate(LocationCreate, args))


def _update_location(service: LedgerService, args: dict[str, Any]) -> Any:
    location_id = _require_str(args, "location_id")
    payload = _validate(LocationUpdate, {key: value for key, value in args.items() if key != "location_id"})
    return service.update_location(location_id, payload)


def _delete_location(service: LedgerService, args: dict[str, Any]) -> Any:
    location_id = _require_str(args, "location_id")
    service.delete_location(location_id)
    return {"deleted": True, "location_id": location_id}


def _create_budget(service: LedgerService, args: dict[str, Any]) -> Any:
    return service.create_budget(_validate(BudgetCreate, args))


def _update_budget(service: LedgerService, args: dict[str, Any]) -> Any:
    budget_id = _require_str(args, "budget_id")
    payload = _validate(BudgetUpdate, {key: value for key, value in args.items() if key != "budget_id"})
    return service.update_budget(budget_id, payload)


def _delete_budget(service: LedgerService, args: dict[str, Any]) -> Any:
    budget_id = _require_str(args, "budget_id")
    service.delete_budget(budget_id)
    return {"deleted": True, "budget_id": budget_id}


def _adjust_slot(service: LedgerService, args: dict[str, Any]) -> Any:
    payload = _validate(SlotAdjustRequest, args)
    return service.adjust_slot(payload.location, payload.commodity, payload.target_amount)


_LOCATION_TYPE_SCHEMA = {
    "type": "string",
    "enum": ["internal", "income", "expense", "system"],
    "description": "Ledger node type. Internal accounts count toward net worth; income/expense feed cash flow; system nodes are off-books.",
}

_ENTRY_CREATE_PROPERTIES = {
    "transaction_date": {"type": "string", "description": "ISO-8601 date or datetime, e.g. 2026-01-15."},
    "source_location": {"type": "string", "description": "Location id money leaves (or income source)."},
    "source_budget": {"type": "string", "description": "Budget id money leaves (or expense category)."},
    "destination_location": {"type": "string", "description": "Location id money enters."},
    "destination_budget": {"type": "string", "description": "Budget id money is allocated to."},
    "source_amount": {"type": "string", "description": "Positive decimal magnitude for the source leg."},
    "destination_amount": {"type": "string", "description": "Positive decimal magnitude for the destination leg."},
    "source_commodity": {"type": "string", "description": "Optional commodity symbol/id for the source leg; defaults to the base currency."},
    "destination_commodity": {"type": "string", "description": "Optional commodity symbol/id for the destination leg; defaults to the base currency."},
    "description": {"type": "string", "description": "Optional note shown in the ledger."},
    "amount": {"type": "string", "description": "Legacy fallback amount used for both legs when source/destination amounts are omitted."},
    "commodity": {"type": "string", "description": "Legacy fallback commodity for both legs."},
}

_ENTRY_UPDATE_PROPERTIES = {"entry_id": {"type": "string", "description": "The entry id to update."}, **_ENTRY_CREATE_PROPERTIES}

_ENTRY_CREATE_REQUIRED = [
    "transaction_date",
    "source_location",
    "source_budget",
    "destination_location",
    "destination_budget",
    "source_amount",
    "destination_amount",
]


TOOLS: tuple[ToolSpec, ...] = (
    ToolSpec(
        name="get_overview",
        description="Financial overview: net worth, available cash, assets/liabilities, income/expense totals and by-budget breakdowns, plus visible ledger cells.",
        input_schema=_schema(),
        handler=_overview,
    ),
    ToolSpec(
        name="get_balances",
        description="Visible ledger balances: tracked and off-books (location, budget) cells and tracked budget totals.",
        input_schema=_schema(),
        handler=_balances,
    ),
    ToolSpec(
        name="get_cashflow",
        description="Income and expense totals for the internal economy, broken down by top-level budget.",
        input_schema=_schema(),
        handler=_cashflow,
    ),
    ToolSpec(
        name="get_holdings",
        description="Per-location commodity holdings valued in the account's base currency, with net worth/available/asset/liability totals.",
        input_schema=_schema(),
        handler=_holdings,
    ),
    ToolSpec(
        name="get_cashflow_series",
        description="Month-by-month income, expense and net cash flow.",
        input_schema=_schema(
            {"months": {"type": "integer", "minimum": 1, "maximum": 600, "description": "Limit to the trailing N months."}}
        ),
        handler=_cashflow_series,
    ),
    ToolSpec(
        name="get_networth_series",
        description="Month-end net worth history with assets, liabilities and available/illiquid splits.",
        input_schema=_schema(
            {"months": {"type": "integer", "minimum": 1, "maximum": 600, "description": "Limit to the trailing N months."}}
        ),
        handler=_networth_series,
    ),
    ToolSpec(
        name="list_locations",
        description="List ledger locations (accounts, income sources, expense sinks, system nodes) with their ids, types and liquidity flags.",
        input_schema=_schema(),
        handler=_list_locations,
    ),
    ToolSpec(
        name="list_budgets",
        description="List budgets (categories) with their ids and parent relations.",
        input_schema=_schema(),
        handler=_list_budgets,
    ),
    ToolSpec(
        name="list_entries",
        description="List ledger entries newest first, including both sides (location, budget, commodity, amount) of each movement.",
        input_schema=_schema(
            {"limit": {"type": "integer", "minimum": 1, "maximum": 5000, "description": "Maximum number of entries to return."}}
        ),
        handler=_list_entries,
    ),
    ToolSpec(
        name="list_commodities",
        description="List the commodities (currencies, crypto, stocks, other) this account uses.",
        input_schema=_schema(),
        handler=_list_commodities,
    ),
    ToolSpec(
        name="list_trades",
        description="List recorded commodity buy/sell trades.",
        input_schema=_schema(),
        handler=_list_trades,
    ),
    ToolSpec(
        name="list_latest_prices",
        description="Latest known price of each commodity in the account's base currency.",
        input_schema=_schema(),
        handler=_latest_prices,
    ),
    # ----------------------------------------------------------------------- #
    # Mutating tools — available only when the endpoint has write access.
    # ----------------------------------------------------------------------- #
    ToolSpec(
        name="create_entry",
        description="Create a double-entry movement between two location/budget slots. Amounts are positive magnitudes; the source is stored negated.",
        input_schema=_schema(_ENTRY_CREATE_PROPERTIES, _ENTRY_CREATE_REQUIRED),
        handler=_create_entry,
        write=True,
    ),
    ToolSpec(
        name="update_entry",
        description="Update an existing entry. Only the supplied fields change.",
        input_schema=_schema(_ENTRY_UPDATE_PROPERTIES, ["entry_id"]),
        handler=_update_entry,
        write=True,
    ),
    ToolSpec(
        name="delete_entry",
        description="Delete an entry and its journal lines.",
        input_schema=_schema({"entry_id": {"type": "string"}}, ["entry_id"]),
        handler=_delete_entry,
        write=True,
    ),
    ToolSpec(
        name="create_location",
        description="Create a location (a bank account, income source, expense sink or off-books system node).",
        input_schema=_schema(
            {
                "name": {"type": "string"},
                "type": _LOCATION_TYPE_SCHEMA,
                "liquid": {"type": "boolean", "description": "Whether an internal account counts as available cash (default true)."},
            },
            ["name", "type"],
        ),
        handler=_create_location,
        write=True,
    ),
    ToolSpec(
        name="update_location",
        description="Update a location's name, type or liquidity flag.",
        input_schema=_schema(
            {
                "location_id": {"type": "string"},
                "name": {"type": "string"},
                "type": _LOCATION_TYPE_SCHEMA,
                "liquid": {"type": "boolean"},
            },
            ["location_id"],
        ),
        handler=_update_location,
        write=True,
    ),
    ToolSpec(
        name="delete_location",
        description="Delete a location by id.",
        input_schema=_schema({"location_id": {"type": "string"}}, ["location_id"]),
        handler=_delete_location,
        write=True,
    ),
    ToolSpec(
        name="create_budget",
        description="Create a budget (category), optionally nested under a parent budget id.",
        input_schema=_schema(
            {
                "name": {"type": "string"},
                "parent": {"type": "string", "description": "Optional parent budget id."},
            },
            ["name"],
        ),
        handler=_create_budget,
        write=True,
    ),
    ToolSpec(
        name="update_budget",
        description="Update a budget's name or parent.",
        input_schema=_schema(
            {
                "budget_id": {"type": "string"},
                "name": {"type": "string"},
                "parent": {"type": "string", "description": "Parent budget id, or an empty string to clear it."},
            },
            ["budget_id"],
        ),
        handler=_update_budget,
        write=True,
    ),
    ToolSpec(
        name="delete_budget",
        description="Delete a budget by id.",
        input_schema=_schema({"budget_id": {"type": "string"}}, ["budget_id"]),
        handler=_delete_budget,
        write=True,
    ),
    ToolSpec(
        name="adjust_slot",
        description="Force a location's total quantity of one commodity to a target amount using the saved reconciliation settings.",
        input_schema=_schema(
            {
                "location": {"type": "string", "description": "Location id to reconcile."},
                "commodity": {"type": "string", "description": "Optional commodity symbol/id; defaults to the base currency."},
                "target_amount": {"type": "string", "description": "Target quantity as a decimal string."},
            },
            ["location", "target_amount"],
        ),
        handler=_adjust_slot,
        write=True,
    ),
)

TOOLS_BY_NAME: dict[str, ToolSpec] = {tool.name: tool for tool in TOOLS}


def tools_for_mode(allow_write: bool) -> list[ToolSpec]:
    return [tool for tool in TOOLS if allow_write or not tool.write]


def call_tool(
    service: LedgerService,
    name: str,
    arguments: Any,
    *,
    allow_write: bool,
) -> dict[str, Any]:
    """Execute one tool and return an MCP ``CallToolResult`` payload.

    Raises ``McpToolNotFound`` for unknown or forbidden tools so the transport
    can return a JSON-RPC error instead of a tool result.
    """
    spec = TOOLS_BY_NAME.get(name)
    if spec is None or (spec.write and not allow_write):
        raise McpToolNotFound(name)

    try:
        result = spec.handler(service, _coerce_args(arguments))
    except McpToolError as exc:
        return {"content": [{"type": "text", "text": str(exc)}], "isError": True}
    except HTTPException as exc:
        detail = exc.detail if isinstance(exc.detail, str) else json.dumps(exc.detail)
        return {"content": [{"type": "text", "text": detail}], "isError": True}
    except Exception as exc:  # noqa: BLE001 - keep failures inside the MCP result envelope
        return {"content": [{"type": "text", "text": f"Tool failed: {exc}"}], "isError": True}

    return {
        "content": [{"type": "text", "text": json.dumps(_jsonable(result), ensure_ascii=False)}],
        "isError": False,
    }
