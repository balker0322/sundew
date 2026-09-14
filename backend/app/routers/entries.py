"""CRUD endpoints for ``movements`` (atomic double-entry ledger entries)."""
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
    EntryCreate,
    EntryRead,
    EntryUpdate,
    ImportPreviewResponse,
    ImportResult,
)
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/entries", tags=["entries"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("", response_model=list[EntryRead], summary="List entries owned by the current user")
def list_entries(service: LedgerService = Depends(_service)) -> list[EntryRead]:
    return service.list_entries()


@router.post(
    "",
    response_model=EntryRead,
    status_code=status.HTTP_201_CREATED,
    summary="Create a double-entry entry",
)
def create_entry(
    payload: EntryCreate, service: LedgerService = Depends(_service)
) -> EntryRead:
    return service.create_entry(payload)


@router.get("/export", summary="Export all entries as CSV")
def export_entries(service: LedgerService = Depends(_service)) -> Response:
    content = service.export_entries_csv()
    filename = f"entries_export_{datetime.now(UTC).date().isoformat()}.csv"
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
async def preview_entries_import(
    file: UploadFile = File(...),
    only_after_last: bool = Form(default=True),
    commodity: str | None = Form(default=None),
    service: LedgerService = Depends(_service),
) -> ImportPreviewResponse:
    content = await file.read()
    return service.import_preview(content, file.filename or "entries.csv", only_after_last, commodity)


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
    summary="Import entries from CSV, auto-creating missing locations and budgets",
)
async def import_entries(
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
    summary="Import entries from a Money Manager workbook, auto-creating missing locations and budgets",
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


@router.get("/{entry_id}", response_model=EntryRead, summary="Fetch a single entry")
def get_entry(entry_id: str, service: LedgerService = Depends(_service)) -> EntryRead:
    return service.get_entry(entry_id)


@router.patch("/{entry_id}", response_model=EntryRead, summary="Update an entry")
def update_entry(
    entry_id: str, payload: EntryUpdate, service: LedgerService = Depends(_service)
) -> EntryRead:
    return service.update_entry(entry_id, payload)


@router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete an entry")
def delete_entry(entry_id: str, service: LedgerService = Depends(_service)) -> None:
    service.delete_entry(entry_id)
