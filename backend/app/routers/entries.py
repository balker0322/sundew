"""CRUD endpoints for ``movements`` (atomic double-entry ledger entries)."""
from __future__ import annotations

import asyncio
import json
import threading
import time
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime
from typing import Any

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
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import (
    EntryCreate,
    EntryRead,
    EntryUpdate,
    ImportPreviewResponse,
    ImportResult,
    SlotAdjustRequest,
    SlotAdjustResponse,
)
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/entries", tags=["entries"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


def _location_type_overrides(location_types: str | None) -> dict[str, str]:
    """Parse the ``location_types`` form field into a name -> type mapping."""
    if not location_types:
        return {}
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
    return {str(name): str(location_type) for name, location_type in parsed.items()}


def _sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload)}\n\n"


def _import_event_stream(run: Callable[..., ImportResult], *args: Any) -> StreamingResponse:
    """Run a blocking import in a worker thread, streaming progress as SSE.

    The importer can take minutes on large files, so it never touches the event
    loop: a daemon thread does the work and pushes events onto a queue that the
    response generator drains. Progress is throttled to keep the stream small.
    """
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
    state = {"last_emit": 0.0}

    def emit(payload: dict[str, Any] | None) -> None:
        loop.call_soon_threadsafe(queue.put_nowait, payload)

    def on_progress(done: int, total: int) -> None:
        now = time.monotonic()
        if done not in (0, total) and now - state["last_emit"] < 0.1:
            return
        state["last_emit"] = now
        emit({"type": "progress", "done": done, "total": total})

    def worker() -> None:
        try:
            result = run(*args, on_progress=on_progress)
            emit({"type": "result", "result": result.model_dump(mode="json")})
        except HTTPException as exc:
            emit({"type": "error", "detail": LedgerService._detail_text(exc.detail)})
        except Exception as exc:  # noqa: BLE001 - surface any failure to the client
            emit({"type": "error", "detail": str(exc)})
        finally:
            emit(None)

    async def events() -> AsyncIterator[str]:
        yield _sse({"type": "start"})
        threading.Thread(target=worker, daemon=True).start()
        while True:
            payload = await queue.get()
            if payload is None:
                break
            yield _sse(payload)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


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
    return await run_in_threadpool(
        service.import_preview, content, file.filename or "entries.csv", only_after_last, commodity
    )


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
    return await run_in_threadpool(
        service.money_manager_preview,
        content,
        file.filename or "money-manager.xlsx",
        only_after_last,
        commodity,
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
    overrides = _location_type_overrides(location_types)
    return await run_in_threadpool(service.import_csv, content, overrides, only_after_last, commodity)


@router.post(
    "/import/stream",
    summary="Import CSV, streaming progress as server-sent events",
    response_class=StreamingResponse,
)
async def import_entries_stream(
    file: UploadFile = File(...),
    location_types: str | None = Form(default=None),
    only_after_last: bool = Form(default=True),
    commodity: str | None = Form(default=None),
    service: LedgerService = Depends(_service),
) -> StreamingResponse:
    content = await file.read()
    overrides = _location_type_overrides(location_types)
    return _import_event_stream(service.import_csv, content, overrides, only_after_last, commodity)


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
    overrides = _location_type_overrides(location_types)
    return await run_in_threadpool(
        service.import_money_manager, content, overrides, only_after_last, commodity
    )


@router.post(
    "/import/money-manager/stream",
    summary="Import a Money Manager workbook, streaming progress as server-sent events",
    response_class=StreamingResponse,
)
async def import_money_manager_stream(
    file: UploadFile = File(...),
    location_types: str | None = Form(default=None),
    only_after_last: bool = Form(default=True),
    commodity: str | None = Form(default=None),
    service: LedgerService = Depends(_service),
) -> StreamingResponse:
    content = await file.read()
    overrides = _location_type_overrides(location_types)
    return _import_event_stream(
        service.import_money_manager, content, overrides, only_after_last, commodity
    )


@router.post(
    "/adjust",
    response_model=SlotAdjustResponse,
    summary="Force a location's commodity balance to a target amount using the saved reconciliation settings",
)
def adjust_slot(
    payload: SlotAdjustRequest, service: LedgerService = Depends(_service)
) -> SlotAdjustResponse:
    return service.adjust_slot(payload.location, payload.commodity, payload.target_amount)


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
