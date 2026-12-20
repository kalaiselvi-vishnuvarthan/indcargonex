from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import os
import re
import secrets
import smtplib
from typing import Any

from fastapi import Header, HTTPException
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
import jwt
from passlib.context import CryptContext

from config import SECRET_KEY, SMTP_APP_PASSWORD, SMTP_EMAIL, get_google_client_id
from database import execute, query_one

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")

JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_HOURS = 24

VALID_ROLES = {"member", "sender", "warehouse", "transporter", "receiver"}
UID_PATTERN = re.compile(r"^[1-9]\d{9}$")

# TODO: Set ALLOW_GUEST_BYPASS=false (and BYPASS_AUTH=false in src/App.tsx) once done testing to enforce strict JWT auth on all endpoints.
ALLOW_GUEST_BYPASS: bool = os.getenv("ALLOW_GUEST_BYPASS", "true").strip().lower() != "false"
GUEST_USER_ID = "USR-GUEST"
GUEST_USER_UID = "0000000000"

SUPPORTED_CHECKPOINTS: set[str] = {
    "depart",
    "collection",
    "collected",
    "warehouse_in",
    "loaded",
    "transit",
    "unloaded",
    "received",
    "delivered",
}


def is_valid_10_digit_uid(uid: str | None) -> bool:
    if not uid:
        return False
    cleaned = uid.strip()
    if ALLOW_GUEST_BYPASS and cleaned == GUEST_USER_UID:
        return True
    return bool(UID_PATTERN.match(cleaned))


def generate_unique_10_digit_uid() -> str:
    """Generate a collision-checked random 10-digit numeric UID with leading digit 1-9."""
    for _ in range(50):
        candidate = str(secrets.randbelow(9_000_000_000) + 1_000_000_000)
        exists = query_one("SELECT id FROM users WHERE uid = ?", [candidate])
        if exists is None:
            return candidate
    raise RuntimeError("Failed to generate a unique 10-digit UID after 50 attempts.")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def verify_password(plain_password: str, password_hash: str | None) -> bool:
    if not password_hash:
        return False
    try:
        return pwd_context.verify(plain_password, password_hash)
    except Exception:
        return False


def send_verification_otp_email(to_email: str, name: str, uid: str, otp: str) -> bool:
    """Send verification OTP via Gmail SMTP if SMTP_EMAIL and SMTP_APP_PASSWORD are configured."""
    if (
        not SMTP_EMAIL
        or not SMTP_APP_PASSWORD
        or "your_gmail" in SMTP_EMAIL
        or "your_gmail_app_password" in SMTP_APP_PASSWORD
    ):
        print(
            f"[Auth SMTP] Gmail SMTP not configured; skipped sending OTP to {to_email} (UID={uid}).",
            flush=True,
        )
        return False

    msg = EmailMessage()
    msg["Subject"] = f"IndCargoNex Account Created — Your UID {uid}"
    msg["From"] = SMTP_EMAIL
    msg["To"] = to_email
    msg.set_content(
        f"Hello {name},\n\n"
        f"Welcome to IndCargoNex. Your unique 10-digit Logistics UID is: {uid}\n"
        f"Verification OTP: {otp}\n\n"
        "Share your 10-digit UID with senders, warehouses, or receivers when allotting shipments.\n"
    )
    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=10) as server:
            server.login(SMTP_EMAIL, SMTP_APP_PASSWORD)
            server.send_message(msg)
        return True
    except Exception as exc:
        print(f"[Auth SMTP Warning] Failed to send OTP email to {to_email}: {exc}", flush=True)
        return False


def verify_google_id_token(raw_id_token: str) -> dict[str, Any]:
    client_id = get_google_client_id()
    if not client_id or "your_google_oauth_client_id" in client_id:
        raise HTTPException(
            status_code=503,
            detail="GOOGLE_CLIENT_ID is not configured in backend/.env. Set a Google OAuth Client ID to enable Gmail Login.",
        )
    try:
        idinfo = google_id_token.verify_oauth2_token(
            raw_id_token,
            google_requests.Request(),
            client_id,
        )
        if not idinfo.get("email"):
            raise ValueError("Google ID token missing verified email address.")
        return dict(idinfo)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Invalid Google ID token: {exc}") from exc


def create_access_token(user: dict[str, Any]) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user["id"],
        "uid": user["uid"],
        "role": user["role"],
        "email": user.get("email") or "",
        "name": user["name"],
        "organization": user["organization"],
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=ACCESS_TOKEN_EXPIRE_HOURS)).timestamp()),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        return dict(jwt.decode(token, SECRET_KEY, algorithms=[JWT_ALGORITHM]))
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(status_code=401, detail="Authentication token has expired.") from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Invalid authentication token.") from exc


def get_current_user(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=401,
            detail="Missing or invalid Bearer authentication token.",
        )
    raw_token = authorization.split(" ", 1)[1].strip()
    claims = decode_access_token(raw_token)
    user_id = claims.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Token subject missing.")

    user = query_one(
        """
        SELECT id, uid, name, email, organization, role, auth_provider, email_verified, created_at
        FROM users
        WHERE id = ?
        """,
        [user_id],
    )
    if not user:
        raise HTTPException(status_code=401, detail="Authenticated user not found.")
    return user


def ensure_guest_user() -> dict[str, Any]:
    existing = query_one(
        """
        SELECT id, uid, name, email, organization, role, auth_provider, email_verified, created_at
        FROM users
        WHERE id = ? OR uid = ?
        """,
        [GUEST_USER_ID, GUEST_USER_UID],
    )
    if existing:
        return existing

    now_iso = datetime.now(timezone.utc).isoformat()
    execute(
        """
        INSERT OR IGNORE INTO users (
            id, uid, name, email, organization, role, auth_provider, email_verified, password_hash, created_at
        ) VALUES (?, ?, 'Guest User', 'guest@local.test', 'Local Test', 'warehouse', 'guest', 1, NULL, ?)
        """,
        [GUEST_USER_ID, GUEST_USER_UID, now_iso],
    )
    created = query_one(
        """
        SELECT id, uid, name, email, organization, role, auth_provider, email_verified, created_at
        FROM users
        WHERE id = ?
        """,
        [GUEST_USER_ID],
    )
    if created:
        return created
    return {
        "id": GUEST_USER_ID,
        "uid": GUEST_USER_UID,
        "name": "Guest User",
        "email": "guest@local.test",
        "organization": "Local Test",
        "role": "warehouse",
        "auth_provider": "guest",
        "email_verified": 1,
        "created_at": now_iso,
    }


def get_current_user_or_guest(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    """Authenticate Bearer JWT when provided, or return guest session while ALLOW_GUEST_BYPASS is enabled."""
    if authorization and authorization.lower().startswith("bearer "):
        return get_current_user(authorization)
    if ALLOW_GUEST_BYPASS:
        return ensure_guest_user()
    raise HTTPException(
        status_code=401,
        detail="Missing or invalid Bearer authentication token.",
    )


def enforce_checkpoint_rbac(_role: str, checkpoint: str) -> None:
    """Validate checkpoint stage without restricting an account to a single static role."""
    normalized_cp = checkpoint.strip().lower()
    if normalized_cp not in SUPPORTED_CHECKPOINTS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported checkpoint stage '{checkpoint}'.",
        )
