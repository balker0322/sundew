"""CRUD endpoints for the ``budgets`` categorisation nodes."""
from __future__ import annotations

from fastapi import APIRouter, Depends, status

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import BudgetCreate, BudgetRead, BudgetUpdate
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/budgets", tags=["budgets"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[BudgetRead], summary="List budgets owned by the current user")
def list_budgets(service: LedgerService = Depends(_service)) -> list[BudgetRead]:
    return service.list_budgets()


@router.post("", response_model=BudgetRead, status_code=status.HTTP_201_CREATED, summary="Create a budget")
def create_budget(payload: BudgetCreate, service: LedgerService = Depends(_service)) -> BudgetRead:
    return service.create_budget(payload)


@router.get("/{budget_id}", response_model=BudgetRead, summary="Fetch a single budget")
def get_budget(budget_id: str, service: LedgerService = Depends(_service)) -> BudgetRead:
    return service.get_budget(budget_id)


@router.patch("/{budget_id}", response_model=BudgetRead, summary="Update a budget")
def update_budget(
    budget_id: str, payload: BudgetUpdate, service: LedgerService = Depends(_service)
) -> BudgetRead:
    return service.update_budget(budget_id, payload)


@router.delete("/{budget_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a budget")
def delete_budget(budget_id: str, service: LedgerService = Depends(_service)) -> None:
    service.delete_budget(budget_id)
