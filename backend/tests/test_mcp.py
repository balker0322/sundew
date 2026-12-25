"""Tests for remote MCP endpoints (management, slug auth, read-only/write tools)."""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from app.core.pb_client import AuthenticatedUser, resolve_current_user, resolve_jwt_user
from app.main import app
from app.services.mcp_service import (
    McpEndpointService,
    generate_mcp_slug,
    is_valid_mcp_slug,
)
from tests.fakes import OTHER_USER_ID, USER_ID, FakePBClient, pb_error, seed_transaction

VALID_SLUG = "a" * 32
WRITE_SLUG = "b" * 32
FOREIGN_SLUG = "c" * 32


# --------------------------------------------------------------------------- #
# Slugs + service layer
# --------------------------------------------------------------------------- #
def test_mcp_slug_is_random_and_url_safe() -> None:
    first = generate_mcp_slug()
    second = generate_mcp_slug()
    assert first != second
    assert is_valid_mcp_slug(first)
    assert is_valid_mcp_slug(second)
    assert not is_valid_mcp_slug("short")
    assert not is_valid_mcp_slug('bad"quote' + "a" * 20)


def test_endpoint_service_defaults_to_read_only_and_returns_full_url(pb: FakePBClient) -> None:
    service = McpEndpointService(client=pb, user_id=USER_ID, base_url="https://finance.example.com/sundew")

    created = service.create_endpoint("Claude")
    assert created.allow_write is False
    assert created.label == "Claude"
    assert created.slug and is_valid_mcp_slug(created.slug)
    assert created.url == f"https://finance.example.com/sundew/api/v1/mcp/{created.slug}"

    listed = service.list_endpoints()
    assert [entry.id for entry in listed] == [created.id]

    updated = service.update_endpoint(created.id, allow_write=True)
    assert updated.allow_write is True
    assert updated.slug == created.slug

    service.delete_endpoint(created.id)
    assert service.list_endpoints() == []


def test_endpoint_service_cannot_touch_foreign_endpoints(pb: FakePBClient) -> None:
    foreign = pb.seed(
        "mcp_endpoints",
        id="mcp-foreign",
        user=OTHER_USER_ID,
        label="theirs",
        slug=FOREIGN_SLUG,
        allow_write=True,
    )
    service = McpEndpointService(client=pb, user_id=USER_ID, base_url="https://x.example")
    assert service.list_endpoints() == []
    with pytest.raises(Exception) as update_exc:
        service.update_endpoint(foreign["id"], allow_write=True)
    assert getattr(update_exc.value, "status_code", None) == 404
    with pytest.raises(Exception) as delete_exc:
        service.delete_endpoint(foreign["id"])
    assert getattr(delete_exc.value, "status_code", None) == 404


