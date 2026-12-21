from contextlib import asynccontextmanager
import csv
from datetime import datetime, timezone
import io
import json
import os
import re
import secrets
import traceback
from typing import Any, Literal

from fastapi import Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from config import (
    CORS_ORIGINS,
    ENV_PATH,
    GEMINI_API_KEY,
    GEMINI_MODEL,
    TURSO_DATABASE_URL,
    get_google_client_id,
)
from database import batch_execute, execute, init_schema, query_all, query_one
from schemas import (
    AuthLoginRequest,
    AuthRegisterRequest,
    AuthTokenResponse,
    AuthUserOut,
    BindEmailRequest,
    BindGoogleRequest,
    BulkPackagesRequest,
    BulkPackagesResponse,
    CargoParseResponse,
    CustodyResponse,
    CustodyStopSummaryOut,
    CustomVehicleSpec,
    DiscrepancyItemOut,
    DiscrepancyReviewUpdateRequest,
    FinalizeAlignmentRequest,
    FinalizeAlignmentResponse,
    GoogleAuthRequest,
    HealthResponse,
    OptimizeRequest,
    OptimizeResponse,
    PackageOut,
    PackageUpdateRequest,
    ParseTextRequest,
    RecommendVehicleRequest,
    ScanEventOut,
    ShipmentCreateRequest,
    ShipmentDetailOut,
    ShipmentStopsUpdateRequest,
    ShipmentSummaryOut,
    StopConfigItem,
    StopCountOut,
    UserLookupOut,
    VehicleOut,
    VehicleRecommendationOut,
    VerifyScanResponse,
    VerifyScanV2Request,
)
from seed import ensure_reference_vehicles
from services.auth import (
    create_access_token,
    enforce_checkpoint_rbac,
    generate_unique_10_digit_uid,
    get_current_user,
    hash_password,
    is_valid_10_digit_uid,
    send_verification_otp_email,
    verify_google_id_token,
    verify_password,
)
from services.file_parser import parse_spreadsheet_file
from services.gemini_parser import parse_natural_language_text, parse_pdf_document
from services.optimizer import (
    OptimizerBoxInput,
    VehicleBounds,
    optimize_load_plan,
    optimize_multi_container_plan,
)
from services.qr_service import (
    generate_qr_label_png,
    generate_signed_qr_token,
    verify_signed_qr_token,
)


_schema_ready = False


def _ensure_db_ready() -> None:
    global _schema_ready
    if _schema_ready:
        return
    init_schema()
    ensure_reference_vehicles()
    _schema_ready = True


@asynccontextmanager
async def lifespan(_app: FastAPI):
    key_prefix = GEMINI_API_KEY[:6] if GEMINI_API_KEY else "NONE"
    print(
        f"[IndCargoNex Startup] env_path={ENV_PATH} turso_url_set={bool(TURSO_DATABASE_URL)} "
        f"gemini_key_loaded={bool(GEMINI_API_KEY)} prefix={key_prefix} model={GEMINI_MODEL}",
        flush=True,
    )
    try:
        _ensure_db_ready()
    except Exception as exc:
        print(
            f"[IndCargoNex Startup Warning] Turso init deferred until reachable: {exc}",
            flush=True,
        )
    yield


app = FastAPI(
    title="IndCargoNex API",
    version="0.4.0",
    description="AI-Powered 3D Freight Loading, Multi-Destination Optimization & Signed QR Security (Turso + JWT RBAC)",
    lifespan=lifespan,
)


@app.middleware("http")
async def ensure_turso_schema_middleware(request: Any, call_next: Any):
    if not _schema_ready and request.url.path != "/api/health":
        try:
            _ensure_db_ready()
        except Exception as exc:
            print(f"[IndCargoNex Schema Retry Warning] {exc}", flush=True)
    return await call_next(request)


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    msg = str(exc)
    if (
        "getaddrinfo" in msg
        or "NameResolutionError" in msg
        or "Failed to resolve" in msg
        or "ConnectionError" in type(exc).__name__
        or "ClientConnector" in type(exc).__name__
    ):
        return JSONResponse(
            status_code=503,
            content={
                "detail": (
                    f"Cannot reach Turso database ({msg}). "
                    "Ensure you have internet access and start `npm run dev` in your own terminal (not inside an offline sandbox)."
                )
            },
        )
    tb_lines = traceback.extract_tb(exc.__traceback__)
    loc = f"{tb_lines[-1].filename}:{tb_lines[-1].lineno}" if tb_lines else "unknown"
    traceback.print_exc()
    return JSONResponse(
        status_code=500,
        content={"detail": f"Internal server error ({type(exc).__name__} at {loc}): {msg}"},
    )

