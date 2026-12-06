"""Application configuration loaded from environment variables using Pydantic Settings."""

from typing import List, Union
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    PROJECT_NAME: str = "RESILIO Predictive Flash Flood & Alert API"
    ENVIRONMENT: str = "development"
    DEBUG: bool = True
    API_V1_PREFIX: str = "/api/v1"

    # Database
    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/resilio"

    # JWT Authentication & RBAC    
    JWT_SECRET: str = "CHANGE-ME-dev-only-secret"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440  # 24 hours persistent session

    # OTP & MFA
    OTP_EXPIRY_MINUTES: int = 5
    OTP_MAX_ATTEMPTS: int = 5
    OTP_RESEND_COOLDOWN_SECONDS: int = 30
    DEV_OTP_CODE: str = ""
    DEV_MFA_CODE: str = ""

    # Citizen email delivery (Resend, https://resend.com)
    RESEND_API_KEY: str = ""
    EMAIL_FROM: str = "RESILIO Alerts <onboarding@resend.dev>"

    # Shared admin sign-in (hand these to the admins you trust).
    # Admin signs in with Badge ID + ADMIN_PASSWORD, then types ADMIN_ACCESS_CODE.
    ADMIN_PASSWORD: str = ""       # if set, replaces the seeded admin password at startup
    ADMIN_ACCESS_CODE: str = ""    # fixed 6-digit code that replaces the emailed MFA code

    # First-run convenience: create tables + demo data if the database is empty.
    AUTO_INIT_DB: bool = True

    # OpenWeatherMap & Predictive AI Worker
    OPENWEATHER_API_KEY: str = ""
    WEATHER_POLL_INTERVAL_SECONDS: int = 60
    ENABLE_WEATHER_WORKER: bool = True
    ALERT_BUFFER_METERS: float = 2000.0

    # CORS
    ALLOWED_ORIGINS: Union[str, List[str]] = [
        "http://localhost:3000",
        "http://localhost:5173",
        "http://127.0.0.1:3000",
        "http://127.0.0.1:5173",
    ]

    @field_validator("ALLOWED_ORIGINS", mode="before")
    @classmethod
    def assemble_cors_origins(cls, v: Union[str, List[str]]) -> List[str]:
        if isinstance(v, str) and not v.startswith("["):
            return [i.strip() for i in v.split(",") if i.strip()]
        elif isinstance(v, list):
            return v
        return ["*"]

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )


settings = Settings()
if settings.ENVIRONMENT.lower() == "production":
    if settings.JWT_SECRET.startswith("CHANGE-ME") or len(settings.JWT_SECRET) < 32:
        raise RuntimeError("Set a strong JWT_SECRET (32+ chars) in production.")
    if not settings.ADMIN_ACCESS_CODE or not settings.ADMIN_ACCESS_CODE.isdigit() or len(settings.ADMIN_ACCESS_CODE) != 6:
        raise RuntimeError("Set ADMIN_ACCESS_CODE to a 6-digit number in production.")
    if not settings.ADMIN_PASSWORD or len(settings.ADMIN_PASSWORD) < 8:
        raise RuntimeError("Set ADMIN_PASSWORD (8+ characters) in production.")
