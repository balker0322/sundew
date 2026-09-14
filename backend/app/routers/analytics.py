"""
Analytics endpoints: the Option-1 visible slot view of the ledger.

Money lives at ``(location, budget)`` slots. The summary reports only slots
whose location is an ``internal`` account; every other peso is surfaced as an
off-books cell so nothing disappears. Budgets are always included. Income/
expense stay type-based (income-source / expense-sink), attributed to top-level
budgets, and flows through ``system`` nodes are neither income nor expense.
"""
from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends, Query

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.domain import VisibleLedgerReport
from app.models.schemas import (
    AnalyticsBalancesResponse,
    AnalyticsOverviewResponse,
    BudgetTotalRead,
    CashFlowBucketRead,
    CashFlowResponse,
    CashFlowSeriesResponse,
    HoldingRead,
    HoldingsResponse,
    LedgerCellRead,
    NetWorthPointRead,
    NetWorthSeriesResponse,
    format_money,
    format_price,
    format_quantity,
)
from app.services.calculation import (
    compute_cash_flow,
    compute_cashflow_series,
    compute_location_balances,
    compute_savings_rate,
    compute_valued_networth_series,
    compute_visible_ledger,
)
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _require_service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    """FastAPI dependency producing a request-scoped ledger service."""
    return LedgerService(client=user.client, user_id=user.user_id)


def _load_visible(service: LedgerService) -> tuple[VisibleLedgerReport, dict]:
    """Fetch the user's full ledger and derive the visible slot report + cash flow."""
    locations = service.load_locations()
    budgets = service.load_budgets()
    book = service.price_book()
    # Stock views (cells/balances) value at the latest price; flows (income &
    # expense) value each movement at its transaction-date price.
    stock = service.load_valued_transactions(book, latest=True)
    flows = service.load_valued_transactions(book)

    visible = compute_visible_ledger(transactions=stock, locations=locations, budgets=budgets)
    cash_flow = compute_cash_flow(
        transactions=flows,
        locations={location.id: location for location in locations},
        budgets={budget.id: budget for budget in budgets},
    )
    balances = compute_location_balances(transactions=stock, locations=locations)
    return visible, {
        "cash_flow": cash_flow,
        "transaction_count": len(service.load_transactions()),
        "net_worth": balances.net_worth,
        "available": balances.available,
        "assets": balances.assets,
        "liabilities": balances.liabilities,
    }


def _to_cell_read(cell) -> LedgerCellRead:
    return LedgerCellRead(
        location_id=cell.location.id,
        location_name=cell.location.name,
        location_type=cell.location.location_type,
        budget_id=cell.budget.id,
        budget_name=cell.budget.name,
        amount=format_money(cell.amount),
        tracked=cell.tracked,
    )


def _sorted_cells(cells: list) -> list[LedgerCellRead]:
    priority = {"internal": 0, "income": 1, "expense": 2, "system": 3}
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


def _holding_reads(service: LedgerService) -> HoldingsResponse:
    report = service.holdings()
    return HoldingsResponse(
        base_currency=service.get_base_currency(),
        net_worth=format_money(report.net_worth),
        available=format_money(report.available),
        assets=format_money(report.assets),
        liabilities=format_money(report.liabilities),
        holdings=[
            HoldingRead(
                location_id=holding.location.id,
                location_name=holding.location.name,
                location_type=holding.location.location_type,
                liquid=holding.location.liquid,
                commodity_id=holding.commodity_id,
                symbol=holding.symbol,
                quantity=format_quantity(holding.quantity),
                price=None if holding.price is None else format_price(holding.price),
                value=None if holding.value is None else format_money(holding.value),
            )
            for holding in report.holdings
        ],
    )


@router.get(
    "/holdings",
    response_model=HoldingsResponse,
    summary="Per-location commodity holdings valued in the base currency",
)
def holdings(service: LedgerService = Depends(_require_service)) -> HoldingsResponse:
    return _holding_reads(service)


@router.get(
    "/overview",
    response_model=AnalyticsOverviewResponse,
    summary="Combined Option-1 payload for the dashboard overview",
)
def overview(service: LedgerService = Depends(_require_service)) -> AnalyticsOverviewResponse:
    visible, meta = _load_visible(service)
    report = meta["cash_flow"]
    holdings = service.holdings()
    return AnalyticsOverviewResponse(
        transaction_count=meta["transaction_count"],
        tracked_total=format_money(visible.tracked_total),
        hidden_total=format_money(visible.hidden_total),
        books_balanced=visible.books_balanced,
        total_income=format_money(report.total_income),
        total_expense=format_money(report.total_expense),
        net_worth=format_money(holdings.net_worth),
        available=format_money(holdings.available),
        illiquid=format_money(holdings.net_worth - holdings.available),
        assets=format_money(holdings.assets),
        liabilities=format_money(holdings.liabilities),
        net=format_money(report.total_income - report.total_expense),
        savings_rate=format_money(compute_savings_rate(report.total_income, report.total_expense)),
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


@router.get(
    "/cashflow/series",
    response_model=CashFlowSeriesResponse,
    summary="Month-by-month income vs expense over the visible economy",
)
def cashflow_series(
    months: int | None = Query(default=None, ge=1, le=600, description="Limit to the trailing N months"),
    service: LedgerService = Depends(_require_service),
) -> CashFlowSeriesResponse:
    transactions = service.load_valued_transactions(service.price_book())
    locations = service.load_locations()
    report = compute_cashflow_series(transactions=transactions, locations=locations)
    buckets = report.buckets[-months:] if months else report.buckets
    return CashFlowSeriesResponse(
        buckets=[
            CashFlowBucketRead(
                period=bucket.period,
                income=format_money(bucket.income),
                expense=format_money(bucket.expense),
                net=format_money(bucket.net),
            )
            for bucket in buckets
        ]
    )


@router.get(
    "/networth/series",
    response_model=NetWorthSeriesResponse,
    summary="Running net worth (internal balances) by month end",
)
def networth_series(
    months: int | None = Query(default=None, ge=1, le=600, description="Limit to the trailing N months"),
    service: LedgerService = Depends(_require_service),
) -> NetWorthSeriesResponse:
    postings = service.load_postings()
    locations = service.load_locations()
    report = compute_valued_networth_series(
        postings=postings, locations=locations, price_book=service.price_book()
    )
    points = report.points[-months:] if months else report.points
    return NetWorthSeriesResponse(
        points=[
            NetWorthPointRead(
                period=point.period,
                net_worth=format_money(point.net_worth),
                assets=format_money(point.assets),
                liabilities=format_money(point.liabilities),
                available=format_money(point.available),
                illiquid=format_money(point.illiquid),
            )
            for point in points
        ]
    )
