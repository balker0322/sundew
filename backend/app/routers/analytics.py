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
    AnalyticsDashboardResponse,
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
    # expense) value each movement at its movement-date price.
    stock = service.load_valued_movements(book, latest=True)
    flows = service.load_valued_movements(book)

    visible = compute_visible_ledger(movements=stock, locations=locations, budgets=budgets)
    cash_flow = compute_cash_flow(
        movements=flows,
        locations={location.id: location for location in locations},
        budgets={budget.id: budget for budget in budgets},
    )
    balances = compute_location_balances(movements=stock, locations=locations)
    return visible, {
        "cash_flow": cash_flow,
        "entry_count": service.movement_count(),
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


def _overview_response(service: LedgerService) -> AnalyticsOverviewResponse:
    visible, meta = _load_visible(service)
    report = meta["cash_flow"]
    holdings = service.holdings()
    return AnalyticsOverviewResponse(
        entry_count=meta["entry_count"],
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


def _cashflow_series_response(service: LedgerService, months: int | None = None) -> CashFlowSeriesResponse:
    movements = service.load_valued_movements(service.price_book())
    locations = service.load_locations()
    report = compute_cashflow_series(movements=movements, locations=locations)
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


def _networth_series_response(service: LedgerService, months: int | None = None) -> NetWorthSeriesResponse:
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


@router.get(
    "/overview",
    response_model=AnalyticsOverviewResponse,
    summary="Combined Option-1 payload for the dashboard overview",
)
def overview(service: LedgerService = Depends(_require_service)) -> AnalyticsOverviewResponse:
    return _overview_response(service)


@router.get(
    "/dashboard",
    response_model=AnalyticsDashboardResponse,
    summary="All report data for the dashboard in a single request",
)
def dashboard(service: LedgerService = Depends(_require_service)) -> AnalyticsDashboardResponse:
    """Read the ledger once for every chart/report widget on a page.

    The frontend previously fired overview, both series, entries, locations and
    budgets as separate requests, each rescanning PocketBase. Sharing one
    request-scoped service lets every payload reuse the same fetched records
    and price book.
    """
    return AnalyticsDashboardResponse(
        overview=_overview_response(service),
        cashflow_series=_cashflow_series_response(service),
        networth_series=_networth_series_response(service),
        entries=service.list_entries(),
        locations=service.list_locations(),
        budgets=service.list_budgets(),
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
    return _cashflow_series_response(service, months)


@router.get(
    "/networth/series",
    response_model=NetWorthSeriesResponse,
    summary="Running net worth (internal balances) by month end",
)
def networth_series(
    months: int | None = Query(default=None, ge=1, le=600, description="Limit to the trailing N months"),
    service: LedgerService = Depends(_require_service),
) -> NetWorthSeriesResponse:
    return _networth_series_response(service, months)
