from pathlib import Path
import os
from dotenv import dotenv_values, load_dotenv

BASE_DIR = Path(__file__).resolve().parent
ENV_PATH = BASE_DIR / ".env"
if ENV_PATH.is_file():
    load_dotenv(dotenv_path=ENV_PATH, override=False)

TURSO_DATABASE_URL: str = os.getenv("TURSO_DATABASE_URL", "").strip()
TURSO_AUTH_TOKEN: str = os.getenv("TURSO_AUTH_TOKEN", "").strip()

GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL: str = (
    os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    or "gemini-3.5-flash-lite"
)

SECRET_KEY: str = (
    os.getenv("SECRET_KEY", "").strip()
    or "indcargonex-local-dev-secret-key-2026-deterministic"
)

GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "").strip()


def get_google_client_id() -> str:
    """Read GOOGLE_CLIENT_ID from environment or backend/.env dynamically."""
    env_val = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    if ENV_PATH.is_file():
        vals = dotenv_values(ENV_PATH)
        live_val = str(vals.get("GOOGLE_CLIENT_ID") or "").strip()
        if live_val:
            return live_val
    return env_val or GOOGLE_CLIENT_ID


SMTP_EMAIL: str = os.getenv("SMTP_EMAIL", "").strip()
SMTP_APP_PASSWORD: str = os.getenv("SMTP_APP_PASSWORD", "").strip()

_raw_origins = os.getenv(
    "CORS_ORIGINS",
    "https://indcargonex.vercel.app,http://localhost:5173,http://127.0.0.1:5173",
)
CORS_ORIGINS: list[str] = list(
    dict.fromkeys(
        [
            *[
                origin.strip().rstrip("/")
                for origin in _raw_origins.split(",")
                if origin.strip()
            ],
            "https://indcargonex.vercel.app",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
    )
)
