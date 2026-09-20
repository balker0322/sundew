"""Server-sent-event helper for long-running, progress-reporting jobs."""
from __future__ import annotations

import asyncio
import json
import threading
import time
from collections.abc import AsyncIterator, Callable
from typing import Any

from fastapi import HTTPException
from fastapi.responses import StreamingResponse

from app.services.pb_service import LedgerService


def _sse(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload)}\n\n"


def progress_event_stream(run: Callable[..., Any], *args: Any) -> StreamingResponse:
    """Run a blocking job in a worker thread, streaming progress as SSE.

    The job can take minutes on large payloads, so it never touches the event
    loop: a daemon thread does the work and pushes events onto a queue that the
    response generator drains. Progress is throttled to keep the stream small.
    ``run`` must accept an ``on_progress(done, total)`` keyword and return a
    pydantic model whose ``model_dump`` is the result payload.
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