_env_cors_raw = os.getenv("CORS_ORIGINS", "")
_merged_cors_origins = list(
    dict.fromkeys(
        [
            *[
                origin.strip().rstrip("/")
                for origin in _env_cors_raw.split(",")
                if origin.strip()
            ],
            *[origin.strip().rstrip("/") for origin in CORS_ORIGINS if origin.strip()],
            "https://indcargonex.vercel.app",
            "http://localhost:5173",
            "http://127.0.0.1:5173",
        ]
    )
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_merged_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def _parse_stops_config(raw_json: Any, total_stops: int = 1) -> list[StopConfigItem]:
    parsed: list[StopConfigItem] = []
    if raw_json:
        try:
            loaded = json.loads(str(raw_json))
            if isinstance(loaded, list):
                for idx, item in enumerate(loaded, start=1):
                    if isinstance(item, dict):
                        sn = max(1, int(item.get("stop_number") or idx))
                        parsed.append(
                            StopConfigItem(
                                stop_number=sn,
                                city=str(item.get("city") or "").strip(),
                                receiver_uid=(str(item.get("receiver_uid")).strip() if item.get("receiver_uid") else None),
                            )
                        )
        except Exception:
            parsed = []
    by_num = {s.stop_number: s for s in parsed}
    target_n = max(1, int(total_stops or 1), max(by_num.keys(), default=1))
    return [
        by_num.get(n) or StopConfigItem(stop_number=n, city=f"Stop {n}", receiver_uid=None)
        for n in range(1, target_n + 1)
    ]


def _stop_label_for(stop_num: int, stops_config: list[StopConfigItem] | None = None) -> tuple[str, str]:
    s_id = f"STOP-{stop_num}"
    if stops_config:
        match = next((s for s in stops_config if s.stop_number == stop_num), None)
        if match and match.city.strip():
            return s_id, f"Stop {stop_num} · {match.city.strip()}"
    return s_id, f"Stop {stop_num} · Zone {stop_num}"


def _parse_iso_dt(raw: Any) -> datetime:
    if isinstance(raw, datetime):
        return raw
    s = str(raw or "").strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(s)
    except ValueError:
        return datetime.now(timezone.utc)


def _format_ts(raw: Any) -> str:
    return _parse_iso_dt(raw).strftime("%Y-%m-%d %H:%M:%S")


def _format_hms(raw: Any) -> str:
    return _parse_iso_dt(raw).strftime("%H:%M:%S")


def _resolve_party_names(
    row: dict[str, Any],
    users_by_id: dict[str, dict[str, Any]],
) -> tuple[str, str, str | None, str | None]:
    users_by_uid = {
        str(u["uid"]): u for u in users_by_id.values() if u.get("uid")
    }
    sender = users_by_id.get(row["sender_id"])
    raw_s_uid = str(row.get("assigned_sender_uid") or "").strip()
    if raw_s_uid.upper() == "NONE":
        raw_s_uid = ""
    raw_r_uid = str(row.get("assigned_receiver_uid") or "").strip()
    if raw_r_uid.upper() == "NONE":
        raw_r_uid = ""

    assigned_s_uid = raw_s_uid or (
        str(sender.get("uid")) if sender and sender.get("uid") else None
    )
    assigned_r_uid = raw_r_uid or None

    if raw_s_uid:
        sender_name = (
            users_by_uid[raw_s_uid]["organization"]
            if raw_s_uid in users_by_uid
            else "Unregistered UID"
        )
    else:
        sender_name = sender["organization"] if sender else row["sender_id"]

    if not raw_r_uid:
        receiver_name = "Unassigned / Cargo"
    elif raw_r_uid in users_by_uid:
        receiver_name = users_by_uid[raw_r_uid]["organization"]
    else:
        receiver_name = "Unregistered UID"

    return sender_name, receiver_name, assigned_s_uid, assigned_r_uid


def _row_to_package_out(
    row: dict[str, Any],
    users_by_id: dict[str, dict[str, Any]],
    latest_scan_map: dict[str, str] | None = None,
) -> PackageOut:
    sender_name, receiver_name, assigned_s_uid, assigned_r_uid = _resolve_party_names(
        row, users_by_id
    )
    stop_raw = max(1, int(row["stop_number"] or 1))
    return PackageOut(
        id=row["id"],
        shipment_id=row["shipment_id"],
        qr_token=row.get("qr_token"),
        sender_id=row["sender_id"],
        sender_name=sender_name,
        receiver_id=row["receiver_id"],
        receiver_name=receiver_name,
        assigned_sender_uid=assigned_s_uid,
        assigned_receiver_uid=assigned_r_uid,
        stop_number=stop_raw,
        description=row["description"],
        length_cm=float(row["length_cm"]),
        width_cm=float(row["width_cm"]),
        height_cm=float(row["height_cm"]),
        weight_kg=float(row["weight_kg"]),
        fragile=bool(row["fragile"]),
        keep_upright=bool(row["keep_upright"]),
        stackable=bool(row["stackable"]),
        status=row["status"],
        container_index=max(1, int(row.get("container_index") or 1)),
        load_step=int(row["load_step"]) if row.get("load_step") is not None else None,
        pos_x=float(row.get("pos_x") or 0.0),
        pos_y=float(row.get("pos_y") or 0.0),
        pos_z=float(row.get("pos_z") or 0.0),
        rot_l=float(row.get("rot_l") or row["length_cm"]),
        rot_w=float(row.get("rot_w") or row["width_cm"]),
        rot_h=float(row.get("rot_h") or row["height_cm"]),
        last_scanned_at=(latest_scan_map or {}).get(row["id"]),
    )


def _row_to_scan_out(
    row: dict[str, Any],
    users_by_id: dict[str, dict[str, Any]],
    pkg_qr_map: dict[str, str],
) -> ScanEventOut:
    actor = users_by_id.get(row["user_id"])
    return ScanEventOut(
        id=row["id"],
        package_id=row["package_id"],
        qr_token=pkg_qr_map.get(row["package_id"]) or row["package_id"],
        shipment_id=row["shipment_id"],
        user_id=row["user_id"],
        actor_name=actor["name"] if actor else row["user_id"],
        actor_role=str(actor["role"]).capitalize() if actor else "Member",
        location=actor["organization"] if actor else "Origin Hub",
        checkpoint=row["checkpoint"],
        status=row["status"],
        review_status=row.get("review_status") or "open",
        note=row.get("note") or "",
        timestamp=_format_ts(row["timestamp"]),
    )


def _load_users_map() -> dict[str, dict[str, Any]]:
    rows = query_all("SELECT id, uid, name, email, organization, role FROM users")
    return {r["id"]: r for r in rows}


def _load_users_by_uid_map() -> dict[str, dict[str, Any]]:
    rows = query_all("SELECT id, uid, name, email, organization, role FROM users WHERE uid IS NOT NULL")
    return {str(r["uid"]): r for r in rows}


def _is_package_visible_to_user(pkg: dict[str, Any], user_uid: str) -> bool:
    if not user_uid or user_uid == "0000000000":
        return False
    p_s = str(pkg.get("assigned_sender_uid") or "").strip()
    p_r = str(pkg.get("assigned_receiver_uid") or "").strip()
    return p_s == user_uid or p_r == user_uid


def _is_shipment_owner(shipment: dict[str, Any], user_uid: str) -> bool:
    creator_uid = str(shipment.get("created_by_uid") or "").strip()
    return bool(
        user_uid
        and user_uid != "0000000000"
        and creator_uid
        and creator_uid != "0000000000"
        and creator_uid == user_uid
    )


def _require_shipment_access(
    shipment_id: str,
    current_user: dict[str, Any],
    *,
    require_owner: bool = False,
) -> tuple[dict[str, Any], list[dict[str, Any]], bool]:
    shipment = query_one("SELECT * FROM shipments WHERE id = ?", [shipment_id])
    if not shipment:
        raise HTTPException(status_code=404, detail=f"Shipment '{shipment_id}' not found.")

    user_uid = str(current_user.get("uid") or "").strip()
    pkg_rows = query_all(
        "SELECT * FROM packages WHERE shipment_id = ? ORDER BY id ASC",
        [shipment_id],
    )
    if _is_shipment_owner(shipment, user_uid):
        return shipment, pkg_rows, True

    visible_pkgs = [p for p in pkg_rows if _is_package_visible_to_user(p, user_uid)]
    if not visible_pkgs or require_owner:
        raise HTTPException(
            status_code=403,
            detail="Access denied: you do not own or belong to this shipment.",
        )
    return shipment, visible_pkgs, False


def _build_discrepancy_items(
    events: list[dict[str, Any]],
    pkg_map: dict[str, dict[str, Any]],
    users_by_id: dict[str, dict[str, Any]],
) -> list[DiscrepancyItemOut]:
    discrepancy_statuses = {
        "missing_flag",
        "wrong_stop",
        "duplicate",
        "unexpected",
        "invalid_signature",
        "unauthorized_sender",
        "unauthorized_receiver",
    }
    type_map: dict[
        str,
        Literal[
            "missing_package",
            "wrong_stop_scan",
            "duplicate_scan",
            "unexpected_qr",
            "invalid_signature",
            "unauthorized_sender",
            "unauthorized_receiver",
        ],
    ] = {
        "missing_flag": "missing_package",
        "wrong_stop": "wrong_stop_scan",
        "duplicate": "duplicate_scan",
        "unexpected": "unexpected_qr",
        "invalid_signature": "invalid_signature",
        "unauthorized_sender": "unauthorized_sender",
        "unauthorized_receiver": "unauthorized_receiver",
    }
    items: list[DiscrepancyItemOut] = []
    for idx, ev in enumerate(events, start=1):
        st = str(ev.get("status") or "")
        if st not in discrepancy_statuses:
            continue
        pkg = pkg_map.get(ev["package_id"])
        actor = users_by_id.get(ev["user_id"])
        if pkg:
            disc_sender_name, disc_receiver_name, _, _ = _resolve_party_names(
                pkg, users_by_id
            )
        else:
            disc_sender_name, disc_receiver_name = "Unknown Origin", "Unassigned / Cargo"
        rev_status = str(ev.get("review_status") or "open")
        if rev_status not in ("open", "under_review", "resolved"):
            rev_status = "open"
        expected_stop_raw = int(pkg["stop_number"]) if pkg and pkg.get("stop_number") else None
        severity: Literal["critical", "warning"] = "warning" if st == "duplicate" else "critical"

        title_map = {
            "missing_flag": f"Missing Package at Stop {expected_stop_raw or 1} · {ev['package_id']}",
            "wrong_stop": f"Wrong-Stop Scan Detected · {ev['package_id']}",
            "duplicate": f"Duplicate Scan Warning · {ev['package_id']}",
            "unexpected": f"Unexpected Package Scan · {ev['package_id']}",
            "invalid_signature": f"Tampered / Invalid QR Signature · {ev['package_id']}",
            "unauthorized_sender": f"Unauthorized Sender Depart Attempt · {ev['package_id']}",
            "unauthorized_receiver": f"Unauthorized Receiver Delivery Attempt · {ev['package_id']}",
        }

        items.append(
            DiscrepancyItemOut(
                id=f"DISC-{ev['id']}",
                event_id=ev["id"],
                type=type_map[st],
                severity=severity,
                status=rev_status,  # type: ignore[arg-type]
                package_id=ev["package_id"],
                qr_token=(pkg.get("qr_token") if pkg else None) or ev["package_id"],
                title=title_map[st],
                description=ev.get("note") or "",
                sender_name=disc_sender_name,
                receiver_name=disc_receiver_name,
                expected_stop=expected_stop_raw,  # type: ignore[arg-type]
                actual_checkpoint=ev["checkpoint"],
                reported_at=_format_ts(ev["timestamp"]),
                reported_by=f"{actor['name']} ({str(actor['role']).capitalize()})" if actor else ev["user_id"],
            )
        )
    return items


# ---------------------------------------------------------------------------
# Health & Auth Endpoints
# ---------------------------------------------------------------------------

@app.get("/api/health", response_model=HealthResponse)
def get_health() -> HealthResponse:
    return HealthResponse(
        status="ok",
        database="turso",
        gemini_configured=bool(GEMINI_API_KEY),
    )


@app.post("/api/auth/register", response_model=AuthTokenResponse)
def register_user(payload: AuthRegisterRequest) -> AuthTokenResponse:
    name_clean = payload.name.strip()
    if not name_clean:
        raise HTTPException(status_code=400, detail="Account name is required.")

    existing_name = query_one("SELECT id FROM users WHERE lower(name) = ?", [name_clean.lower()])
    if existing_name is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Account name '{name_clean}' is already taken. Sign in or choose another name.",
        )

    email_norm = payload.email.strip().lower() if payload.email and payload.email.strip() else None
    if email_norm is not None:
        if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email_norm):
            raise HTTPException(status_code=400, detail="Please enter a valid email address.")
        existing_email = query_one("SELECT id FROM users WHERE lower(email) = ?", [email_norm])
        if existing_email is not None:
            raise HTTPException(status_code=409, detail=f"Email '{email_norm}' is already bound to an account.")

    user_id = f"USR-{secrets.token_hex(3).upper()}"
    numeric_uid = generate_unique_10_digit_uid()
    pw_hash = hash_password(payload.password)
    now_iso = datetime.now(timezone.utc).isoformat()
    org_clean = payload.organization.strip() or f"{name_clean} Logistics"

    execute(
        """
        INSERT INTO users (
            id, uid, name, email, organization, role, auth_provider, email_verified, password_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
            user_id,
            numeric_uid,
            name_clean,
            email_norm,
            org_clean,
            payload.role,
            "email" if email_norm else "local",
            1 if email_norm else 0,
            pw_hash,
            now_iso,
        ],
    )
    otp_sent = False
    if email_norm:
        otp = f"{secrets.randbelow(900000) + 100000}"
        otp_sent = send_verification_otp_email(email_norm, name_clean, numeric_uid, otp)

    user_dict = {
        "id": user_id,
        "uid": numeric_uid,
        "name": name_clean,
        "email": email_norm,
        "organization": org_clean,
        "role": payload.role,
        "auth_provider": "email" if email_norm else "local",
        "email_verified": bool(email_norm),
        "created_at": now_iso,
    }
    token = create_access_token(user_dict)
    return AuthTokenResponse(
        access_token=token,
        user=AuthUserOut(**user_dict),
        otp_sent=otp_sent,
        is_new_user=True,
    )


@app.post("/api/auth/login", response_model=AuthTokenResponse)
def login_user(payload: AuthLoginRequest) -> AuthTokenResponse:
    raw_ident = (payload.identifier or payload.email or "").strip()
    if not raw_ident:
        raise HTTPException(status_code=400, detail="Enter your account name, 10-digit UID, or bound email.")
    ident_lower = raw_ident.lower()

    user = query_one(
        """
        SELECT id, uid, name, email, organization, role, auth_provider, email_verified, password_hash, created_at
        FROM users
        WHERE lower(email) = ? OR lower(name) = ? OR uid = ?
        """,
        [ident_lower, ident_lower, raw_ident],
    )
    if not user:
        raise HTTPException(status_code=401, detail="Invalid name/email/UID or password.")
    if user.get("auth_provider") == "gmail" and not user.get("password_hash"):
        raise HTTPException(
            status_code=401,
            detail="This account uses Gmail Sign-In. Click 'Continue with Gmail' to authenticate.",
        )
    if not verify_password(payload.password, user.get("password_hash")):
        raise HTTPException(status_code=401, detail="Invalid name/email/UID or password.")

    user_dict = {
        "id": user["id"],
        "uid": str(user["uid"]),
        "name": user["name"],
        "email": user.get("email"),
        "organization": user["organization"],
        "role": user["role"],
        "auth_provider": user.get("auth_provider") or "local",
        "email_verified": bool(user.get("email_verified")),
        "created_at": user.get("created_at"),
    }
    token = create_access_token(user_dict)
    return AuthTokenResponse(access_token=token, user=AuthUserOut(**user_dict))


@app.post("/api/auth/bind-email", response_model=AuthTokenResponse)
def bind_email_to_account(
    payload: BindEmailRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> AuthTokenResponse:
    email_norm = payload.email.strip().lower()
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email_norm):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    existing = query_one(
        "SELECT id FROM users WHERE lower(email) = ? AND id != ?",
        [email_norm, current_user["id"]],
    )
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Email '{email_norm}' is already bound to another account.",
        )

    execute(
        "UPDATE users SET email = ?, auth_provider = 'email', email_verified = 1 WHERE id = ?",
        [email_norm, current_user["id"]],
    )
    otp = f"{secrets.randbelow(900000) + 100000}"
    otp_sent = send_verification_otp_email(
        email_norm,
        current_user["name"],
        str(current_user["uid"]),
        otp,
    )
    user_dict = {
        "id": current_user["id"],
        "uid": str(current_user["uid"]),
        "name": current_user["name"],
        "email": email_norm,
        "organization": current_user["organization"],
        "role": current_user["role"],
        "auth_provider": "email",
        "email_verified": True,
        "created_at": current_user.get("created_at"),
    }
    token = create_access_token(user_dict)
    return AuthTokenResponse(
        access_token=token,
        user=AuthUserOut(**user_dict),
        otp_sent=otp_sent,
        is_new_user=False,
    )


@app.post("/api/auth/bind-google", response_model=AuthTokenResponse)
def bind_google_to_account(
    payload: BindGoogleRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> AuthTokenResponse:
    idinfo = verify_google_id_token(payload.id_token)
    email_norm = str(idinfo["email"]).strip().lower()

    existing = query_one(
        "SELECT id FROM users WHERE lower(email) = ? AND id != ?",
        [email_norm, current_user["id"]],
    )
    if existing is not None:
        raise HTTPException(
            status_code=409,
            detail=f"Gmail '{email_norm}' is already bound to another account.",
        )

    execute(
        "UPDATE users SET email = ?, auth_provider = 'gmail', email_verified = 1 WHERE id = ?",
        [email_norm, current_user["id"]],
    )
    user_dict = {
        "id": current_user["id"],
        "uid": str(current_user["uid"]),
        "name": current_user["name"],
        "email": email_norm,
        "organization": current_user["organization"],
        "role": current_user["role"],
        "auth_provider": "gmail",
        "email_verified": True,
        "created_at": current_user.get("created_at"),
    }
    token = create_access_token(user_dict)
    return AuthTokenResponse(
        access_token=token,
        user=AuthUserOut(**user_dict),
        is_new_user=False,
    )


@app.get("/api/auth/google-config")
def get_google_auth_config() -> dict[str, Any]:
    client_id = get_google_client_id()
    configured = bool(client_id and "your_google_oauth_client_id" not in client_id)
    return {
        "configured": configured,
        "google_client_id": client_id if configured else "",
    }


@app.post("/api/auth/google", response_model=AuthTokenResponse)
def login_or_register_google(payload: GoogleAuthRequest) -> AuthTokenResponse:
    idinfo = verify_google_id_token(payload.id_token)
    email_norm = str(idinfo["email"]).strip().lower()
    display_name = str(idinfo.get("name") or email_norm.split("@")[0]).strip()

    existing = query_one(
        """
        SELECT id, uid, name, email, organization, role, auth_provider, email_verified, created_at
        FROM users
        WHERE lower(email) = ?
        """,
        [email_norm],
    )
    if existing:
        user_dict = {
            "id": existing["id"],
            "uid": str(existing["uid"]),
            "name": existing["name"],
            "email": existing["email"],
            "organization": existing["organization"],
            "role": existing["role"],
            "auth_provider": existing.get("auth_provider") or "gmail",
            "email_verified": True,
            "created_at": existing.get("created_at"),
        }
        token = create_access_token(user_dict)
        return AuthTokenResponse(
            access_token=token,
            user=AuthUserOut(**user_dict),
            is_new_user=False,
        )

    user_id = f"USR-{secrets.token_hex(3).upper()}"
    numeric_uid = generate_unique_10_digit_uid()
    org = (payload.organization or f"{display_name} Logistics").strip()
    now_iso = datetime.now(timezone.utc).isoformat()
    execute(
        """
        INSERT INTO users (
            id, uid, name, email, organization, role, auth_provider, email_verified, password_hash, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'gmail', 1, '', ?)
        """,
        [user_id, numeric_uid, display_name, email_norm, org, payload.role, now_iso],
    )
    user_dict = {
        "id": user_id,
        "uid": numeric_uid,
        "name": display_name,
        "email": email_norm,
        "organization": org,
        "role": payload.role,
        "auth_provider": "gmail",
        "email_verified": True,
        "created_at": now_iso,
    }
    token = create_access_token(user_dict)
    return AuthTokenResponse(
        access_token=token,
        user=AuthUserOut(**user_dict),
        is_new_user=True,
    )


@app.get("/api/users/lookup/{uid}", response_model=UserLookupOut)
def lookup_user_by_uid(uid: str) -> UserLookupOut:
    cleaned = uid.strip()
    if not is_valid_10_digit_uid(cleaned):
        raise HTTPException(
            status_code=400,
            detail="UID must be an exact 10-digit numeric ID starting with 1-9.",
        )
    user = query_one(
        "SELECT uid, name, organization, role FROM users WHERE uid = ?",
        [cleaned],
    )
    if not user:
        raise HTTPException(status_code=404, detail=f"No registered account found for UID {cleaned}.")
    return UserLookupOut(
        uid=str(user["uid"]),
        name=user["name"],
        organization=user["organization"],
        role=user["role"],
    )


@app.get("/api/auth/me", response_model=AuthUserOut)
def get_me(current_user: dict[str, Any] = Depends(get_current_user)) -> AuthUserOut:
    return AuthUserOut(
        id=current_user["id"],
        uid=str(current_user["uid"]),
        name=current_user["name"],
        email=current_user.get("email"),
        organization=current_user["organization"],
        role=current_user["role"],
        auth_provider=current_user.get("auth_provider") or "local",
        email_verified=bool(current_user.get("email_verified", False)),
        created_at=current_user.get("created_at"),
    )


# ---------------------------------------------------------------------------
# Vehicles & Shipments
# ---------------------------------------------------------------------------

@app.get("/api/vehicles", response_model=list[VehicleOut])
def list_vehicles() -> list[VehicleOut]:
    rows = query_all(
        "SELECT id, name, length_cm, width_cm, height_cm, max_payload_kg FROM vehicles WHERE id != 'custom'"
    )
    return [VehicleOut(**r) for r in rows]


def _custom_spec_from_row(s: dict[str, Any]) -> CustomVehicleSpec | None:
    if s.get("vehicle_id") != "custom":
        return None
    l_cm = s.get("custom_length_cm")
    w_cm = s.get("custom_width_cm")
    h_cm = s.get("custom_height_cm")
    p_kg = s.get("custom_max_payload_kg")
    if l_cm and w_cm and h_cm and p_kg:
        return CustomVehicleSpec(
            name=str(s.get("custom_vehicle_name") or "Custom Container"),
            length_cm=float(l_cm),
            width_cm=float(w_cm),
            height_cm=float(h_cm),
            max_payload_kg=float(p_kg),
        )
    return None


def _resolve_vehicle_for_op(
    target_vehicle_id: str,
    payload: Any | None,
    shipment_row: dict[str, Any] | None = None,
) -> tuple[VehicleBounds, CustomVehicleSpec | None]:
    explicit_custom = getattr(payload, "custom_vehicle", None) if payload else None
    if explicit_custom is None and payload is not None:
        p_l = getattr(payload, "length_cm", None)
        p_w = getattr(payload, "width_cm", None)
        p_h = getattr(payload, "height_cm", None)
        p_wt = getattr(payload, "max_payload_kg", None)
        if p_l and p_w and p_h and p_wt:
            explicit_custom = CustomVehicleSpec(
                name=(getattr(payload, "name", None) or "Custom Container").strip() or "Custom Container",
                length_cm=float(p_l),
                width_cm=float(p_w),
                height_cm=float(p_h),
                max_payload_kg=float(p_wt),
            )

    if target_vehicle_id == "custom" or explicit_custom is not None:
        execute(
            "INSERT OR IGNORE INTO vehicles (id, name, length_cm, width_cm, height_cm, max_payload_kg) VALUES ('custom', 'Custom Container', 300.0, 180.0, 180.0, 1500.0)",
            [],
        )
        spec = (
            explicit_custom
            or (_custom_spec_from_row(shipment_row) if shipment_row else None)
            or CustomVehicleSpec(
                name="Custom Container",
                length_cm=300.0,
                width_cm=180.0,
                height_cm=180.0,
                max_payload_kg=1500.0,
            )
        )
        return (
            VehicleBounds(
                id="custom",
                name=spec.name,
                length_cm=float(spec.length_cm),
                width_cm=float(spec.width_cm),
                height_cm=float(spec.height_cm),
                max_payload_kg=float(spec.max_payload_kg),
            ),
            spec,
        )

    vehicle = query_one(
        "SELECT id, name, length_cm, width_cm, height_cm, max_payload_kg FROM vehicles WHERE id = ?",
        [target_vehicle_id],
    )
    if not vehicle:
        raise HTTPException(status_code=404, detail=f"Vehicle '{target_vehicle_id}' not found.")
    return (
        VehicleBounds(
            id=vehicle["id"],
            name=vehicle["name"],
            length_cm=float(vehicle["length_cm"]),
            width_cm=float(vehicle["width_cm"]),
            height_cm=float(vehicle["height_cm"]),
            max_payload_kg=float(vehicle["max_payload_kg"]),
        ),
        None,
    )


@app.get("/api/shipments", response_model=list[ShipmentSummaryOut])
def list_shipments(
    current_user: dict[str, Any] = Depends(get_current_user),
) -> list[ShipmentSummaryOut]:
    user_uid = str(current_user.get("uid") or "").strip()
    if not user_uid or user_uid == "0000000000":
        return []

    shps = query_all(
        """
        SELECT s.id, s.title, s.vehicle_id, v.name AS vehicle_name, s.status, s.alignment_locked,
               s.created_by_uid, s.assigned_sender_uid, s.assigned_receiver_uid,
               s.total_stops, s.container_count,
               s.custom_vehicle_name, s.custom_length_cm, s.custom_width_cm, s.custom_height_cm, s.custom_max_payload_kg,
               s.stops_json, s.created_at
        FROM shipments s
        LEFT JOIN vehicles v ON v.id = s.vehicle_id
        ORDER BY s.created_at DESC
        """
    )
    pkgs = query_all(
        "SELECT id, shipment_id, stop_number, assigned_sender_uid, assigned_receiver_uid FROM packages"
    )
    pkgs_by_shp: dict[str, list[dict[str, Any]]] = {}
    for p in pkgs:
        pkgs_by_shp.setdefault(p["shipment_id"], []).append(p)

    out: list[ShipmentSummaryOut] = []
    for s in shps:
        shp_pkgs = pkgs_by_shp.get(s["id"], [])
        is_owner = _is_shipment_owner(s, user_uid)
        visible_pkgs = (
            shp_pkgs
            if is_owner
            else [p for p in shp_pkgs if _is_package_visible_to_user(p, user_uid)]
        )
        if not is_owner and not visible_pkgs:
            continue

        t_stops = max(1, int(s.get("total_stops") or 1))
        cfg = _parse_stops_config(s.get("stops_json"), t_stops)
        sc: dict[str, int] = {str(n): 0 for n in range(1, t_stops + 1)}
        for vp in visible_pkgs:
            k = str(vp["stop_number"])
            sc[k] = sc.get(k, 0) + 1
        c_spec = _custom_spec_from_row(s)
        out.append(
            ShipmentSummaryOut(
                id=s["id"],
                title=s["title"],
                vehicle_id=s["vehicle_id"],
                vehicle_name=(c_spec.name if c_spec else s.get("vehicle_name") or s["vehicle_id"]),
                status=s["status"],
                alignment_locked=bool(s["alignment_locked"]),
                assigned_sender_uid=s.get("assigned_sender_uid"),
                assigned_receiver_uid=s.get("assigned_receiver_uid"),
                total_stops=len(cfg),
                container_count=max(1, int(s.get("container_count") or 1)),
                custom_vehicle=c_spec,
                stops_config=cfg,
                created_at=_parse_iso_dt(s["created_at"]),
                package_count=len(visible_pkgs),
                stop_counts=sc,
            )
        )
    return out


@app.post("/api/shipments", response_model=ShipmentSummaryOut)
def create_shipment(
    payload: ShipmentCreateRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> ShipmentSummaryOut:
    veh_bounds, c_spec = _resolve_vehicle_for_op(payload.vehicle_id, payload)

    users_by_uid = _load_users_by_uid_map()
    s_uid = payload.assigned_sender_uid.strip() if payload.assigned_sender_uid else None
    r_uid = payload.assigned_receiver_uid.strip() if payload.assigned_receiver_uid else None
    if s_uid and not is_valid_10_digit_uid(s_uid):
        raise HTTPException(status_code=400, detail=f"Assigned Sender UID '{s_uid}' must be a valid 10-digit UID.")
    if r_uid and not is_valid_10_digit_uid(r_uid):
        raise HTTPException(status_code=400, detail=f"Assigned Receiver UID '{r_uid}' must be a valid 10-digit UID.")

    total_stops = max(1, payload.total_stops, len(payload.stops_config))
    raw_cfg = [
        StopConfigItem(
            stop_number=s.stop_number,
            city=s.city.strip() or f"Stop {s.stop_number}",
            receiver_uid=(s.receiver_uid.strip() if s.receiver_uid else None),
        )
        for s in payload.stops_config
    ]
    for s in raw_cfg:
        if s.receiver_uid and not is_valid_10_digit_uid(s.receiver_uid):
            raise HTTPException(
                status_code=400,
                detail=f"Stop {s.stop_number} Receiver UID '{s.receiver_uid}' must be a valid 10-digit UID.",
            )
    stops_cfg = _parse_stops_config(json.dumps([c.model_dump() for c in raw_cfg]), total_stops)

    existing = query_all("SELECT id FROM shipments")
    max_num = 0
    for row in existing:
        match = re.search(r"(\d+)$", row["id"])
        if match:
            max_num = max(max_num, int(match.group(1)))
    new_id = f"SHP-2026-{max_num + 1:04d}"
    now_iso = datetime.now(timezone.utc).isoformat()
    full_title = f"{new_id} · {payload.title.strip()}"
    stops_json_str = json.dumps([c.model_dump() for c in stops_cfg])
    creator_uid = str(current_user.get("uid") or "").strip()

    execute(
        """
        INSERT INTO shipments (
            id, title, vehicle_id, status, alignment_locked, created_by_uid,
            assigned_sender_uid, assigned_receiver_uid, total_stops, container_count,
            custom_vehicle_name, custom_length_cm, custom_width_cm, custom_height_cm, custom_max_payload_kg,
            stops_json, finalized_at, created_at
        ) VALUES (?, ?, ?, 'draft', 0, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, NULL, ?)
        """,
        [
            new_id,
            full_title,
            veh_bounds.id,
            creator_uid,
            s_uid,
            r_uid,
            total_stops,
            c_spec.name if c_spec else None,
            c_spec.length_cm if c_spec else None,
            c_spec.width_cm if c_spec else None,
            c_spec.height_cm if c_spec else None,
            c_spec.max_payload_kg if c_spec else None,
            stops_json_str,
            now_iso,
        ],
    )

    return ShipmentSummaryOut(
        id=new_id,
        title=full_title,
        vehicle_id=veh_bounds.id,
        vehicle_name=veh_bounds.name,
        status="draft",
        alignment_locked=False,
        assigned_sender_uid=s_uid,
        assigned_receiver_uid=r_uid,
        total_stops=total_stops,
        container_count=1,
        custom_vehicle=c_spec,
        stops_config=stops_cfg,
        created_at=_parse_iso_dt(now_iso),
        package_count=0,
        stop_counts={str(n): 0 for n in range(1, total_stops + 1)},
    )


@app.patch("/api/shipments/{shipment_id}/stops", response_model=ShipmentSummaryOut)
def update_shipment_stops(
    shipment_id: str,
    payload: ShipmentStopsUpdateRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> ShipmentSummaryOut:
    shipment, pkg_rows, _is_owner = _require_shipment_access(
        shipment_id, current_user, require_owner=True
    )
    veh_row = query_one("SELECT name FROM vehicles WHERE id = ?", [shipment["vehicle_id"]])

    for s in payload.stops_config:
        if s.receiver_uid and not is_valid_10_digit_uid(s.receiver_uid):
            raise HTTPException(
                status_code=400,
                detail=f"Stop {s.stop_number} Receiver UID '{s.receiver_uid}' must be a valid 10-digit UID.",
            )

    total_stops = max(1, payload.total_stops)
    stops_cfg = _parse_stops_config(
        json.dumps([c.model_dump() for c in payload.stops_config]),
        total_stops,
    )
    stops_json_str = json.dumps([c.model_dump() for c in stops_cfg])
    execute(
        "UPDATE shipments SET total_stops = ?, stops_json = ? WHERE id = ?",
        [total_stops, stops_json_str, shipment_id],
    )

    pkg_rows = query_all("SELECT stop_number FROM packages WHERE shipment_id = ?", [shipment_id])
    sc: dict[str, int] = {str(n): 0 for n in range(1, total_stops + 1)}
    for p in pkg_rows:
        k = str(p["stop_number"])
        sc[k] = sc.get(k, 0) + 1

    return ShipmentSummaryOut(
        id=shipment["id"],
        title=shipment["title"],
        vehicle_id=shipment["vehicle_id"],
        vehicle_name=(veh_row["name"] if veh_row else None) or shipment["vehicle_id"],
        status=shipment["status"],
        alignment_locked=bool(shipment["alignment_locked"]),
        assigned_sender_uid=shipment.get("assigned_sender_uid"),
        assigned_receiver_uid=shipment.get("assigned_receiver_uid"),
        total_stops=total_stops,
        container_count=max(1, int(shipment.get("container_count") or 1)),
        custom_vehicle=c_spec,
        stops_config=stops_cfg,
        created_at=_parse_iso_dt(shipment["created_at"]),
        package_count=len(pkg_rows),
        stop_counts=sc,
    )


@app.get("/api/shipments/{shipment_id}", response_model=ShipmentDetailOut)
def get_shipment_detail(
    shipment_id: str,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> ShipmentDetailOut:
    shipment, pkg_rows, is_owner = _require_shipment_access(
        shipment_id, current_user, require_owner=False
    )

    veh_bounds, c_spec = _resolve_vehicle_for_op(shipment["vehicle_id"], None, shipment)
    vehicle = {
        "id": veh_bounds.id,
        "name": veh_bounds.name,
        "length_cm": veh_bounds.length_cm,
        "width_cm": veh_bounds.width_cm,
        "height_cm": veh_bounds.height_cm,
        "max_payload_kg": veh_bounds.max_payload_kg,
    }

    users_by_id = _load_users_map()
    all_events = query_all(
        "SELECT * FROM scan_events WHERE shipment_id = ? ORDER BY timestamp DESC",
        [shipment_id],
    )
    visible_pkg_ids = {p["id"] for p in pkg_rows}
    event_rows = (
        all_events
        if is_owner
        else [ev for ev in all_events if ev["package_id"] in visible_pkg_ids]
    )

    latest_scan_map: dict[str, str] = {}
    for ev in event_rows:
        if ev["package_id"] not in latest_scan_map:
            latest_scan_map[ev["package_id"]] = _format_hms(ev["timestamp"])

    pkg_qr_map = {p["id"]: (p.get("qr_token") or p["id"]) for p in pkg_rows}

    max_pkg_stop = max((int(p["stop_number"]) for p in pkg_rows), default=1)
    total_stops = max(1, int(shipment.get("total_stops") or 1), max_pkg_stop)
    stops_cfg = _parse_stops_config(shipment.get("stops_json"), total_stops)

    stop_counts: list[StopCountOut] = []
    for stop_num in range(1, total_stops + 1):
        rcv_id, rcv_name = _stop_label_for(stop_num, stops_cfg)
        stop_pkgs = [p for p in pkg_rows if int(p["stop_number"]) == stop_num]
        verified = sum(
            1 for p in stop_pkgs if p["status"] not in ("expected", "missing", "damaged")
        )
        delivered = sum(1 for p in stop_pkgs if p["status"] == "delivered")
        missing = sum(1 for p in stop_pkgs if p["status"] == "missing")
        stop_counts.append(
            StopCountOut(
                stop_number=stop_num,
                receiver_id=rcv_id,
                receiver_name=rcv_name,
                total=len(stop_pkgs),
                verified=verified,
                delivered=delivered,
                missing=missing,
            )
        )

    return ShipmentDetailOut(
        id=shipment["id"],
        title=shipment["title"],
        vehicle_id=shipment["vehicle_id"],
        status=shipment["status"],
        alignment_locked=bool(shipment["alignment_locked"]),
        assigned_sender_uid=shipment.get("assigned_sender_uid"),
        assigned_receiver_uid=shipment.get("assigned_receiver_uid"),
        total_stops=total_stops,
        container_count=max(1, int(shipment.get("container_count") or 1)),
        custom_vehicle=c_spec,
        stops_config=stops_cfg,
        created_at=_parse_iso_dt(shipment["created_at"]),
        vehicle=VehicleOut(**vehicle),
        packages=[_row_to_package_out(p, users_by_id, latest_scan_map) for p in pkg_rows],
        scan_events=[_row_to_scan_out(e, users_by_id, pkg_qr_map) for e in event_rows],
        stop_counts=stop_counts,
    )


# ---------------------------------------------------------------------------
# Cargo Parsing (Gemini AI + CSV/Excel)
# ---------------------------------------------------------------------------

@app.post("/api/cargo/parse-text", response_model=CargoParseResponse)
def parse_cargo_text(
    payload: ParseTextRequest,
    _current_user: dict[str, Any] = Depends(get_current_user),
) -> CargoParseResponse:
    print(f"[API /api/cargo/parse-text] raw_text_len={len(payload.raw_text)}", flush=True)
    try:
        return parse_natural_language_text(payload.raw_text)
    except HTTPException:
        raise
    except Exception as exc:
        print(f"[API /api/cargo/parse-text Error] {exc!r}", flush=True)
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.post("/api/cargo/parse-file", response_model=CargoParseResponse)
async def parse_cargo_file(
    file: UploadFile = File(...),
    _current_user: dict[str, Any] = Depends(get_current_user),
) -> CargoParseResponse:
    filename = file.filename or "upload"
    lower_name = filename.lower()
    file_bytes = await file.read()
    print(
        f"[API /api/cargo/parse-file] filename={filename!r} size_bytes={len(file_bytes)}",
        flush=True,
    )
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        if lower_name.endswith(".pdf"):
            return parse_pdf_document(file_bytes, filename)
        if lower_name.endswith((".csv", ".xlsx", ".xls")):
            return parse_spreadsheet_file(file_bytes, filename)
    except HTTPException:
        raise
    except Exception as exc:
        print(f"[API /api/cargo/parse-file Error] {exc!r}", flush=True)
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    raise HTTPException(
        status_code=400,
        detail="Unsupported file type. Please upload a .csv, .xlsx, .xls, or .pdf manifest.",
    )


# ---------------------------------------------------------------------------
# Packages, 3D Optimization & Atomic Alignment Lock (Signed QR Generation)
# ---------------------------------------------------------------------------

@app.post("/api/shipments/{shipment_id}/packages/bulk", response_model=BulkPackagesResponse)
def bulk_create_packages(
    shipment_id: str,
    payload: BulkPackagesRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> BulkPackagesResponse:
    shipment, _existing_pkgs, _is_owner = _require_shipment_access(
        shipment_id, current_user, require_owner=True
    )

    stops_cfg = _parse_stops_config(
        shipment.get("stops_json"),
        int(shipment.get("total_stops") or 1),
    )
    stop_receiver_uid_map = {s.stop_number: s.receiver_uid for s in stops_cfg if s.receiver_uid}

    existing_ids = query_all("SELECT id FROM packages")
    max_num = 0
    for row in existing_ids:
        match = re.search(r"(\d+)$", row["id"])
        if match:
            max_num = max(max_num, int(match.group(1)))

    users_by_id = _load_users_map()
    users_by_uid = _load_users_by_uid_map()
    next_idx = max_num + 1

    insert_sql = """
        INSERT INTO packages (
            id, shipment_id, qr_token, sender_id, receiver_id, assigned_sender_uid, assigned_receiver_uid,
            stop_number, description, length_cm, width_cm, height_cm, weight_kg,
            fragile, keep_upright, stackable, status, load_step, pos_x, pos_y, pos_z, rot_l, rot_w, rot_h
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'expected', NULL, 0, 0, 0, ?, ?, ?)
    """
    stmts: list[tuple[str, list[Any]]] = []
    created_ids: list[str] = []

    shp_s_uid = shipment.get("assigned_sender_uid")
    shp_r_uid = shipment.get("assigned_receiver_uid")

    for row in payload.rows:
        row_sender_uid = (
            row.assigned_sender_uid.strip()
            if row.assigned_sender_uid and is_valid_10_digit_uid(row.assigned_sender_uid)
            else shp_s_uid
        )
        row_receiver_uid = (
            row.assigned_receiver_uid.strip()
            if row.assigned_receiver_uid and is_valid_10_digit_uid(row.assigned_receiver_uid)
            else (stop_receiver_uid_map.get(row.stop_number) or shp_r_uid)
        )
        if row_sender_uid and row_sender_uid in users_by_uid:
            sender_id = users_by_uid[row_sender_uid]["id"]
            assigned_s_uid = row_sender_uid
        elif row.sender_id in users_by_id:
            sender_id = row.sender_id
            assigned_s_uid = row_sender_uid or str(users_by_id[sender_id].get("uid") or "")
        else:
            sender_id = current_user["id"]
            assigned_s_uid = row_sender_uid or str(current_user.get("uid") or "")

        if row_receiver_uid and row_receiver_uid in users_by_uid:
            receiver_id = users_by_uid[row_receiver_uid]["id"]
            assigned_r_uid: str | None = row_receiver_uid
        else:
            receiver_id = current_user["id"]
            assigned_r_uid = row_receiver_uid or None

        for _ in range(row.quantity):
            pkg_id = f"PKG-{next_idx:03d}"
            created_ids.append(pkg_id)
            stmts.append(
                (
                    insert_sql,
                    [
                        pkg_id,
                        shipment_id,
                        sender_id,
                        receiver_id,
                        assigned_s_uid,
                        assigned_r_uid,
                        row.stop_number,
                        row.description.strip(),
                        row.length_cm,
                        row.width_cm,
                        row.height_cm,
                        row.weight_kg,
                        1 if row.fragile else 0,
                        1 if row.keep_upright else 0,
                        1 if row.stackable else 0,
                        row.length_cm,
                        row.width_cm,
                        row.height_cm,
                    ],
                )
            )
            next_idx += 1

    stmts.append(
        (
            "UPDATE shipments SET alignment_locked = 0, status = 'draft', finalized_at = NULL WHERE id = ?",
            [shipment_id],
        )
    )
    batch_execute(stmts)

    users_by_id = _load_users_map()
    placeholders = ",".join("?" for _ in created_ids)
    created_rows = query_all(
        f"SELECT * FROM packages WHERE id IN ({placeholders}) ORDER BY id ASC",
        created_ids,
    )
    return BulkPackagesResponse(
        created_count=len(created_rows),
        alignment_locked=False,
        packages=[_row_to_package_out(r, users_by_id) for r in created_rows],
    )


@app.post("/api/shipments/{shipment_id}/optimize", response_model=OptimizeResponse)
def optimize_shipment_load(
    shipment_id: str,
    payload: OptimizeRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> OptimizeResponse:
    shipment, db_pkgs, _is_owner = _require_shipment_access(
        shipment_id, current_user, require_owner=True
    )

    veh_bounds, c_spec = _resolve_vehicle_for_op(payload.vehicle_id, payload, shipment)
    target_veh_id = "custom" if c_spec is not None else veh_bounds.id

    users_by_id = _load_users_map()

    if payload.packages is not None:
        boxes = [
            OptimizerBoxInput(
                id=p.id,
                description=p.description,
                stop_number=p.stop_number,
                length_cm=p.length_cm,
                width_cm=p.width_cm,
                height_cm=p.height_cm,
                weight_kg=p.weight_kg,
                fragile=p.fragile,
                keep_upright=p.keep_upright,
                stackable=p.stackable,
                sender_id=p.sender_id,
                sender_name=p.sender_name or p.sender_id,
                receiver_id=p.receiver_id,
                receiver_name=p.receiver_name,
            )
            for p in payload.packages
        ]
    else:
        boxes = [
            OptimizerBoxInput(
                id=p["id"],
                description=p["description"],
                stop_number=int(p["stop_number"]),
                length_cm=float(p["length_cm"]),
                width_cm=float(p["width_cm"]),
                height_cm=float(p["height_cm"]),
                weight_kg=float(p["weight_kg"]),
                fragile=bool(p["fragile"]),
                keep_upright=bool(p["keep_upright"]),
                stackable=bool(p["stackable"]),
                sender_id=p["sender_id"],
                sender_name=users_by_id[p["sender_id"]]["organization"]
                if p["sender_id"] in users_by_id
                else p["sender_id"],
                receiver_id=p["receiver_id"],
                receiver_name=users_by_id[p["receiver_id"]]["organization"]
                if p["receiver_id"] in users_by_id
                else p["receiver_id"],
            )
            for p in db_pkgs
        ]

    result = optimize_multi_container_plan(
        boxes,
        veh_bounds,
        min_containers=payload.min_containers,
    )
    placed_by_id = {b["id"]: b for b in result["placed"]}
    c_count = max(1, int(result.get("container_count") or 1))
    is_locked = bool(shipment["alignment_locked"])

    stmts: list[tuple[str, list[Any]]] = []
    custom_cols = [
        c_spec.name if c_spec else None,
        c_spec.length_cm if c_spec else None,
        c_spec.width_cm if c_spec else None,
        c_spec.height_cm if c_spec else None,
        c_spec.max_payload_kg if c_spec else None,
    ]
    if not is_locked:
        stmts.append(
            (
                "UPDATE shipments SET vehicle_id = ?, container_count = ?, custom_vehicle_name = ?, custom_length_cm = ?, custom_width_cm = ?, custom_height_cm = ?, custom_max_payload_kg = ?, status = 'draft', finalized_at = NULL WHERE id = ?",
                [target_veh_id, c_count, *custom_cols, shipment_id],
            )
        )
    else:
        stmts.append(
            (
                "UPDATE shipments SET vehicle_id = ?, container_count = ?, custom_vehicle_name = ?, custom_length_cm = ?, custom_width_cm = ?, custom_height_cm = ?, custom_max_payload_kg = ? WHERE id = ?",
                [target_veh_id, c_count, *custom_cols, shipment_id],
            )
        )

    for pkg in db_pkgs:
        match = placed_by_id.get(pkg["id"])
        if match is not None:
            if is_locked:
                stmts.append(
                    (
                        "UPDATE packages SET container_index=?, load_step=?, pos_x=?, pos_y=?, pos_z=?, rot_w=?, rot_h=?, rot_l=? WHERE id=?",
                        [
                            match.get("container_index", 1),
                            match["load_step"],
                            match["pos_x"],
                            match["pos_y"],
                            match["pos_z"],
                            match["rot_w"],
                            match["rot_h"],
                            match["rot_l"],
                            pkg["id"],
                        ],
                    )
                )
            else:
                stmts.append(
                    (
                        "UPDATE packages SET qr_token=NULL, container_index=?, load_step=?, pos_x=?, pos_y=?, pos_z=?, rot_w=?, rot_h=?, rot_l=? WHERE id=?",
                        [
                            match.get("container_index", 1),
                            match["load_step"],
                            match["pos_x"],
                            match["pos_y"],
                            match["pos_z"],
                            match["rot_w"],
                            match["rot_h"],
                            match["rot_l"],
                            pkg["id"],
                        ],
                    )
                )
        else:
            if is_locked:
                stmts.append(
                    ("UPDATE packages SET container_index=1, load_step=NULL, pos_x=0, pos_y=0, pos_z=0 WHERE id=?", [pkg["id"]])
                )
            else:
                stmts.append(
                    (
                        "UPDATE packages SET qr_token=NULL, container_index=1, load_step=NULL, pos_x=0, pos_y=0, pos_z=0 WHERE id=?",
                        [pkg["id"]],
                    )
                )

    batch_execute(stmts)
    return OptimizeResponse.model_validate(result)


@app.post("/api/shipments/{shipment_id}/finalize-alignment", response_model=FinalizeAlignmentResponse)
def finalize_shipment_alignment(
    shipment_id: str,
    payload: FinalizeAlignmentRequest | None = None,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> FinalizeAlignmentResponse:
    shipment, pkg_rows, _is_owner = _require_shipment_access(
        shipment_id, current_user, require_owner=True
    )

    users_by_id = _load_users_map()
    users_by_uid = _load_users_by_uid_map()
    override_s_uid = (
        payload.assigned_sender_uid.strip()
        if payload and payload.assigned_sender_uid and is_valid_10_digit_uid(payload.assigned_sender_uid)
        else None
    )
    override_r_uid = (
        payload.assigned_receiver_uid.strip()
        if payload and payload.assigned_receiver_uid and is_valid_10_digit_uid(payload.assigned_receiver_uid)
        else None
    )

    target_vehicle_id = payload.vehicle_id if payload else shipment["vehicle_id"]
    veh_bounds, c_spec = _resolve_vehicle_for_op(target_vehicle_id, payload, shipment)
    final_veh_id = "custom" if c_spec is not None else veh_bounds.id

    if not pkg_rows:
        raise HTTPException(
            status_code=400,
            detail="Cannot finalize alignment on an empty shipment. Add draft cargo first.",
        )

    placed_map = {b.package_id: b for b in payload.placed_boxes} if payload else {}
    target_containers = max(
        1,
        int((payload.container_count if payload else None) or shipment.get("container_count") or 1),
    )
    if not placed_map:
        boxes = [
            OptimizerBoxInput(
                id=p["id"],
                description=p["description"],
                stop_number=int(p["stop_number"]),
                length_cm=float(p["length_cm"]),
                width_cm=float(p["width_cm"]),
                height_cm=float(p["height_cm"]),
                weight_kg=float(p["weight_kg"]),
                fragile=bool(p["fragile"]),
                keep_upright=bool(p["keep_upright"]),
                stackable=bool(p["stackable"]),
                sender_id=p["sender_id"],
            )
            for p in pkg_rows
        ]
        opt_res = optimize_multi_container_plan(boxes, veh_bounds, min_containers=target_containers)
        opt_by_id = {b["id"]: b for b in opt_res["placed"]}
        final_container_count = max(target_containers, int(opt_res.get("container_count") or 1))
    else:
        opt_by_id = {}
        max_c_placed = max((b.container_index for b in placed_map.values()), default=1)
        final_container_count = max(target_containers, max_c_placed)

    valid_placed_count = 0
    for pkg in pkg_rows:
        if pkg["id"] in placed_map:
            b = placed_map[pkg["id"]]
            if b.load_step >= 1 and b.rot_w > 0 and b.rot_h > 0 and b.rot_l > 0:
                valid_placed_count += 1
        elif pkg["id"] in opt_by_id:
            valid_placed_count += 1

    if valid_placed_count < 1:
        raise HTTPException(
            status_code=400,
            detail="At least one placed box with valid 3D coordinates is required to finalize alignment.",
        )

    now_dt = datetime.now(timezone.utc)
    now_iso = now_dt.isoformat()
    qr_generated_count = 0

    stmts: list[tuple[str, list[Any]]] = [
        (
            """
            UPDATE shipments
            SET vehicle_id = ?, alignment_locked = 1, status = 'finalized', container_count = ?,
                custom_vehicle_name = ?, custom_length_cm = ?, custom_width_cm = ?, custom_height_cm = ?, custom_max_payload_kg = ?,
                assigned_sender_uid = COALESCE(?, assigned_sender_uid),
                assigned_receiver_uid = COALESCE(?, assigned_receiver_uid),
                finalized_at = ?
            WHERE id = ?
            """,
            [
                final_veh_id,
                final_container_count,
                c_spec.name if c_spec else None,
                c_spec.length_cm if c_spec else None,
                c_spec.width_cm if c_spec else None,
                c_spec.height_cm if c_spec else None,
                c_spec.max_payload_kg if c_spec else None,
                override_s_uid,
                override_r_uid,
                now_iso,
                shipment_id,
            ],
        )
    ]

    for pkg in pkg_rows:
        box_input = placed_map.get(pkg["id"])
        opt_box = opt_by_id.get(pkg["id"])

        if box_input is not None:
            c_index = max(1, int(box_input.container_index or 1))
            load_step = box_input.load_step
            pos_x, pos_y, pos_z = box_input.pos_x, box_input.pos_y, box_input.pos_z
            rot_l, rot_w, rot_h = box_input.rot_l, box_input.rot_w, box_input.rot_h
            is_placed = True
        elif opt_box is not None:
            c_index = max(1, int(opt_box.get("container_index") or 1))
            load_step = opt_box["load_step"]
            pos_x, pos_y, pos_z = opt_box["pos_x"], opt_box["pos_y"], opt_box["pos_z"]
            rot_l, rot_w, rot_h = opt_box["rot_l"], opt_box["rot_w"], opt_box["rot_h"]
            is_placed = True
        else:
            c_index = 1
            load_step = None
            pos_x, pos_y, pos_z = 0.0, 0.0, 0.0
            rot_l = float(pkg["length_cm"])
            rot_w = float(pkg["width_cm"])
            rot_h = float(pkg["height_cm"])
            is_placed = False

        pkg_s_uid = (
            override_s_uid
            or pkg.get("assigned_sender_uid")
            or str(users_by_id.get(pkg["sender_id"], {}).get("uid") or "")
            or str(shipment.get("assigned_sender_uid") or "")
        )
        pkg_r_uid = (
            override_r_uid
            or str(pkg.get("assigned_receiver_uid") or "").strip()
            or str(shipment.get("assigned_receiver_uid") or "").strip()
        )
        if pkg_r_uid.upper() == "NONE":
            pkg_r_uid = ""
        pkg_sender_id = users_by_uid[pkg_s_uid]["id"] if pkg_s_uid in users_by_uid else pkg["sender_id"]
        pkg_receiver_id = users_by_uid[pkg_r_uid]["id"] if pkg_r_uid in users_by_uid else pkg["receiver_id"]

        if is_placed:
            signed_token = generate_signed_qr_token(
                shipment_id,
                pkg["id"],
                int(pkg["stop_number"]),
                sender_uid=pkg_s_uid or "0000000000",
                receiver_uid=pkg_r_uid or None,
            )
            qr_generated_count += 1
        else:
            signed_token = None

        stmts.append(
            (
                """
                UPDATE packages
                SET qr_token = ?, sender_id = ?, receiver_id = ?, assigned_sender_uid = ?, assigned_receiver_uid = ?,
                    container_index = ?, load_step = ?, pos_x = ?, pos_y = ?, pos_z = ?, rot_l = ?, rot_w = ?, rot_h = ?
                WHERE id = ?
                """,
                [
                    signed_token,
                    pkg_sender_id,
                    pkg_receiver_id,
                    pkg_s_uid or None,
                    pkg_r_uid or None,
                    c_index,
                    load_step,
                    pos_x,
                    pos_y,
                    pos_z,
                    rot_l,
                    rot_w,
                    rot_h,
                    pkg["id"],
                ],
            )
        )

    batch_execute(stmts)

    users_by_id = _load_users_map()
    refreshed = query_all("SELECT * FROM packages WHERE shipment_id = ? ORDER BY id ASC", [shipment_id])
    return FinalizeAlignmentResponse(
        status="finalized",
        qr_generated_count=qr_generated_count,
        shipment_id=shipment_id,
        finalized_at=now_dt,
        alignment_locked=True,
        finalized_count=qr_generated_count,
        packages=[_row_to_package_out(p, users_by_id) for p in refreshed],
    )


@app.post("/api/shipments/{shipment_id}/unlock-alignment")
def unlock_shipment_alignment(
    shipment_id: str,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, object]:
    _require_shipment_access(shipment_id, current_user, require_owner=True)

    batch_execute(
        [
            (
                "UPDATE shipments SET alignment_locked = 0, status = 'draft', finalized_at = NULL WHERE id = ?",
                [shipment_id],
            ),
            ("UPDATE packages SET qr_token = NULL WHERE shipment_id = ?", [shipment_id]),
        ]
    )
    return {"shipment_id": shipment_id, "alignment_locked": False}


# ---------------------------------------------------------------------------
# Signed QR PNG Labels, RBAC Scan Verification & Chain-of-Custody
# ---------------------------------------------------------------------------

@app.get("/api/packages/{package_id}/qr")
def download_package_qr_label(package_id: str) -> Response:
    pkg = query_one("SELECT * FROM packages WHERE id = ?", [package_id])
    if not pkg:
        raise HTTPException(status_code=404, detail=f"Package '{package_id}' not found.")
    if not pkg.get("qr_token"):
        raise HTTPException(
            status_code=400,
            detail="QR token has not been generated yet. Finalize container alignment first.",
        )

    users_by_id = _load_users_map()
    sender_name, receiver_name, _, _ = _resolve_party_names(pkg, users_by_id)
    png_bytes = generate_qr_label_png(pkg, receiver_name=receiver_name, sender_name=sender_name)
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Content-Disposition": f'inline; filename="{package_id}_qr_label.png"'},
    )


@app.post("/api/scans/verify", response_model=VerifyScanResponse)
def verify_signed_qr_scan(
    payload: VerifyScanV2Request,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> VerifyScanResponse:
    cp_norm = payload.checkpoint.strip().lower()
    # For intermediate hub checkpoints (warehouse_in / loaded / transit / unloaded), enforce role RBAC up front;
    # for depart/collected and delivered/received, verify package first so wrong-UID attempts log exact package mismatch.
    if cp_norm not in ("depart", "collected", "collection", "delivered", "received"):
        enforce_checkpoint_rbac(current_user["role"], cp_norm)

    shipment, _visible_pkgs, _is_owner = _require_shipment_access(
        payload.shipment_id, current_user, require_owner=False
    )
    if not bool(shipment["alignment_locked"]):
        raise HTTPException(
            status_code=400,
            detail="Finalize container alignment in Load Studio before verifying QR scans.",
        )

    checkpoint_status_map = {
        "depart": "collected",
        "collection": "collected",
        "collected": "collected",
        "warehouse_in": "collected",
        "loaded": "loaded",
        "transit": "in_transit",
        "unloaded": "in_transit",
        "received": "delivered",
        "delivered": "delivered",
    }

    now_iso = datetime.now(timezone.utc).isoformat()
    evt_id = f"EVT-{secrets.token_hex(4).upper()}"
    actor_user_id = current_user["id"]
    users_by_id = _load_users_map()
    raw_token = payload.qr_token_or_id.strip()

    def _insert_scan_event(
        package_id: str,
        status: str,
        review_status: str,
        note: str,
    ) -> dict[str, Any]:
        execute(
            """
            INSERT INTO scan_events (
                id, package_id, shipment_id, user_id, checkpoint, status, review_status, note, timestamp
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                evt_id,
                package_id,
                payload.shipment_id,
                actor_user_id,
                payload.checkpoint,
                status,
                review_status,
                note,
                now_iso,
            ],
        )
        return {
            "id": evt_id,
            "package_id": package_id,
            "shipment_id": payload.shipment_id,
            "user_id": actor_user_id,
            "checkpoint": payload.checkpoint,
            "status": status,
            "review_status": review_status,
            "note": note,
            "timestamp": now_iso,
        }

    # 2. Verify HMAC-SHA256 signature on token
    sig_ok, claims = verify_signed_qr_token(raw_token)
    if payload.simulation_kind == "invalid_signature" or not sig_ok or claims is None:
        pkg_label = (claims["package_id"] if claims else None) or raw_token[:24] or "TAMPERED"
        note = f"HMAC-SHA256 signature verification failed for token '{raw_token[:48]}' at {payload.checkpoint}."
        ev_row = _insert_scan_event(pkg_label, "invalid_signature", "open", note)
        return VerifyScanResponse(
            ok=False,
            tone="red",
            headline="Tampered QR · Invalid Signature",
            detail="HMAC-SHA256 check failed. Event logged to Turso security audit trail.",
            package_id=None,
            package=None,
            scan_event=_row_to_scan_out(ev_row, users_by_id, {pkg_label: raw_token}),
        )

    # 3. Check shipment membership
    if claims["shipment_id"] != payload.shipment_id or payload.simulation_kind == "unexpected":
        note = (
            f"Unexpected package {claims['package_id']} (manifested for {claims['shipment_id']}) "
            f"scanned on {payload.shipment_id} at {payload.checkpoint}."
        )
        ev_row = _insert_scan_event(claims["package_id"], "unexpected", "open", note)
        return VerifyScanResponse(
            ok=False,
            tone="red",
            headline=f"Unexpected QR · {claims['package_id']}",
            detail=f"Token belongs to {claims['shipment_id']}, not {payload.shipment_id}.",
            package_id=None,
            package=None,
            scan_event=_row_to_scan_out(ev_row, users_by_id, {claims["package_id"]: raw_token}),
        )

    pkg = query_one(
        "SELECT * FROM packages WHERE id = ? AND shipment_id = ?",
        [claims["package_id"], payload.shipment_id],
    )
    if not pkg or pkg.get("qr_token") != raw_token:
        note = f"QR token for {claims['package_id']} does not match active locked manifest in Turso."
        ev_row = _insert_scan_event(claims["package_id"], "unexpected", "open", note)
        return VerifyScanResponse(
            ok=False,
            tone="red",
            headline=f"Unrecognized Manifest QR · {claims['package_id']}",
            detail="Signed token is not active in this locked shipment.",
            package_id=None,
            package=None,
            scan_event=_row_to_scan_out(ev_row, users_by_id, {claims["package_id"]: raw_token}),
        )

    # 4. Strict Sender / Receiver 10-digit UID checkpoint enforcement
    actor_uid = str(current_user.get("uid") or "")
    pkg_sender_uid = str(
        pkg.get("assigned_sender_uid")
        or (claims.get("sender_uid") if claims else None)
        or users_by_id.get(pkg["sender_id"], {}).get("uid")
        or ""
    )
    pkg_receiver_uid = str(
        pkg.get("assigned_receiver_uid")
        or (claims.get("receiver_uid") if claims else None)
        or ""
    ).strip()
    if pkg_receiver_uid.upper() == "NONE":
        pkg_receiver_uid = ""

    if cp_norm in ("depart", "collected", "collection"):
        if not pkg_sender_uid or actor_uid != pkg_sender_uid:
            deny_note = (
                f"Depart scan denied: assigned to Sender UID {pkg_sender_uid}, "
                f"but scanned by UID {actor_uid}"
            )
            _insert_scan_event(pkg["id"], "unauthorized_sender", "open", deny_note)
            raise HTTPException(status_code=403, detail=deny_note)

    if cp_norm in ("delivered", "received"):
        # When Receiver UID is left blank/optional (cargo/warehouse delivery), allow authorized user verification cleanly.
        if pkg_receiver_uid and actor_uid != pkg_receiver_uid:
            deny_note = (
                f"Receive scan denied: assigned to Receiver UID {pkg_receiver_uid}, "
                f"but scanned by UID {actor_uid}"
            )
            _insert_scan_event(pkg["id"], "unauthorized_receiver", "open", deny_note)
            raise HTTPException(status_code=403, detail=deny_note)

    # 5. Check stop / receiver mismatch
    if payload.simulation_kind == "wrong_stop" or int(claims["stop_number"]) != int(pkg["stop_number"]):
        note = (
            f"Wrong stop alert: {pkg['id']} is assigned to Stop {pkg['stop_number']} "
            f"but was scanned out-of-sequence at {payload.checkpoint}."
        )
        execute("UPDATE packages SET status = 'unexpected' WHERE id = ?", [pkg["id"]])
        pkg["status"] = "unexpected"
        ev_row = _insert_scan_event(pkg["id"], "wrong_stop", "open", note)
        return VerifyScanResponse(
            ok=False,
            tone="red",
            headline=f"Wrong Stop Alert · {pkg['id']}",
            detail=f"Manifested for Stop {pkg['stop_number']}. Flagged in Turso custody log.",
            package_id=pkg["id"],
            package=_row_to_package_out(pkg, users_by_id, {pkg["id"]: _format_hms(now_iso)}),
            scan_event=_row_to_scan_out(ev_row, users_by_id, {pkg["id"]: raw_token}),
        )

    # 5. Check duplicate scan at same checkpoint
    prior_verified = query_one(
        """
        SELECT id FROM scan_events
        WHERE package_id = ? AND shipment_id = ? AND checkpoint = ? AND status = 'verified'
        LIMIT 1
        """,
        [pkg["id"], payload.shipment_id, payload.checkpoint],
    )
    if payload.simulation_kind == "duplicate" or prior_verified is not None:
        note = f"Duplicate scan blocked: {pkg['id']} already verified at checkpoint '{payload.checkpoint}'."
        ev_row = _insert_scan_event(pkg["id"], "duplicate", "open", note)
        return VerifyScanResponse(
            ok=False,
            tone="amber",
            headline=f"Duplicate Scan Warning · {pkg['id']}",
            detail=f"Already verified at '{payload.checkpoint.replace('_', ' ')}'. Duplicate logged.",
            package_id=pkg["id"],
            package=_row_to_package_out(pkg, users_by_id, {pkg["id"]: _format_hms(now_iso)}),
            scan_event=_row_to_scan_out(ev_row, users_by_id, {pkg["id"]: raw_token}),
        )

    # 6. Valid verified scan -> update package status & record audit event atomically
    next_status = checkpoint_status_map.get(payload.checkpoint, "loaded")
    note = f"HMAC-SHA256 verified by {current_user['name']} ({current_user['role']}) at {payload.checkpoint.replace('_', ' ')}."
    batch_execute(
        [
            ("UPDATE packages SET status = ? WHERE id = ?", [next_status, pkg["id"]]),
            (
                """
                INSERT INTO scan_events (
                    id, package_id, shipment_id, user_id, checkpoint, status, review_status, note, timestamp
                ) VALUES (?, ?, ?, ?, ?, 'verified', 'resolved', ?, ?)
                """,
                [evt_id, pkg["id"], payload.shipment_id, actor_user_id, payload.checkpoint, note, now_iso],
            ),
        ]
    )
    pkg["status"] = next_status
    ev_row = {
        "id": evt_id,
        "package_id": pkg["id"],
        "shipment_id": payload.shipment_id,
        "user_id": actor_user_id,
        "checkpoint": payload.checkpoint,
        "status": "verified",
        "review_status": "resolved",
        "note": note,
        "timestamp": now_iso,
    }
    return VerifyScanResponse(
        ok=True,
        tone="emerald",
        headline=f"Verified Signed QR · {pkg['id']}",
        detail=f"{pkg['description']} updated to {next_status.replace('_', ' ')}.",
        package_id=pkg["id"],
        package=_row_to_package_out(pkg, users_by_id, {pkg["id"]: _format_hms(now_iso)}),
        scan_event=_row_to_scan_out(ev_row, users_by_id, {pkg["id"]: raw_token}),
    )


