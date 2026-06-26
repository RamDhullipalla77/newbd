"""Application configuration loaded from environment variables."""

from pydantic_settings import BaseSettings
from pathlib import Path
from typing import Optional


class Settings(BaseSettings):
    # App
    APP_NAME: str = "CoordViz - Construction Asset Tracker"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = True

    # Server
    HOST: str = "0.0.0.0"
    PORT: int = 8031

    # When DEBUG is false, comma-separated extra CORS origins (e.g. https://app.example.com)
    CORS_ORIGINS: Optional[str] = None

    # Database - DATABASE_URL is REQUIRED; set via environment / .env
    DATABASE_URL: Optional[str] = None  # Will be validated in __init__

    # Auth - SECRET_KEY is REQUIRED and must be strong in production
    SECRET_KEY: str = None  # Will be validated in __init__
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 480  # 8 hours
    OTP_EXPIRE_MINUTES: int = 10

    # File storage
    UPLOAD_DIR: str = str(Path(__file__).parent.parent / "uploads")
    MAX_UPLOAD_SIZE_MB: int = 100

    # Redis (optional)
    REDIS_URL: Optional[str] = None

    # SMTP Email Configuration
    SMTP_HOST: Optional[str] = None
    SMTP_PORT: int = 587
    SMTP_USER: Optional[str] = None
    SMTP_PASSWORD: Optional[str] = None
    SMTP_FROM_EMAIL: Optional[str] = None

    # Microsoft Graph (M365) Email
    M365_TENANT_ID: Optional[str] = None
    M365_CLIENT_ID: Optional[str] = None
    M365_CLIENT_SECRET: Optional[str] = None
    M365_SENDER_EMAIL: Optional[str] = None

    # SharePoint file storage (Microsoft Graph API — app-only auth)
    SP_TENANT_ID: Optional[str] = None
    SP_CLIENT_ID: Optional[str] = None
    SP_CLIENT_SECRET: Optional[str] = None
    SP_SITE_HOSTNAME: str = "kingandmoffatt.sharepoint.com"
    SP_SITE_PATH: str = "/sites/WorkProgressApp"
    SP_DRIVE_FOLDER: str = "WorkProgressApp"  # root folder inside the document library

    class Config:
        env_file = ".env"
        case_sensitive = True

    def __init__(self, **data):
        super().__init__(**data)
        # Validate DATABASE_URL
        if not self.DATABASE_URL:
            raise ValueError("DATABASE_URL environment variable is required")
        # Validate SECRET_KEY
        if not self.SECRET_KEY:
            raise ValueError("SECRET_KEY environment variable is required")
        if len(self.SECRET_KEY) < 32 and not self.DEBUG:
            raise ValueError("SECRET_KEY must be at least 32 characters in production")
        if self.SECRET_KEY == "change-me-in-production-use-a-strong-secret":
            if not self.DEBUG:
                raise ValueError("DEFAULT SECRET_KEY cannot be used in production")


settings = Settings()

# Ensure upload directories exist.
# Only "excel" is needed — for the brief window between preview and confirm.
# Exports go to the OS temp dir (tempfile), drawings go to SharePoint — no local dirs needed.
Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
(Path(settings.UPLOAD_DIR) / "excel").mkdir(parents=True, exist_ok=True)
(Path(settings.UPLOAD_DIR) / "admin_users").mkdir(parents=True, exist_ok=True)
