"""
FastAPI gateway entry point.

Wires the routers, CORS and health check. PocketBase remains the system of
record; this service only orchestrates business logic and aggregation.
"""
from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.routers import analytics, auth, budgets, locations, tokens, transactions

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

api_prefix = settings.api_v1_prefix
app.include_router(auth.router, prefix=api_prefix)
app.include_router(locations.router, prefix=api_prefix)
app.include_router(budgets.router, prefix=api_prefix)
app.include_router(transactions.router, prefix=api_prefix)
app.include_router(analytics.router, prefix=api_prefix)
app.include_router(tokens.router, prefix=api_prefix)


@app.get("/health", tags=["health"], summary="Liveness probe")
def health() -> dict[str, str]:
    return {"status": "ok", "service": settings.app_name, "environment": settings.environment}