# --------------------------------------------------------------------------- #
# Management API
# --------------------------------------------------------------------------- #
@pytest.fixture
def jwt_client(pb: FakePBClient, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    def override_dependency() -> AuthenticatedUser:
        return AuthenticatedUser(token="fake-jwt", user_id=USER_ID, client=pb)

    monkeypatch.setattr("app.core.pb_client.build_superuser_client", lambda: pb)
    app.dependency_overrides[resolve_jwt_user] = override_dependency
    app.dependency_overrides[resolve_current_user] = override_dependency
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def test_mcp_endpoints_api_lifecycle(jwt_client: TestClient, pb: FakePBClient) -> None:
    pb.seed(
        "app_config",
        id="sundewconfig001",
        admin=USER_ID,
        public_url="https://finance.example.com/sundew",
        variables={},
    )

    created = jwt_client.post("/api/v1/mcp-endpoints", json={"label": "Claude"})
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["label"] == "Claude"
    assert body["allow_write"] is False
    assert body["slug"] in body["url"]
    assert body["url"] == f"https://finance.example.com/sundew/api/v1/mcp/{body['slug']}"

    listed = jwt_client.get("/api/v1/mcp-endpoints")
    assert listed.status_code == 200
    assert [entry["id"] for entry in listed.json()] == [body["id"]]

    enabled = jwt_client.patch(f"/api/v1/mcp-endpoints/{body['id']}", json={"allow_write": True})
    assert enabled.status_code == 200
    assert enabled.json()["allow_write"] is True

    disabled = jwt_client.patch(f"/api/v1/mcp-endpoints/{body['id']}", json={"allow_write": False})
    assert disabled.status_code == 200
    assert disabled.json()["allow_write"] is False

    assert jwt_client.delete(f"/api/v1/mcp-endpoints/{body['id']}").status_code == 204
    assert jwt_client.get("/api/v1/mcp-endpoints").json() == []


def test_mcp_endpoints_api_validates_label_and_auth(jwt_client: TestClient) -> None:
    assert jwt_client.post("/api/v1/mcp-endpoints", json={"label": ""}).status_code == 422

    app.dependency_overrides.clear()
    with TestClient(app) as anonymous:
        assert anonymous.get("/api/v1/mcp-endpoints").status_code == 401
        assert anonymous.post("/api/v1/mcp-endpoints", json={"label": "x"}).status_code == 401


def test_mcp_endpoint_url_falls_back_to_request_origin(jwt_client: TestClient) -> None:
    created = jwt_client.post("/api/v1/mcp-endpoints", json={"label": "local"})
    assert created.status_code == 201
    body = created.json()
    assert body["url"] == f"http://testserver/api/v1/mcp/{body['slug']}"


# --------------------------------------------------------------------------- #
# MCP transport
# --------------------------------------------------------------------------- #
@pytest.fixture
def mcp_pb(seeded_pb: FakePBClient) -> FakePBClient:
    pb = seeded_pb
    pb.seed(
        "mcp_endpoints",
        id="mcp-read",
        user=USER_ID,
        label="Reader",
        slug=VALID_SLUG,
        allow_write=False,
    )
    pb.seed(
        "mcp_endpoints",
        id="mcp-write",
        user=USER_ID,
        label="Writer",
        slug=WRITE_SLUG,
        allow_write=True,
    )
    pb.seed(
        "mcp_endpoints",
        id="mcp-foreign",
        user=OTHER_USER_ID,
        label="Theirs",
        slug=FOREIGN_SLUG,
        allow_write=True,
    )
    seed_transaction(
        pb,
        "entry-1",
        "100",
        "loc-salary",
        "loc-checking",
        source_budget="bud-available",
        destination_budget="bud-available",
    )
    return pb


@pytest.fixture
def mcp_client(mcp_pb: FakePBClient, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr("app.core.pb_client.build_superuser_client", lambda: mcp_pb)
    with TestClient(app) as client:
        yield client


def _rpc(client: TestClient, slug: str, method: str, params: dict | None = None, request_id: int | None = 1):
    message = {"jsonrpc": "2.0", "method": method}
    if params is not None:
        message["params"] = params
    if request_id is not None:
        message["id"] = request_id
    return client.post(f"/api/v1/mcp/{slug}", json=message)


def _call_tool(client: TestClient, slug: str, name: str, arguments: dict | None = None):
    return _rpc(client, slug, "tools/call", {"name": name, "arguments": arguments or {}})


def _tool_payload(response) -> dict:
    body = response.json()
    assert "result" in body, body
    content = body["result"]["content"]
    return json.loads(content[0]["text"])


def test_mcp_initialize_and_ping(mcp_client: TestClient) -> None:
    response = _rpc(
        mcp_client,
        VALID_SLUG,
        "initialize",
        {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "test", "version": "1.0"},
        },
    )
    assert response.status_code == 200
    result = response.json()["result"]
    assert result["protocolVersion"] == "2025-06-18"
    assert result["capabilities"]["tools"]["listChanged"] is False
    assert result["serverInfo"]["name"] == "sundew"

    unknown_version = _rpc(
        mcp_client,
        VALID_SLUG,
        "initialize",
        {"protocolVersion": "1900-01-01", "capabilities": {}, "clientInfo": {"name": "x", "version": "1"}},
    )
    assert unknown_version.json()["result"]["protocolVersion"] == "2025-06-18"

    ping = _rpc(mcp_client, VALID_SLUG, "ping")
    assert ping.json()["result"] == {}


def test_mcp_notification_returns_202_without_body(mcp_client: TestClient) -> None:
    response = _rpc(mcp_client, VALID_SLUG, "notifications/initialized", request_id=None)
    assert response.status_code == 202
    assert response.content == b""


def test_mcp_tools_list_hides_write_tools_on_read_only_endpoint(mcp_client: TestClient) -> None:
    response = _rpc(mcp_client, VALID_SLUG, "tools/list")
    assert response.status_code == 200
    names = {tool["name"] for tool in response.json()["result"]["tools"]}
    for expected in ("get_overview", "get_balances", "list_locations", "list_entries"):
        assert expected in names
    assert "create_entry" not in names
    assert "delete_entry" not in names

    overview_tool = next(
        tool for tool in response.json()["result"]["tools"] if tool["name"] == "get_overview"
    )
    assert overview_tool["inputSchema"]["type"] == "object"


def test_mcp_tools_list_includes_write_tools_when_enabled(mcp_client: TestClient) -> None:
    response = _rpc(mcp_client, WRITE_SLUG, "tools/list")
    names = {tool["name"] for tool in response.json()["result"]["tools"]}
    for expected in ("create_entry", "update_entry", "delete_entry", "create_location", "create_budget"):
        assert expected in names


def test_mcp_read_only_endpoint_rejects_write_tool_calls(mcp_client: TestClient, mcp_pb: FakePBClient) -> None:
    before = len(mcp_pb.collection("entries").store)
    response = _call_tool(
        mcp_client,
        VALID_SLUG,
        "create_entry",
        {
            "transaction_date": "2026-01-20",
            "source_location": "loc-salary",
            "source_budget": "bud-available",
            "destination_location": "loc-checking",
            "destination_budget": "bud-available",
            "source_amount": "25",
            "destination_amount": "25",
        },
    )
    assert response.status_code == 200
    error = response.json()["error"]
    assert error["code"] == -32602
    assert "read-only" in error["message"]
    assert len(mcp_pb.collection("entries").store) == before


def test_mcp_tool_call_reads_ledger_overview(mcp_client: TestClient, mcp_pb: FakePBClient) -> None:
    response = _call_tool(mcp_client, VALID_SLUG, "get_overview")
    assert response.status_code == 200
    result = response.json()["result"]
    assert result["isError"] is False
    overview = json.loads(result["content"][0]["text"])
    assert overview["total_income"] == "100.00"
    assert overview["tracked_total"] == "100.00"
    assert overview["books_balanced"] is True

    endpoint = mcp_pb.collection("mcp_endpoints").get_one("mcp-read")
    assert endpoint.get("last_used_at") is not None


def test_mcp_tool_call_list_entries_respects_limit(mcp_client: TestClient) -> None:
    response = _call_tool(mcp_client, VALID_SLUG, "list_entries", {"limit": 1})
    entries = _tool_payload(response)
    assert len(entries) == 1
    assert entries[0]["id"] == "entry-1"


def test_mcp_tool_call_write_creates_entry_when_enabled(mcp_client: TestClient, mcp_pb: FakePBClient) -> None:
    before = len(mcp_pb.collection("entries").store)
    response = _call_tool(
        mcp_client,
        WRITE_SLUG,
        "create_entry",
        {
            "transaction_date": "2026-01-20",
            "source_location": "loc-salary",
            "source_budget": "bud-available",
            "destination_location": "loc-checking",
            "destination_budget": "bud-food",
            "source_amount": "25",
            "destination_amount": "25",
            "description": "MCP coffee budget",
        },
    )
    assert response.status_code == 200
    result = response.json()["result"]
    assert result["isError"] is False, result
    created = json.loads(result["content"][0]["text"])
    assert created["source_location"] == "loc-salary"
    assert created["destination_budget"] == "bud-food"
    assert created["description"] == "MCP coffee budget"
    assert len(mcp_pb.collection("entries").store) == before + 1


def test_mcp_tool_call_invalid_arguments_return_tool_error(mcp_client: TestClient) -> None:
    response = _call_tool(mcp_client, VALID_SLUG, "list_entries", {"limit": 0})
    assert response.status_code == 200
    result = response.json()["result"]
    assert result["isError"] is True
    assert "limit" in result["content"][0]["text"]


def test_mcp_unknown_slug_and_invalid_slug_are_404(mcp_client: TestClient) -> None:
    assert _rpc(mcp_client, "d" * 32, "tools/list").status_code == 404
    assert _rpc(mcp_client, "short", "tools/list").status_code == 404


def test_mcp_foreign_endpoint_scopes_queries_to_its_owner(mcp_client: TestClient) -> None:
    # The foreign endpoint belongs to OTHER_USER_ID and must only see that
    # account's records, never USER_ID's seeded checking/salary/shops nodes.
    response = _call_tool(mcp_client, FOREIGN_SLUG, "list_locations")
    assert response.status_code == 200
    assert [location["id"] for location in _tool_payload(response)] == ["loc-foreign"]


def test_mcp_unknown_method_and_invalid_json(mcp_client: TestClient) -> None:
    missing = _rpc(mcp_client, VALID_SLUG, "resources/list")
    assert missing.json()["error"]["code"] == -32601

    bad_json = mcp_client.post(
        f"/api/v1/mcp/{VALID_SLUG}",
        content="{not json",
        headers={"Content-Type": "application/json"},
    )
    assert bad_json.status_code == 400
    assert bad_json.json()["error"]["code"] == -32700


def test_mcp_batch_request(mcp_client: TestClient) -> None:
    response = mcp_client.post(
        f"/api/v1/mcp/{VALID_SLUG}",
        json=[
            {"jsonrpc": "2.0", "id": 1, "method": "ping"},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
        ],
    )
    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["id"] == 1
    assert body[0]["result"] == {}


def test_mcp_missing_collection_is_actionable_503(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class MissingCollectionClient:
        def collection(self, _name: str):
            raise pb_error(404, "Missing collection context.")

    monkeypatch.setattr("app.core.pb_client.build_superuser_client", lambda: MissingCollectionClient())
    with TestClient(app) as client:
        response = client.post(f"/api/v1/mcp/{VALID_SLUG}", json={"jsonrpc": "2.0", "id": 1, "method": "ping"})
    assert response.status_code == 503
    assert "bootstrap" in response.json()["detail"].lower()
