"""
Pure ledger aggregation services.

All arithmetic is performed with ``Decimal``; the values returned here are the
single source of truth for every balance / cash-flow payload served to the UI.
"""
from __future__ import annotations

from collections import defaultdict
from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")

from app.models.domain import (
    Budget,
    BudgetTotal,
    CashFlowReport,
    LedgerTransaction,
    Location,
    LocationBalance,
    LocationBalancesReport,
    LocationType,
)

ZERO = Decimal("0.00")


def compute_location_balances(
    transactions: list[LedgerTransaction],
    locations: list[Location],
) -> LocationBalancesReport:
    """
    Compute the real-time net balance of every location.

    Rule: money arriving at ``destination_location`` increases its balance,
    money leaving ``source_location`` decreases its balance.
    """
    balances: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for tx in transactions:
        balances[tx.source_location_id] -= tx.amount
        balances[tx.destination_location_id] += tx.amount

    location_balances = [
        LocationBalance(location=location, balance=balances[location.id].quantize(CENT, rounding=ROUND_HALF_UP))
        for location in locations
    ]

    net_worth = sum(
        entry.balance for entry in location_balances if entry.location.location_type == LocationType.INTERNAL
    )
    return LocationBalancesReport(location_balances=location_balances, net_worth=net_worth.quantize(CENT, rounding=ROUND_HALF_UP))


def compute_cash_flow(
    transactions: list[LedgerTransaction],
    locations: dict[str, Location],
    budgets: dict[str, Budget],
) -> CashFlowReport:
    """
    Summarise money flowing into / out of the internal economy.

    - A transaction originating at an external ``income`` location represents
      money earned; it is credited to its ``destination_budget``.
    - A transaction terminating at an external ``expense`` location represents
      money spent; it is debited from its ``source_budget``.
    - Internal-to-internal transfers affect neither stream.
    """
    total_income = ZERO
    total_expense = ZERO
    income_by_budget: dict[str, Decimal] = defaultdict(lambda: ZERO)
    expense_by_budget: dict[str, Decimal] = defaultdict(lambda: ZERO)

    for tx in transactions:
        source_location = locations.get(tx.source_location_id)
        destination_location = locations.get(tx.destination_location_id)

        if source_location is not None and source_location.location_type == LocationType.INCOME:
            total_income += tx.amount
            income_by_budget[tx.destination_budget_id] += tx.amount

        if destination_location is not None and destination_location.location_type == LocationType.EXPENSE:
            total_expense += tx.amount
            expense_by_budget[tx.source_budget_id] += tx.amount

    def budget_totals(accumulator: dict[str, Decimal]) -> list[BudgetTotal]:
        totals: list[BudgetTotal] = []
        for budget_id, accumulated in accumulator.items():
            budget = budgets.get(budget_id)
            if budget is not None:
                totals.append(BudgetTotal(budget=budget, total=accumulated.quantize(CENT, rounding=ROUND_HALF_UP)))
        return sorted(totals, key=lambda item: item.total, reverse=True)

    return CashFlowReport(
        total_income=total_income.quantize(CENT, rounding=ROUND_HALF_UP),
        total_expense=total_expense.quantize(CENT, rounding=ROUND_HALF_UP),
        income_by_budget=budget_totals(income_by_budget),
        expense_by_budget=budget_totals(expense_by_budget),
    )