@app.get("/api/shipments/{shipment_id}/custody", response_model=CustodyResponse)
def get_shipment_custody(
    shipment_id: str,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> CustodyResponse:
    shipment, pkg_rows, is_owner = _require_shipment_access(
        shipment_id, current_user, require_owner=False
    )

    users_by_id = _load_users_map()
    all_events = query_all(
        "SELECT * FROM scan_events WHERE shipment_id = ? ORDER BY timestamp DESC",
        [shipment_id],
    )
    visible_pkg_ids = {p["id"] for p in pkg_rows}
    event_rows = (
        all_events
        if is_owner
        else [ev for ev in all_events if ev["package_id"] in visible_pkg_ids]
    )

    pkg_map = {p["id"]: p for p in pkg_rows}
    pkg_qr_map = {p["id"]: (p.get("qr_token") or p["id"]) for p in pkg_rows}

    timelines: dict[str, list[ScanEventOut]] = {}
    for ev in event_rows:
        out = _row_to_scan_out(ev, users_by_id, pkg_qr_map)
        timelines.setdefault(ev["package_id"], []).append(out)

    discrepancies = _build_discrepancy_items(event_rows, pkg_map, users_by_id)

    max_pkg_stop = max((int(p["stop_number"]) for p in pkg_rows), default=1)
    total_stops = max(1, int(shipment.get("total_stops") or 1), max_pkg_stop)
    stops_cfg = _parse_stops_config(shipment.get("stops_json"), total_stops)

    stop_summary: list[CustodyStopSummaryOut] = []
    for stop_num in range(1, total_stops + 1):
        rcv_id, rcv_name = _stop_label_for(stop_num, stops_cfg)
        s_pkgs = [p for p in pkg_rows if int(p["stop_number"]) == stop_num]
        delivered = sum(1 for p in s_pkgs if p["status"] == "delivered")
        missing = sum(1 for p in s_pkgs if p["status"] == "missing")
        stop_summary.append(
            CustodyStopSummaryOut(
                stop_number=stop_num,
                receiver_id=rcv_id,
                receiver_name=rcv_name,
                total=len(s_pkgs),
                delivered=delivered,
                missing=missing,
                short_delivered=max(0, len(s_pkgs) - delivered),
            )
        )

    return CustodyResponse(
        shipment_id=shipment_id,
        timelines=timelines,
        discrepancies=discrepancies,
        stop_summary=stop_summary,
    )


@app.patch("/api/discrepancies/{event_id}")
def update_discrepancy_review_status(
    event_id: str,
    payload: DiscrepancyReviewUpdateRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    clean_id = event_id.removeprefix("DISC-")
    ev = query_one("SELECT id, shipment_id FROM scan_events WHERE id = ?", [clean_id])
    if not ev:
        raise HTTPException(status_code=404, detail=f"Scan event '{clean_id}' not found.")
    _require_shipment_access(ev["shipment_id"], current_user, require_owner=False)

    execute(
        "UPDATE scan_events SET review_status = ? WHERE id = ?",
        [payload.review_status, clean_id],
    )
    return {"event_id": clean_id, "review_status": payload.review_status}


@app.patch("/api/packages/{package_id}", response_model=PackageOut)
def update_package(
    package_id: str,
    payload: PackageUpdateRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> PackageOut:
    pkg = query_one("SELECT * FROM packages WHERE id = ?", [package_id])
    if not pkg:
        raise HTTPException(status_code=404, detail=f"Package '{package_id}' not found.")
    _require_shipment_access(pkg["shipment_id"], current_user, require_owner=True)

    update_data = payload.model_dump(exclude_unset=True)
    if not update_data:
        return _row_to_package_out(pkg, _load_users_map())

    users_by_uid = _load_users_by_uid_map()
    if update_data.get("assigned_sender_uid") in users_by_uid:
        update_data["sender_id"] = users_by_uid[update_data["assigned_sender_uid"]]["id"]
    if update_data.get("assigned_receiver_uid") in users_by_uid:
        update_data["receiver_id"] = users_by_uid[update_data["assigned_receiver_uid"]]["id"]

    assignments: list[str] = []
    params: list[Any] = []
    for k, v in update_data.items():
        assignments.append(f"{k} = ?")
        params.append(1 if isinstance(v, bool) and v else (0 if isinstance(v, bool) else v))
    params.append(package_id)

    execute(f"UPDATE packages SET {', '.join(assignments)} WHERE id = ?", params)
    updated = query_one("SELECT * FROM packages WHERE id = ?", [package_id])
    assert updated is not None
    return _row_to_package_out(updated, _load_users_map())


@app.delete("/api/packages/{package_id}")
def delete_package(
    package_id: str,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    pkg = query_one("SELECT id, shipment_id FROM packages WHERE id = ?", [package_id])
    if not pkg:
        raise HTTPException(status_code=404, detail=f"Package '{package_id}' not found.")
    _require_shipment_access(pkg["shipment_id"], current_user, require_owner=True)
    execute("DELETE FROM packages WHERE id = ?", [package_id])
    return {"status": "deleted", "package_id": package_id}


# ---------------------------------------------------------------------------
# Phase 5: Smart Truck Recommendation & CSV Exports
# ---------------------------------------------------------------------------

@app.post(
    "/api/shipments/{shipment_id}/recommend-vehicle",
    response_model=list[VehicleRecommendationOut],
)
def recommend_vehicle_for_shipment(
    shipment_id: str,
    payload: RecommendVehicleRequest | None = None,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> list[VehicleRecommendationOut]:
    _require_shipment_access(shipment_id, current_user, require_owner=True)

    vehicles = query_all(
        """
        SELECT id, name, length_cm, width_cm, height_cm, max_payload_kg
        FROM vehicles
        WHERE id != 'custom'
        ORDER BY (length_cm * width_cm * height_cm) ASC
        """
    )
    if not vehicles:
        raise HTTPException(status_code=404, detail="No fleet vehicles configured.")

    users_by_id = _load_users_map()
    if payload is not None and payload.packages is not None:
        boxes = [
            OptimizerBoxInput(
                id=p.id,
                description=p.description,
                stop_number=p.stop_number,
                length_cm=p.length_cm,
                width_cm=p.width_cm,
                height_cm=p.height_cm,
                weight_kg=p.weight_kg,
                fragile=p.fragile,
                keep_upright=p.keep_upright,
                stackable=p.stackable,
                sender_id=p.sender_id,
                sender_name=p.sender_name or p.sender_id,
                receiver_id=p.receiver_id,
                receiver_name=p.receiver_name,
            )
            for p in payload.packages
        ]
    else:
        db_pkgs = query_all(
            "SELECT * FROM packages WHERE shipment_id = ? ORDER BY id ASC",
            [shipment_id],
        )
        boxes = [
            OptimizerBoxInput(
                id=p["id"],
                description=p["description"],
                stop_number=int(p["stop_number"]),
                length_cm=float(p["length_cm"]),
                width_cm=float(p["width_cm"]),
                height_cm=float(p["height_cm"]),
                weight_kg=float(p["weight_kg"]),
                fragile=bool(p["fragile"]),
                keep_upright=bool(p["keep_upright"]),
                stackable=bool(p["stackable"]),
                sender_id=p["sender_id"],
                sender_name=users_by_id[p["sender_id"]]["organization"]
                if p["sender_id"] in users_by_id
                else p["sender_id"],
                receiver_id=p["receiver_id"],
                receiver_name=users_by_id[p["receiver_id"]]["organization"]
                if p["receiver_id"] in users_by_id
                else p["receiver_id"],
            )
            for p in db_pkgs
        ]

    candidates: list[VehicleRecommendationOut] = []
    recommended_chosen = False

    for v in vehicles:
        vb = VehicleBounds(
            id=v["id"],
            name=v["name"],
            length_cm=float(v["length_cm"]),
            width_cm=float(v["width_cm"]),
            height_cm=float(v["height_cm"]),
            max_payload_kg=float(v["max_payload_kg"]),
        )
        res = optimize_load_plan(boxes, vb)
        metrics = res["metrics"]
        placed_count = int(metrics["placed_count"])
        unplaced_count = int(metrics["unplaced_count"])
        total_weight = float(metrics["total_weight_kg"])
        payload_pct = (
            round((total_weight / vb.max_payload_kg) * 100.0, 1)
            if vb.max_payload_kg > 0
            else 0.0
        )
        fits_all = (
            unplaced_count == 0
            and placed_count == len(boxes)
            and total_weight <= vb.max_payload_kg + 1e-4
        )
        is_recommended = False
        if fits_all and not recommended_chosen:
            is_recommended = True
            recommended_chosen = True

        candidates.append(
            VehicleRecommendationOut(
                vehicle_id=vb.id,
                vehicle_name=vb.name,
                length_cm=vb.length_cm,
                width_cm=vb.width_cm,
                height_cm=vb.height_cm,
                max_payload_kg=vb.max_payload_kg,
                fits_all=fits_all,
                recommended=is_recommended,
                placed_count=placed_count,
                unplaced_count=unplaced_count,
                volume_utilization_pct=float(metrics["volume_utilization_pct"]),
                payload_utilization_pct=payload_pct,
                total_weight_kg=total_weight,
                warnings=list(metrics["warnings"]),
            )
        )

    return candidates


@app.get("/api/shipments/{shipment_id}/export/manifest-csv")
def export_shipment_manifest_csv(
    shipment_id: str,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    _shipment, visible_pkgs, is_owner = _require_shipment_access(
        shipment_id, current_user, require_owner=False
    )

    users_by_id = _load_users_map()
    if is_owner:
        pkg_rows = query_all(
            """
            SELECT * FROM packages
            WHERE shipment_id = ?
            ORDER BY COALESCE(container_index, 1) ASC, COALESCE(load_step, 999999) ASC, id ASC
            """,
            [shipment_id],
        )
    else:
        pkg_rows = sorted(
            visible_pkgs,
            key=lambda p: (
                int(p.get("container_index") or 1),
                int(p["load_step"]) if p.get("load_step") is not None else 999999,
                p["id"],
            ),
        )

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Load Step",
            "Package ID",
            "QR Token",
            "Sender",
            "Receiver",
            "Stop #",
            "Description",
            "L (cm)",
            "W (cm)",
            "H (cm)",
            "Weight (kg)",
            "Fragile",
            "Keep Upright",
            "Stackable",
            "Pos X",
            "Pos Y",
            "Pos Z",
            "Status",
        ]
    )
    for p in pkg_rows:
        sender_name, receiver_name, _, _ = _resolve_party_names(p, users_by_id)
        writer.writerow(
            [
                p["load_step"] if p.get("load_step") is not None else "",
                p["id"],
                p.get("qr_token") or "PENDING",
                sender_name,
                receiver_name,
                p["stop_number"],
                p["description"],
                p["length_cm"],
                p["width_cm"],
                p["height_cm"],
                p["weight_kg"],
                bool(p["fragile"]),
                bool(p["keep_upright"]),
                bool(p["stackable"]),
                p["pos_x"],
                p["pos_y"],
                p["pos_z"],
                p["status"],
            ]
        )

    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{shipment_id}_manifest.csv"'
        },
    )


@app.get("/api/shipments/{shipment_id}/export/audit-csv")
def export_shipment_audit_csv(
    shipment_id: str,
    current_user: dict[str, Any] = Depends(get_current_user),
) -> Response:
    _shipment, pkg_rows, is_owner = _require_shipment_access(
        shipment_id, current_user, require_owner=False
    )

    users_by_id = _load_users_map()
    all_events = query_all(
        "SELECT * FROM scan_events WHERE shipment_id = ? ORDER BY timestamp DESC",
        [shipment_id],
    )
    visible_pkg_ids = {p["id"] for p in pkg_rows}
    event_rows = (
        all_events
        if is_owner
        else [ev for ev in all_events if ev["package_id"] in visible_pkg_ids]
    )

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "Timestamp",
            "Package ID",
            "Checkpoint",
            "User Role",
            "Status",
            "Review Status",
            "Note",
        ]
    )
    for ev in event_rows:
        actor = users_by_id.get(ev["user_id"])
        role = str(actor["role"]).capitalize() if actor else "Unknown"
        writer.writerow(
            [
                _format_ts(ev["timestamp"]),
                ev["package_id"],
                ev["checkpoint"],
                role,
                ev["status"],
                ev.get("review_status") or "open",
                ev.get("note") or "",
            ]
        )

    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{shipment_id}_audit_log.csv"'
        },
    )
