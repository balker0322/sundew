"""
Analytics endpoints: the Option-1 visible slot view of the ledger.

Money lives at ``(location, budget)`` slots. The summary reports only slots
whose location is an active internal account and whose budget tree is active;
every other peso is surfaced as an off-books cell so nothing disappears.
Income/expense stay type-based (income-source / expense-sink), attributed to
top-level budgets, and flows through hidden nodes are excluded.
"""
from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.domain import VisibleLedgerReport
from app.models.schemas import (
    AnalyticsBalancesResponse,
    AnalyticsOverviewResponse,
    BudgetTotalRead,
    CashFlowResponse,
    LedgerCellRead,
    format_money,
)
from app.services.calculation import compute_cash_flow, compute_visible_ledger
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _require_service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    """FastAPI dependency producing a request-scoped ledger service."""
    return LedgerService(client=user.client, user_id=user.user_id)


def _load_visible(service: LedgerService) -> tuple[VisibleLedgerReport, dict]:
    """Fetch the user's full ledger and derive the visible slot report + cash flow."""
    locations = service.load_locations()
    budgets = service.load_budgets()
    transactions = service.load_transactions()

    visible = compute_visible_ledger(transactions=transactions, locations=locations, budgets=budgets)
    cash_flow = compute_cash_flow(
        transactions=transactions,
        locations={location.id: location for location in locations},
        budgets={budget.id: budget for budget in budgets},
    )
    return visible, {"cash_flow": cash_flow, "transaction_count": len(transactions)}


def _to_cell_read(cell) -> LedgerCellRead:
    return LedgerCellRead(
        location_id=cell.location.id,
        location_name=cell.location.name,
        location_type=cell.location.location_type,
        location_active=cell.location.is_active,
        budget_id=cell.budget.id,
        budget_name=cell.budget.name,
        amount=format_money(cell.amount),
        tracked=cell.tracked,
    )


def _sorted_cells(cells: list) -> list[LedgerCellRead]:
    priority = {"internal": 0, "income": 1, "expense": 2}
    return [
        _to_cell_read(cell)
        for cell in sorted(
            cells,
            key=lambda cell: (priority.get(cell.location.location_type.value, 9), cell.location.name, cell.budget.name),
        )
    ]


def _tracked_budget_totals(cells: list) -> list[BudgetTotalRead]:
    """Column totals for the tracked region: money per active top-level budget."""
    totals: dict[str, Decimal] = {}
    names: dict[str, str] = {}
    for cell in cells:
        if not cell.tracked:
            continue
        totals[cell.budget.id] = totals.get(cell.budget.id, Decimal("0.00")) + cell.amount
        names[cell.budget.id] = cell.budget.name
    return [
        BudgetTotalRead(id=budget_id, name=names[budget_id], total=format_money(total))
        for budget_id, total in sorted(totals.items(), key=lambda item: item[1], reverse=True)
    ]


@router.get(
    "/balances",
    response_model=AnalyticsBalancesResponse,
    summary="Visible ledger: tracked/off-books slot cells and top-level budget totals",
)
def balances(service: LedgerService = Depends(_require_service)) -> AnalyticsBalancesResponse:
    visible, _ = _load_visible(service)
    return AnalyticsBalancesResponse(
        tracked_total=format_money(visible.tracked_total),
        hidden_total=format_money(visible.hidden_total),
        books_balanced=visible.books_balanced,
        cells=_sorted_cells(visible.cells),
        budgets=_tracked_budget_totals(visible.cells),
    )


@router.get("/cashflow", response_model=CashFlowResponse, summary="Cash flowing in and out of the internal economy")
def cashflow(service: LedgerService = Depends(_require_service)) -> CashFlowResponse:
    _, meta = _load_visible(service)
    report = meta["cash_flow"]
    return CashFlowResponse(
        total_income=format_money(report.total_income),
        total_expense=format_money(report.total_expense),
        income_by_budget=[
            BudgetTotalRead(id=entry.budget.id, name=entry.budget.name, total=format_money(entry.total))
            for entry in report.income_by_budget
        ],
        expense_by_budget=[
            BudgetTotalRead(id=entry.budget.id, name=entry.budget.name, total=format_money(entry.total))
            for entry in report.expense_by_budget
        ],
    )


@router.get(
    "/overview",
    response_model=AnalyticsOverviewResponse,
    summary="Combined Option-1 payload for the dashboard overview",
)
def overview(service: LedgerService = Depends(_require_service)) -> AnalyticsOverviewResponse:
    visible, meta = _load_visible(service)
    report = meta["cash_flow"]
    return AnalyticsOverviewResponse(
        transaction_count=meta["transaction_count"],
        tracked_total=format_money(visible.tracked_total),
        hidden_total=format_money(visible.hidden_total),
        books_balanced=visible.books_balanced,
        total_income=format_money(report.total_income),
        total_expense=format_money(report.total_expense),
        cells=_sorted_cells(visible.cells),
        budgets=_tracked_budget_totals(visible.cells),
        income_by_budget=[
            BudgetTotalRead(id=entry.budget.id, name=entry.budget.name, total=format_money(entry.total))
            for entry in report.income_by_budget
        ],
        expense_by_budget=[
            BudgetTotalRead(id=entry.budget.id, name=entry.budget.name, total=format_money(entry.total))
            for entry in report.expense_by_budget
        ],
    )
