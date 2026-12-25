"""
MCP (Model Context Protocol) management API and remote transport endpoint.

Management (``/api/v1/mcp-endpoints``) requires a real PocketBase JWT and lets
an account create/label/delete endpoints and toggle write access. Each endpoint
is addressed at ``/api/v1/mcp/<slug>``; the random slug is the only credential
an external MCP client needs. The transport speaks JSON-RPC 2.0 over HTTP
(Streamable HTTP style): tools are advertised by ``tools/list`` and invoked via
``tools/call``, with write tools hidden and rejected unless the endpoint has
write access enabled.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import JSONResponse

from app.core.pb_client import AuthenticatedUser, resolve_jwt_user
from app.models.schemas import (
    McpEndpointCreate,
    McpEndpointRead,
    McpEndpointUpdate,
)
from app.services.mcp_service import (
    McpEndpointService,
    ResolvedMcpEndpoint,
    resolve_mcp_endpoint,
    resolve_public_base,
)
from app.services.mcp_tools import McpToolNotFound, call_tool, tools_for_mode
from app.services.pb_service import LedgerService

# Protocol versions this server can speak. The latest is advertised when the
# client asks for something unknown.
SUPPORTED_PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0]
SERVER_NAME = "sundew"
SERVER_VERSION = "0.1.0"

management_router = APIRouter(prefix="/mcp-endpoints", tags=["mcp"])
router = APIRouter(prefix="/mcp", tags=["mcp"])


# --------------------------------------------------------------------------- #
# Endpoint management (JWT authenticated)
# --------------------------------------------------------------------------- #
def _endpoint_service(
    request: Request, user: AuthenticatedUser = Depends(resolve_jwt_user)
) -> McpEndpointService:
    base_url = resolve_public_base(str(request.base_url), user)
    return McpEndpointService(client=user.client, user_id=user.user_id, base_url=base_url)


@management_router.get("", response_model=list[McpEndpointRead], summary="List MCP endpoints")
def list_mcp_endpoints(
    service: McpEndpointService = Depends(_endpoint_service),
) -> list[McpEndpointRead]:
    return service.list_endpoints()


@management_router.post(
    "",
    response_model=McpEndpointRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a read-only MCP endpoint and return its full URL",
)
def create_mcp_endpoint(
    payload: McpEndpointCreate,
    service: McpEndpointService = Depends(_endpoint_service),
) -> McpEndpointRead:
    return service.create_endpoint(payload.label.strip(), allow_write=payload.allow_write)


@management_router.patch(
    "/{endpoint_id}",
    response_model=McpEndpointRead,
    summary="Update an MCP endpoint's label or write access",
)
def update_mcp_endpoint(
    endpoint_id: str,
    payload: McpEndpointUpdate,
    service: McpEndpointService = Depends(_endpoint_service),
) -> McpEndpointRead:
    label = payload.label.strip() if payload.label is not None else None
    return service.update_endpoint(endpoint_id, label=label, allow_write=payload.allow_write)


@management_router.delete(
    "/{endpoint_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke an MCP endpoint",
)
def delete_mcp_endpoint(
    endpoint_id: str,
    service: McpEndpointService = Depends(_endpoint_service),
) -> Response:
    service.delete_endpoint(endpoint_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --------------------------------------------------------------------------- #
# MCP transport (slug authenticated)
# --------------------------------------------------------------------------- #
def _error_response(
    request_id: Any, code: int, message: str, *, http_status: int = 200
) -> JSONResponse:
    return JSONResponse(
        status_code=http_status,
        content={
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": code, "message": message},
        },
    )


def _tool_entries(allow_write: bool) -> list[dict[str, Any]]:
    return [
        {
            "name": tool.name,
            "description": tool.description,
            "inputSchema": tool.input_schema,
        }
        for tool in tools_for_mode(allow_write)
    ]


def _handle_message(message: Any, endpoint: ResolvedMcpEndpoint) -> dict[str, Any] | None:
    """Handle one JSON-RPC message; ``None`` means no response (notification)."""
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0" or not isinstance(
        message.get("method"), str
    ):
        return {
            "jsonrpc": "2.0",
            "id": message.get("id") if isinstance(message, dict) else None,
            "error": {"code": -32600, "message": "Invalid Request"},
        }

    method = message["method"]
    has_id = "id" in message
    request_id = message.get("id")
    params = message.get("params")
    if params is not None and not isinstance(params, dict):
        if not has_id:
            return None
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "error": {"code": -32602, "message": "Invalid params"},
        }

    # Notifications (e.g. notifications/initialized) never get a response.
    if not has_id or method.startswith("notifications/"):
        return None

    if method == "initialize":
        requested = (params or {}).get("protocolVersion")
        version = requested if requested in SUPPORTED_PROTOCOL_VERSIONS else LATEST_PROTOCOL_VERSION
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {
                "protocolVersion": version,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
                "instructions": (
                    "Sundew personal finance ledger. Use the read tools to inspect balances, "
                    "holdings, budgets, locations and entries. This endpoint is "
                    + ("read-only unless write access is enabled." if not endpoint.allow_write else "write-enabled: mutating tools change the ledger.")
                ),
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": request_id, "result": {}}

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {"tools": _tool_entries(endpoint.allow_write)},
        }

    if method == "tools/call":
        tool_name = (params or {}).get("name")
        if not isinstance(tool_name, str) or not tool_name:
            return {
                "jsonrpc": "2.0",
                "id": request_id,
                "error": {"code": -32602, "message": "Missing tool name"},
            }
        service = LedgerService(client=endpoint.user.client, user_id=endpoint.user.user_id)
        try:
            result = call_tool(
                service,
                tool_name,
                (params or {}).get("arguments"),
                allow_write=endpoint.allow_write,
            )
        except McpToolNotFound:
            mode = "write-enabled" if endpoint.allow_write else "read-only"
            return {
                "jsonrpc": "2.0",
                "id": request_id,
                "error": {
                    "code": -32602,
                    "message": f"Unknown or unavailable tool '{tool_name}' on this {mode} MCP endpoint",
                },
            }
        except Exception as exc:  # noqa: BLE001 - defensive: keep JSON-RPC channel alive
            return {
                "jsonrpc": "2.0",
                "id": request_id,
                "error": {"code": -32603, "message": f"Internal error: {exc}"},
            }
        return {"jsonrpc": "2.0", "id": request_id, "result": result}

    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


@router.post("/{slug}", summary="Remote MCP endpoint (JSON-RPC over HTTP)")
async def mcp_transport(
    slug: str,
    request: Request,
    endpoint: ResolvedMcpEndpoint = Depends(resolve_mcp_endpoint),
) -> Response:
    try:
        payload = await request.json()
    except ValueError:
        return _error_response(None, -32700, "Parse error", http_status=400)

    if isinstance(payload, list):
        if not payload:
            return _error_response(None, -32600, "Invalid Request", http_status=400)
        responses = []
        for message in payload:
            response = _handle_message(message, endpoint)
            if response is not None:
                responses.append(response)
        if not responses:
            return Response(status_code=status.HTTP_202_ACCEPTED)
        return JSONResponse(status_code=200, content=responses)

    if not isinstance(payload, dict):
        return _error_response(None, -32600, "Invalid Request", http_status=400)

    response = _handle_message(payload, endpoint)
    if response is None:
        return Response(status_code=status.HTTP_202_ACCEPTED)
    return JSONResponse(status_code=200, content=response)


__all__ = ["management_router", "router"]
