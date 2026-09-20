"""Full-account backup and restore endpoints.

A backup is a portable ``.json.gz`` bundle covering the signed-in user's whole
account (settings, locations, budgets, entries and prices). Restoring replaces
that account's data with the bundle's contents.
"""
from __future__ import annotations

from datetime import UTC, datetime

from fastapi import APIRouter, Depends, File, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse

from app.core.pb_client import AuthenticatedUser, resolve_current_user
from app.models.schemas import BackupPreviewResponse, BackupRestoreResult
from app.routers.streaming import progress_event_stream
from app.services.pb_service import LedgerService

router = APIRouter(prefix="/backup", tags=["backup"])


def _service(user: AuthenticatedUser = Depends(resolve_current_user)) -> LedgerService:
    return LedgerService(client=user.client, user_id=user.user_id)


@router.get("/export", summary="Download a full backup of the account as .json.gz")
def export_backup(service: LedgerService = Depends(_service)) -> Response:
    content = service.export_backup()
    filename = f"finance_backup_{datetime.now(UTC).date().isoformat()}.json.gz"
    return Response(
        content=content,
        media_type="application/gzip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.post(
    "/restore/preview",
    response_model=BackupPreviewResponse,
    summary="Summarise what restoring a backup would replace",
)
async def preview_restore(
    file: UploadFile = File(...),
    service: LedgerService = Depends(_service),
) -> BackupPreviewResponse:
    content = await file.read()
    return await run_in_threadpool(service.restore_preview, content)


@router.post(
    "/restore",
    response_model=BackupRestoreResult,
    status_code=status.HTTP_200_OK,
    summary="Replace the account's data with a backup (.json.gz)",
)
async def restore_backup(
    file: UploadFile = File(...),
    service: LedgerService = Depends(_service),
) -> BackupRestoreResult:
    content = await file.read()
    return await run_in_threadpool(service.restore_backup, content)


@router.post(
    "/restore/stream",
    summary="Restore a backup, streaming progress as server-sent events",
    response_class=StreamingResponse,
)
async def restore_backup_stream(
    file: UploadFile = File(...),
    service: LedgerService = Depends(_service),
) -> StreamingResponse:
    content = await file.read()
    return progress_event_stream(service.restore_backup, content)
