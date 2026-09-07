"""Shared pytest fixtures."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.main import app
from tests.fakes import OTHER_USER_ID, USER_ID, FakePBClient


@pytest.fixture
def pb() -> FakePBClient:
    return FakePBClient()


@pytest.fixture
def current_user(pb: FakePBClient) -> AuthenticatedUser:
    return AuthenticatedUser(token="fake-jwt", user_id=USER_ID, client=pb)


@pytest.fixture
def seeded_user():
    """Return a small standard ledger for the current user."""
    return {
        "checking": "loc-checking",
        "salary": "loc-salary",
        "shops": "loc-shops",
        "available": "bud-available",
        "food": "bud-food",
    }


@pytest.fixture
def seeded_pb(pb: FakePBClient, seeded_user: dict[str, str]) -> FakePBClient:
    """Seed the standard internal/income/expense locations and budgets."""
    locations = [
        {"id": seeded_user["checking"], "user": USER_ID, "name": "Checking", "type": "internal", "is_active": True},
        {"id": seeded_user["salary"], "user": USER_ID, "name": "Salary", "type": "income", "is_active": True},
        {"id": seeded_user["shops"], "user": USER_ID, "name": "Shops", "type": "expense", "is_active": True},
        # A record belonging to a different tenant must never surface.
        {"id": "loc-foreign", "user": OTHER_USER_ID, "name": "Other Bank", "type": "internal", "is_active": True},
    ]
    budgets = [
        {"id": seeded_user["available"], "user": USER_ID, "name": "Available", "parent": None},
        {"id": seeded_user["food"], "user": USER_ID, "name": "Food", "parent": None},
        {"id": "bud-foreign", "user": OTHER_USER_ID, "name": "Foreign Budget", "parent": None},
    ]
    for record in locations:
        pb.seed("locations", **record)
    for record in budgets:
        pb.seed("budgets", **record)
    return pb


@pytest.fixture
def api_client(pb: FakePBClient) -> TestClient:
    """TestClient whose authenticated-user dependency resolves to the fake PB."""

    def override_dependency() -> AuthenticatedUser:
        return AuthenticatedUser(token="fake-jwt", user_id=USER_ID, client=pb)

    app.dependency_overrides[resolve_current_user] = override_dependency
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()
