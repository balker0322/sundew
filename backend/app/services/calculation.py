"""
Pure ledger aggregation services.

All arithmetic is performed with ``Decimal``; the values returned here are the
single source of truth for every balance / cash-flow payload served to the UI.

Two views are produced:

* ``compute_location_balances`` — the classic net-worth view over internal
  locations (kept for base-level checks and low-level tests).
* ``compute_visible_ledger`` — the Option-1 slot view where money lives at
  ``(location, budget)`` slots. A slot is **tracked** when its location is an
  *active internal* account and its budget tree is *active*; everything else is
  **off-books**. By construction ``Σ tracked location cells == Σ tracked budget
  cells == tracked_total``.
"""
from __future__ import annotations

from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")

from app.models.domain import (
    Budget,
    BudgetTotal,
    CashFlowReport,
    LedgerCell,
    LedgerTransaction,
    Location,
    LocationBalance,
    LocationBalancesReport,
    LocationType,
    VisibleLedgerReport,
)

ZERO = Decimal("0.00")


def _quantize(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


# --------------------------------------------------------------------------- #
# Classic net-worth view (internal locations only)
# --------------------------------------------------------------------------- #
def compute_location_balances(
    transactions: list[LedgerTransaction],
    locations: list[Location],
) -> LocationBalancesReport:
    """
    Compute the real-time net balance of every location.

    Rule: money arriving at ``destination_location`` increases its balance,
    money leaving ``source_location`` decreases its balance. Net worth is the
    sum over internal locations only.
    """
    balances: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for tx in transactions:
        balances[tx.source_location_id] -= tx.amount
        balances[tx.destination_location_id] += tx.amount

    location_balances = [
        LocationBalance(location=location, balance=_quantize(balances[location.id])) for location in locations
    ]

    net_worth = _quantize(
        sum(
            (entry.balance for entry in location_balances if entry.location.location_type == LocationType.INTERNAL),
            ZERO,
        )
    )
    return LocationBalancesReport(location_balances=location_balances, net_worth=net_worth)


# --------------------------------------------------------------------------- #
# Active / hierarchy helpers
# --------------------------------------------------------------------------- #
def budget_effective_active(budgets: list[Budget]) -> dict[str, bool]:
    """Map budget id -> effective-active flag.

    A budget is effective-active when it and every ancestor are active, so
    hiding a top-level budget hides its whole sub-tree.
    """
    by_id = {budget.id: budget for budget in budgets}
    resolved: dict[str, bool] = {}

    def active(budget: Budget) -> bool:
        if budget.id in resolved:
            return resolved[budget.id]
        if not budget.is_active:
            resolved[budget.id] = False
            return False
        if budget.parent_id and budget.parent_id != budget.id and budget.parent_id in by_id:
            resolved[budget.id] = active(by_id[budget.parent_id])
        else:
            resolved[budget.id] = True
        return resolved[budget.id]

    for budget in budgets:
        active(budget)
    return resolved


def top_level_of(budgets: list[Budget]) -> dict[str, str]:
    """Map budget id -> its top-level ancestor id (itself when it is a root)."""
    by_id = {budget.id: budget for budget in budgets}
    root_of: dict[str, str] = {}

    def root(budget_id: str) -> str:
        if budget_id in root_of:
            return root_of[budget_id]
        budget = by_id.get(budget_id)
        if budget is None or not budget.parent_id or budget.parent_id == budget_id or budget.parent_id not in by_id:
            root_of[budget_id] = budget_id
            return budget_id
        return root(budget.parent_id)

    for budget in budgets:
        root_of[budget.id] = root(budget.id)
    return root_of


# --------------------------------------------------------------------------- #
# Visible (Option-1) slot view
# --------------------------------------------------------------------------- #
def compute_visible_ledger(
    transactions: list[LedgerTransaction],
    locations: list[Location],
    budgets: list[Budget],
) -> VisibleLedgerReport:
    """
    Aggregate money into (location, top-level budget) cells.

    A cell is ``tracked`` when the location is an active internal account and
    the budget tree is effective-active. Money in any other slot (income /
    expense / inactive nodes or inactive budgets) is returned as an off-books
    cell so no peso ever disappears from the report.
    """
    location_map = {location.id: location for location in locations}
    budget_map = {budget.id: budget for budget in budgets}
    active = budget_effective_active(budgets)
    root_id_of = top_level_of(budgets)

    # Slots: (location_id, budget_id) -> amount.
    slots: dict[tuple[str, str], Decimal] = defaultdict(lambda: ZERO)
    for tx in transactions:
        if tx.source_location_id in location_map and tx.source_budget_id in budget_map:
            slots[(tx.source_location_id, tx.source_budget_id)] -= tx.amount
        if tx.destination_location_id in location_map and tx.destination_budget_id in budget_map:
            slots[(tx.destination_location_id, tx.destination_budget_id)] += tx.amount

    cells: dict[tuple[str, str, bool], Decimal] = defaultdict(lambda: ZERO)
    for (location_id, budget_id), amount in slots.items():
        location = location_map[location_id]
        root_id = root_id_of[budget_id]
        tracked = (
            location.location_type == LocationType.INTERNAL
            and location.is_active
            and active.get(budget_id, False)
        )
        cells[(location_id, root_id, tracked)] += amount

    report_cells: list[LedgerCell] = [
        LedgerCell(
            location=location_map[location_id],
            budget=budget_map[root_id],
            amount=_quantize(amount),
            tracked=tracked,
        )
        for (location_id, root_id, tracked), amount in cells.items()
    ]

    tracked_total = _quantize(sum((cell.amount for cell in report_cells if cell.tracked), ZERO))
    hidden_total = _quantize(sum((cell.amount for cell in report_cells if not cell.tracked), ZERO))

    return VisibleLedgerReport(
        cells=report_cells,
        tracked_total=tracked_total,
        hidden_total=hidden_total,
        books_balanced=tracked_total == -hidden_total,
    )


# --------------------------------------------------------------------------- #
# Cash flow across the tracked economy
# --------------------------------------------------------------------------- #
def _roll_to_roots(
    accumulator: dict[str, Decimal],
    budgets: list[Budget],
    root_id_of: dict[str, str],
    active: dict[str, bool],
) -> list[BudgetTotal]:
    """Aggregate leaf budget totals onto their top-level roots (active only)."""
    by_id = {budget.id: budget for budget in budgets}
    rolled: dict[str, Decimal] = defaultdict(lambda: ZERO)
    for budget_id, total in accumulator.items():
        root_id = root_id_of.get(budget_id, budget_id)
        if active.get(root_id, False):
            rolled[root_id] += total
    return [
        BudgetTotal(budget=by_id[root_id], total=_quantize(total))
        for root_id, total in rolled.items()
        if root_id in by_id
    ]


def compute_cash_flow(
    transactions: list[LedgerTransaction],
    locations: dict[str, Location],
    budgets: dict[str, Budget],
) -> CashFlowReport:
    """
    Summarise money flowing into / out of the internal economy.

    Income = transactions originating at an *active* ``income`` location and
    ending at an active budget. Expense = transactions terminating at an
    *active* ``expense`` location from an active budget. Totals are rolled up
    onto top-level budgets, so income/expense charts are grouped by the budget
    roots the user manages.
    """
    budget_list = list(budgets.values())
    active = budget_effective_active(budget_list)
    root_id_of = top_level_of(budget_list)

    total_income = ZERO
    total_expense = ZERO
    income_by_leaf: dict[str, Decimal] = defaultdict(lambda: ZERO)
    expense_by_leaf: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for tx in transactions:
        source_location = locations.get(tx.source_location_id)
        destination_location = locations.get(tx.destination_location_id)
        source_budget = budgets.get(tx.source_budget_id)
        destination_budget = budgets.get(tx.destination_budget_id)

        # A flow counts only when the income/expense node is active. Budget
        # attribution is optional (a deleted budget is skipped defensively), but
        # an *existing* inactive budget excludes the flow (hidden adjustments).
        if source_location is not None and source_location.location_type == LocationType.INCOME and source_location.is_active:
            budget_ok = destination_budget is None or active.get(tx.destination_budget_id, False)
            if budget_ok:
                total_income += tx.amount
                if destination_budget is not None:
                    income_by_leaf[tx.destination_budget_id] += tx.amount

        if (
            destination_location is not None
            and destination_location.location_type == LocationType.EXPENSE
            and destination_location.is_active
        ):
            budget_ok = source_budget is None or active.get(tx.source_budget_id, False)
            if budget_ok:
                total_expense += tx.amount
                if source_budget is not None:
                    expense_by_leaf[tx.source_budget_id] += tx.amount

    def ordered(entries: list[BudgetTotal]) -> list[BudgetTotal]:
        return sorted(entries, key=lambda item: item.total, reverse=True)

    return CashFlowReport(
        total_income=_quantize(total_income),
        total_expense=_quantize(total_expense),
        income_by_budget=ordered(_roll_to_roots(income_by_leaf, budget_list, root_id_of, active)),
        expense_by_budget=ordered(_roll_to_roots(expense_by_leaf, budget_list, root_id_of, active)),
    )
