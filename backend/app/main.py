"""
FastAPI gateway entry point.

Wires the routers, CORS and health check. PocketBase remains the system of
record; this service only orchestrates business logic and aggregation.
"""
from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse

from app.core.config import settings
from app.routers import (
    admin,
    analytics,
    auth,
    backup,
    budgets,
    commodities,
    entries,
    locations,
    mcp,
    prices,
    tokens,
    trades,
)

logger = logging.getLogger("sundew.api")

app = FastAPI(
    title=settings.app_name,
    description="Double-entry personal finance gateway backed by PocketBase.",
    version="0.1.0",
    openapi_url=f"{settings.api_v1_prefix}/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.parse_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Analytics/report payloads include the user's compact ledger history and can
# be several megabytes uncompressed; gzip cuts them by ~8-10x on the wire.
# Starlette excludes streaming SSE/gzip content types from compression.
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=5)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Return a structured JSON error instead of a bare 500 text page.

    The full traceback stays server-side so clients get a consistent
    ``{"detail": ...}`` payload regardless of the failure.
    """
    logger.exception("Unhandled error on %s %s", request.method, request.url.path)
    return JSONResponse(status_code=500, content={"detail": "Internal server error"})

api_prefix = settings.api_v1_prefix
app.include_router(auth.router, prefix=api_prefix)
app.include_router(admin.router, prefix=api_prefix)
app.include_router(commodities.router, prefix=api_prefix)
app.include_router(prices.router, prefix=api_prefix)
app.include_router(trades.router, prefix=api_prefix)
app.include_router(locations.router, prefix=api_prefix)
app.include_router(budgets.router, prefix=api_prefix)
app.include_router(entries.router, prefix=api_prefix)
app.include_router(backup.router, prefix=api_prefix)
app.include_router(analytics.router, prefix=api_prefix)
app.include_router(tokens.router, prefix=api_prefix)
app.include_router(mcp.management_router, prefix=api_prefix)
app.include_router(mcp.router, prefix=api_prefix)


@app.get("/health", tags=["health"], summary="Liveness probe")
def health() -> dict[str, str]:
    return {"status": "ok", "service": settings.app_name, "environment": settings.environment}
