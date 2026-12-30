from functools import lru_cache
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables / backend/.env."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    environment: str = "development"
    database_url: str = "sqlite:///./pennywise_local_test.db"
    supabase_url: str = ""
    supabase_jwt_secret: str = ""
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    # Default display timezone
    app_timezone: str = "Asia/Kolkata"

    # Phase 2: AI Voice Expense Assistant (Google Gemini API)
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    voice_store_transcript: bool = False
    voice_max_audio_mb: int = 10
    voice_rate_limit_per_minute: int = 20

    # Phase 4A: Configurable Receipt OCR Engine
    ocr_provider: str = "gemini"
    ocr_max_files_per_receipt: int = 5
    ocr_rate_limit_per_minute: int = 15

    @property
    def normalized_database_url(self) -> str:
        """Normalize Supabase postgres URIs to SQLAlchemy + psycopg v3 with SSL."""
        url = self.database_url.strip()
        if url.startswith("postgres://"):
            url = "postgresql+psycopg://" + url[len("postgres://") :]
        elif url.startswith("postgresql://"):
            url = "postgresql+psycopg://" + url[len("postgresql://") :]

        if url.startswith("postgresql+psycopg://"):
            parsed = urlparse(url)
            host = (parsed.hostname or "").lower()
            query = dict(parse_qsl(parsed.query, keep_blank_values=True))
            if "supabase." in host and "sslmode" not in query:
                query["sslmode"] = "require"
                url = urlunparse(parsed._replace(query=urlencode(query)))
        return url

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def supabase_jwks_url(self) -> str:
        base = self.supabase_url.rstrip("/")
        return f"{base}/auth/v1/.well-known/jwks.json" if base else ""

    @property
    def is_gemini_configured(self) -> bool:
        key = self.gemini_api_key.strip()
        return bool(key and "REPLACE_WITH_" not in key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
