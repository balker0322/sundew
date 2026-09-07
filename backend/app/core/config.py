from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# Resolve the repository root (backend/app/core/ -> repo root) so the single
# .env at the repo root is loaded no matter where the process is started.
ROOT_ENV_FILE = Path(__file__).resolve().parents[3] / ".env"


class Settings(BaseSettings):
    """Application configuration loaded from environment variables / .env file."""

    app_name: str = "Finance Manager API"
    environment: str = "development"
    api_v1_prefix: str = "/api/v1"

    pocketbase_url: str = "http://127.0.0.1:8090"

    # Optional superuser credentials used only by the PocketBase bootstrap script
    # (see backend/scripts/bootstrap_pb.py). Never exposed over the API.
    pb_superuser_email: str | None = None
    pb_superuser_password: str | None = None

    # Comma separated list of allowed browser origins, e.g. http://localhost:3000
    cors_origins: list[str] = ["http://localhost:3000"]

    model_config = SettingsConfigDict(
        env_file=str(ROOT_ENV_FILE),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        populate_by_name=True,
    )

    def parse_cors_origins(self) -> list[str]:
        """Normalise CORS origins supplied as a JSON array string or CSV list."""
        if isinstance(self.cors_origins, list) and self.cors_origins:
            raw = self.cors_origins
        else:
            raw = [self.cors_origins]
        origins: list[str] = []
        for entry in raw:
            cleaned = str(entry).strip()
            if not cleaned:
                continue
            if cleaned.startswith("["):
                cleaned = cleaned.strip("[]")
            origins.extend(part.strip().strip("\"'") for part in cleaned.split(",") if part.strip())
        return origins


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
