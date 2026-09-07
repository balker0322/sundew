"""
Pydantic v2 request/response schemas forming the public API boundary.

Money is always transported as decimal strings (e.g. ``"1234.56"``) to prevent
binary floating point drift between the gateway and the browser.
"""
from __future__ import annotations

from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.models.domain import LocationType


def format_money(value: Decimal | float | str) -> str:
    """Serialize a monetary value to a fixed two-decimal-place string."""
    return f"{Decimal(str(value)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):.2f}"


# --------------------------------------------------------------------------- #
# Auth
# --------------------------------------------------------------------------- #
class RegistrationRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
    password_confirm: str = Field(min_length=8)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class AuthUserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: EmailStr
    username: str | None = None
    verified: bool = False
    created: datetime
    updated: datetime


class AuthTokensResponse(BaseModel):
    token: str
    user: AuthUserRead


# --------------------------------------------------------------------------- #
# Locations
# --------------------------------------------------------------------------- #
class LocationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    type: LocationType
    is_active: bool = True


class LocationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    type: LocationType | None = None
    is_active: bool | None = None


class LocationRead(BaseModel):
    id: str
    user: str
    name: str
    type: LocationType
    is_active: bool
    created: datetime
    updated: datetime


# --------------------------------------------------------------------------- #
# Budgets
# --------------------------------------------------------------------------- #
class BudgetCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    parent: str | None = None


class BudgetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    parent: str | None = None


class BudgetRead(BaseModel):
    id: str
    user: str
    name: str
    parent: str | None = None
    created: datetime
    updated: datetime


# --------------------------------------------------------------------------- #
# Transactions
# --------------------------------------------------------------------------- #
class TransactionCreate(BaseModel):
    transaction_date: datetime
    amount: Decimal
    source_location: str
    source_budget: str
    destination_location: str
    destination_budget: str
    description: str | None = Field(default=None, max_length=500)

    @field_validator("amount")
    @classmethod
    def amount_must_be_nonzero(cls, value: Decimal) -> Decimal:
        if value == 0:
            raise ValueError("amount must not be zero")
        return value


class TransactionUpdate(BaseModel):
    transaction_date: datetime | None = None
    amount: Decimal | None = None
    source_location: str | None = None
    source_budget: str | None = None
    destination_location: str | None = None
    destination_budget: str | None = None
    description: str | None = Field(default=None, max_length=500)

    @field_validator("amount")
    @classmethod
    def amount_must_be_nonzero(cls, value: Decimal | None) -> Decimal | None:
        if value == 0:
            raise ValueError("amount must not be zero")
        return value


class TransactionRead(BaseModel):
    id: str
    transaction_date: datetime
    amount: str
    source_location: str
    source_budget: str
    destination_location: str
    destination_budget: str
    description: str | None = None
    created: datetime
    updated: datetime


# --------------------------------------------------------------------------- #
# Analytics
# --------------------------------------------------------------------------- #
class LocationBalanceRead(BaseModel):
    id: str
    name: str
    type: LocationType
    is_active: bool
    balance: str


class LocationBalancesResponse(BaseModel):
    net_worth: str
    location_balances: list[LocationBalanceRead]


class BudgetTotalRead(BaseModel):
    id: str
    name: str
    total: str


class CashFlowResponse(BaseModel):
    total_income: str
    total_expense: str
    income_by_budget: list[BudgetTotalRead]
    expense_by_budget: list[BudgetTotalRead]


class AnalyticsOverviewResponse(BaseModel):
    transaction_count: int
    net_worth: str
    total_income: str
    total_expense: str
    location_balances: list[LocationBalanceRead]
    income_by_budget: list[BudgetTotalRead]
    expense_by_budget: list[BudgetTotalRead]
