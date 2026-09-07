"""
Analytics endpoints: dynamic balance & cash-flow calculations.

All money math runs in FastAPI via ``services/calculation.py``; results are
delivered as pre-computed payloads so the browser never re-derives balances.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.domain import (
    AnalyticsSnapshot,
    CashFlowReport,
    LocationBalancesReport,
    LocationType,
)
from app.models.schemas import (
    AnalyticsOverviewResponse,
    BudgetTotalRead,
    CashFlowResponse,
    LocationBalanceRead,
    LocationBalancesResponse,
    format_money,
)
from app.services.calculation import compute_cash_flow, compute_location_balances
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _require_service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    """FastAPI dependency producing a request-scoped ledger service."""
    return LedgerService(client=user.client, user_id=user.user_id)


def _load_snapshot(service: LedgerService) -> AnalyticsSnapshot:
    """Fetch the user's full ledger and derive the analytics snapshot."""
    locations = service.load_locations()
    budgets = service.load_budgets()
    transactions = service.load_transactions()

    internal_locations = [location for location in locations if location.location_type == LocationType.INTERNAL]
    balances = compute_location_balances(transactions=transactions, locations=internal_locations)
    cash_flow = compute_cash_flow(
        transactions=transactions,
        locations={location.id: location for location in locations},
        budgets={budget.id: budget for budget in budgets},
    )
    return AnalyticsSnapshot(location_balances=balances, cash_flow=cash_flow)


def _to_balance_reads(report: LocationBalancesReport) -> list[LocationBalanceRead]:
    ordered = sorted(report.location_balances, key=lambda item: item.balance, reverse=True)
    return [
        LocationBalanceRead(
            id=entry.location.id,
            name=entry.location.name,
            type=entry.location.location_type,
            is_active=entry.location.is_active,
            balance=format_money(entry.balance),
        )
        for entry in ordered
    ]


def _to_budget_reads(entries: list) -> list[BudgetTotalRead]:
    return [
        BudgetTotalRead(id=entry.budget.id, name=entry.budget.name, total=format_money(entry.total))
        for entry in entries
    ]


@router.get(
    "/balances",
    response_model=LocationBalancesResponse,
    summary="Real-time net balance per internal location plus net worth",
)
def balances(service: LedgerService = Depends(_require_service)) -> LocationBalancesResponse:
    snapshot = _load_snapshot(service)
    return LocationBalancesResponse(
        net_worth=format_money(snapshot.location_balances.net_worth),
        location_balances=_to_balance_reads(snapshot.location_balances),
    )


@router.get("/cashflow", response_model=CashFlowResponse, summary="Cash flowing in and out of the internal economy")
def cashflow(service: LedgerService = Depends(_require_service)) -> CashFlowResponse:
    report: CashFlowReport = _load_snapshot(service).cash_flow
    return CashFlowResponse(
        total_income=format_money(report.total_income),
        total_expense=format_money(report.total_expense),
        income_by_budget=_to_budget_reads(report.income_by_budget),
        expense_by_budget=_to_budget_reads(report.expense_by_budget),
    )


@router.get(
    "/overview",
    response_model=AnalyticsOverviewResponse,
    summary="Combined analytics payload for the dashboard overview",
)
def overview(service: LedgerService = Depends(_require_service)) -> AnalyticsOverviewResponse:
    snapshot = _load_snapshot(service)
    transaction_count = len(service.load_transactions())
    return AnalyticsOverviewResponse(
        transaction_count=transaction_count,
        net_worth=format_money(snapshot.location_balances.net_worth),
        total_income=format_money(snapshot.cash_flow.total_income),
        total_expense=format_money(snapshot.cash_flow.total_expense),
        location_balances=_to_balance_reads(snapshot.location_balances),
        income_by_budget=_to_budget_reads(snapshot.cash_flow.income_by_budget),
        expense_by_budget=_to_budget_reads(snapshot.cash_flow.expense_by_budget),
    )
