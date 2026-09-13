"""CRUD endpoints for ``transactions`` (atomic double-entry ledger entries)."""
from __future__ import annotations

import json
from datetime import UTC, datetime

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Response,
    UploadFile,
    status,
)

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import (
    ImportPreviewResponse,
    ImportResult,
    TransactionCreate,
    TransactionRead,
    TransactionUpdate,
)
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/transactions", tags=["transactions"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[TransactionRead], summary="List transactions owned by the current user")
def list_transactions(service: LedgerService = Depends(_service)) -> list[TransactionRead]:
    return service.list_transactions()


@router.post(
    "",
    response_model=TransactionRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a double-entry transaction",
)
def create_transaction(
    payload: TransactionCreate, service: LedgerService = Depends(_service)
) -> TransactionRead:
    return service.create_transaction(payload)


@router.get("/export", summary="Export all transactions as CSV")
def export_transactions(service: LedgerService = Depends(_service)) -> Response:
    content = service.export_transactions_csv()
    filename = f"transactions_export_{datetime.now(UTC).date().isoformat()}.csv"
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post(
    "/import/preview",
    response_model=ImportPreviewResponse,
    summary="Dry-run a CSV import without persisting any changes",
)
async def preview_transactions_import(
    file: UploadFile = File(...),
    only_after_last: bool = Form(default=True),
    commodity: str | None = Form(default=None),
    service: LedgerService = Depends(_service),
) -> ImportPreviewResponse:
    content = await file.read()
    return service.import_preview(content, file.filename or "transactions.csv", only_after_last, commodity)


@router.post(
    "/import/money-manager/preview",
    response_model=ImportPreviewResponse,
    summary="Dry-run a Money Manager workbook import without persisting any changes",
)
async def preview_money_manager_import(
    file: UploadFile = File(...),
    only_after_last: bool = Form(default=True),
    commodity: str | None = Form(default=None),
    service: LedgerService = Depends(_service),
) -> ImportPreviewResponse:
    content = await file.read()
    return service.money_manager_preview(
        content, file.filename or "money-manager.xlsx", only_after_last, commodity
    )


@router.post(
    "/import",
    response_model=ImportResult,
    summary="Import transactions from CSV, auto-creating missing locations and budgets",
)
async def import_transactions(
    file: UploadFile = File(...),
    location_types: str | None = Form(default=None),
    only_after_last: bool = Form(default=True),
    commodity: str | None = Form(default=None),
    service: LedgerService = Depends(_service),
) -> ImportResult:
    content = await file.read()

    overrides: dict[str, str] = {}
    if location_types:
        try:
            parsed = json.loads(location_types)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="location_types must be a JSON object mapping location names to types",
            ) from exc
        if not isinstance(parsed, dict):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="location_types must be a JSON object mapping location names to types",
            )
        overrides = {str(name): str(location_type) for name, location_type in parsed.items()}

    return service.import_csv(content, overrides, only_after_last, commodity)


@router.post(
    "/import/money-manager",
    response_model=ImportResult,
    summary="Import transactions from a Money Manager workbook, auto-creating missing locations and budgets",
)
async def import_money_manager(
    file: UploadFile = File(...),
    location_types: str | None = Form(default=None),
    only_after_last: bool = Form(default=True),
    commodity: str | None = Form(default=None),
    service: LedgerService = Depends(_service),
) -> ImportResult:
    content = await file.read()

    overrides: dict[str, str] = {}
    if location_types:
        try:
            parsed = json.loads(location_types)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="location_types must be a JSON object mapping location names to types",
            ) from exc
        if not isinstance(parsed, dict):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="location_types must be a JSON object mapping location names to types",
            )
        overrides = {str(name): str(location_type) for name, location_type in parsed.items()}

    return service.import_money_manager(content, overrides, only_after_last, commodity)


@router.get("/{transaction_id}", response_model=TransactionRead, summary="Fetch a single transaction")
def get_transaction(transaction_id: str, service: LedgerService = Depends(_service)) -> TransactionRead:
    return service.get_transaction(transaction_id)


@router.patch("/{transaction_id}", response_model=TransactionRead, summary="Update a transaction")
def update_transaction(
    transaction_id: str, payload: TransactionUpdate, service: LedgerService = Depends(_service)
) -> TransactionRead:
    return service.update_transaction(transaction_id, payload)


@router.delete("/{transaction_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a transaction")
def delete_transaction(transaction_id: str, service: LedgerService = Depends(_service)) -> None:
    service.delete_transaction(transaction_id)
