from contextlib import contextmanager
import threading
from typing import Any, Iterator

from libsql_client.hrana.convert import (
    _batch_results_from_proto,
    _batch_to_proto,
    _result_set_from_proto,
    _stmt_to_proto,
)
import requests
from sqlalchemy.orm import DeclarativeBase

from config import TURSO_AUTH_TOKEN, TURSO_DATABASE_URL


class Base(DeclarativeBase):
    """SQLAlchemy ORM declarative base for table models."""

_db_lock = threading.Lock()
_http_session: requests.Session | None = None


class TursoQueryError(RuntimeError):
    """Raised when Turso returns an HTTP or Hrana SQL error."""


def _http_turso_url(raw_url: str) -> str:
    url = raw_url.strip().rstrip("/")
    if url.startswith("libsql://"):
        return "https://" + url[len("libsql://") :]
    return url


def _require_turso_config() -> tuple[str, str]:
    if not TURSO_DATABASE_URL or not TURSO_AUTH_TOKEN:
        raise RuntimeError(
            "TURSO_DATABASE_URL and TURSO_AUTH_TOKEN must be configured in backend/.env."
        )
    return _http_turso_url(TURSO_DATABASE_URL), TURSO_AUTH_TOKEN


def _get_session() -> requests.Session:
    global _http_session
    if _http_session is None:
        _http_session = requests.Session()
    return _http_session


class _HranaV2SyncClient:
    """Synchronous Turso client speaking official Hrana HTTP v2 (/v2/pipeline)."""

    def __init__(self, base_url: str, auth_token: str) -> None:
        self._pipeline_url = f"{base_url}/v2/pipeline"
        self._headers = {
            "Authorization": f"Bearer {auth_token}",
            "Content-Type": "application/json",
        }

    def _post_pipeline(self, requests_list: list[dict[str, Any]]) -> list[dict[str, Any]]:
        session = _get_session()
        resp = session.post(
            self._pipeline_url,
            headers=self._headers,
            json={"requests": [*requests_list, {"type": "close"}]},
            timeout=20,
        )
        if not resp.ok:
            detail = resp.text[:400]
            try:
                err_json = resp.json()
                if isinstance(err_json, dict):
                    detail = (
                        err_json.get("error")
                        or err_json.get("message")
                        or str(err_json)
                    )
            except Exception:
                pass
            raise TursoQueryError(f"Turso HTTP {resp.status_code}: {detail}")

        data = resp.json()
        if not isinstance(data, dict) or "results" not in data:
            raise TursoQueryError(f"Unexpected Turso pipeline response: {data!r}")

        results = data["results"]
        for item in results:
            if item.get("type") == "error":
                err = item.get("error") or {}
                code = err.get("code") or "TURSO_ERROR"
                msg = err.get("message") or str(err)
                raise TursoQueryError(f"{code}: {msg}")
        return list(results)

    def execute(self, sql: str, params: list[Any] | tuple[Any, ...] = ()) -> Any:
        stmt_proto = _stmt_to_proto(sql, list(params))
        results = self._post_pipeline([{"type": "execute", "stmt": stmt_proto}])
        first = results[0]
        inner = (first.get("response") or {}).get("result")
        if inner is None:
            raise TursoQueryError(f"Missing execute result in Turso response: {first!r}")
        return _result_set_from_proto(inner)

    def batch(self, statements: list[tuple[str, list[Any] | tuple[Any, ...]]]) -> list[Any]:
        batch_proto = _batch_to_proto([(sql, list(params)) for sql, params in statements])
        results = self._post_pipeline([{"type": "batch", "batch": batch_proto}])
        first = results[0]
        inner = (first.get("response") or {}).get("result")
        if inner is None:
            raise TursoQueryError(f"Missing batch result in Turso response: {first!r}")
        return list(_batch_results_from_proto(inner, len(statements)))

    def close(self) -> None:
        pass


@contextmanager
def get_turso_client() -> Iterator[_HranaV2SyncClient]:
    url, token = _require_turso_config()
    client = _HranaV2SyncClient(base_url=url, auth_token=token)
    try:
        yield client
    finally:
        client.close()


def _result_to_dicts(rs: Any) -> list[dict[str, Any]]:
    cols = list(getattr(rs, "columns", []) or [])
    rows = getattr(rs, "rows", []) or []
    out: list[dict[str, Any]] = []
    for row in rows:
        item: dict[str, Any] = {}
        for idx, col in enumerate(cols):
            item[col] = row[idx]
        out.append(item)
    return out


def query_all(sql: str, params: list[Any] | tuple[Any, ...] = ()) -> list[dict[str, Any]]:
    with _db_lock:
        with get_turso_client() as client:
            rs = client.execute(sql, list(params))
            return _result_to_dicts(rs)


def query_one(sql: str, params: list[Any] | tuple[Any, ...] = ()) -> dict[str, Any] | None:
    rows = query_all(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: list[Any] | tuple[Any, ...] = ()) -> int:
    with _db_lock:
        with get_turso_client() as client:
            rs = client.execute(sql, list(params))
            return int(getattr(rs, "rows_affected", 0) or 0)


def batch_execute(statements: list[tuple[str, list[Any] | tuple[Any, ...]]]) -> list[Any]:
    """Execute SQL statements atomically in a single Turso Hrana v2 batch transaction."""
    if not statements:
        return []
    with _db_lock:
        with get_turso_client() as client:
            return client.batch(statements)


def init_schema() -> None:
    """Idempotently ensure all 5 core tables and columns exist in Turso."""
    ddl_statements: list[tuple[str, list[Any]]] = [
        (
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                uid TEXT UNIQUE,
                name TEXT NOT NULL,
                email TEXT UNIQUE,
                organization TEXT NOT NULL,
                role TEXT NOT NULL,
                auth_provider TEXT NOT NULL DEFAULT 'email',
                email_verified INTEGER NOT NULL DEFAULT 0,
                password_hash TEXT,
                created_at TEXT
            )
            """,
            [],
        ),
        (
            """
            CREATE TABLE IF NOT EXISTS vehicles (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                length_cm REAL NOT NULL,
                width_cm REAL NOT NULL,
                height_cm REAL NOT NULL,
                max_payload_kg REAL NOT NULL
            )
            """,
            [],
        ),
        (
            """
            CREATE TABLE IF NOT EXISTS shipments (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                vehicle_id TEXT NOT NULL REFERENCES vehicles(id),
                status TEXT NOT NULL DEFAULT 'draft',
                alignment_locked INTEGER NOT NULL DEFAULT 0,
                created_by_uid TEXT,
                assigned_sender_uid TEXT,
                assigned_receiver_uid TEXT,
                total_stops INTEGER NOT NULL DEFAULT 1,
                container_count INTEGER NOT NULL DEFAULT 1,
                custom_vehicle_name TEXT,
                custom_length_cm REAL,
                custom_width_cm REAL,
                custom_height_cm REAL,
                custom_max_payload_kg REAL,
                stops_json TEXT,
                finalized_at TEXT,
                created_at TEXT NOT NULL
            )
            """,
            [],
        ),
        (
            """
            CREATE TABLE IF NOT EXISTS packages (
                id TEXT PRIMARY KEY,
                shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
                qr_token TEXT UNIQUE,
                sender_id TEXT NOT NULL REFERENCES users(id),
                receiver_id TEXT NOT NULL REFERENCES users(id),
                assigned_sender_uid TEXT,
                assigned_receiver_uid TEXT,
                stop_number INTEGER NOT NULL,
                description TEXT NOT NULL,
                length_cm REAL NOT NULL,
                width_cm REAL NOT NULL,
                height_cm REAL NOT NULL,
                weight_kg REAL NOT NULL,
                fragile INTEGER NOT NULL DEFAULT 0,
                keep_upright INTEGER NOT NULL DEFAULT 0,
                stackable INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'expected',
                container_index INTEGER NOT NULL DEFAULT 1,
                load_step INTEGER,
                pos_x REAL NOT NULL DEFAULT 0,
                pos_y REAL NOT NULL DEFAULT 0,
                pos_z REAL NOT NULL DEFAULT 0,
                rot_l REAL NOT NULL DEFAULT 0,
                rot_w REAL NOT NULL DEFAULT 0,
                rot_h REAL NOT NULL DEFAULT 0
            )
            """,
            [],
        ),
        (
            """
            CREATE TABLE IF NOT EXISTS scan_events (
                id TEXT PRIMARY KEY,
                package_id TEXT NOT NULL,
                shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
                user_id TEXT NOT NULL REFERENCES users(id),
                checkpoint TEXT NOT NULL,
                status TEXT NOT NULL,
                review_status TEXT NOT NULL DEFAULT 'open',
                note TEXT NOT NULL DEFAULT '',
                timestamp TEXT NOT NULL
            )
            """,
            [],
        ),
    ]
    batch_execute(ddl_statements)

    # Idempotent column migrations on Turso tables
    alter_candidates = [
        ("users", "uid", "TEXT"),
        ("users", "auth_provider", "TEXT NOT NULL DEFAULT 'email'"),
        ("users", "email_verified", "INTEGER NOT NULL DEFAULT 0"),
        ("users", "password_hash", "TEXT"),
        ("users", "created_at", "TEXT"),
        ("shipments", "created_by_uid", "TEXT"),
        ("shipments", "assigned_sender_uid", "TEXT"),
        ("shipments", "assigned_receiver_uid", "TEXT"),
        ("shipments", "total_stops", "INTEGER NOT NULL DEFAULT 1"),
        ("shipments", "container_count", "INTEGER NOT NULL DEFAULT 1"),
        ("shipments", "custom_vehicle_name", "TEXT"),
        ("shipments", "custom_length_cm", "REAL"),
        ("shipments", "custom_width_cm", "REAL"),
        ("shipments", "custom_height_cm", "REAL"),
        ("shipments", "custom_max_payload_kg", "REAL"),
        ("shipments", "stops_json", "TEXT"),
        ("shipments", "finalized_at", "TEXT"),
        ("packages", "assigned_sender_uid", "TEXT"),
        ("packages", "assigned_receiver_uid", "TEXT"),
        ("packages", "container_index", "INTEGER NOT NULL DEFAULT 1"),
        ("scan_events", "review_status", "TEXT NOT NULL DEFAULT 'open'"),
    ]
    for table_name, col_name, col_def in alter_candidates:
        cols = query_all(f"PRAGMA table_info({table_name})")
        existing_names = {c.get("name") for c in cols}
        if col_name not in existing_names:
            execute(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}")

    user_cols = query_all("PRAGMA table_info(users)")
    email_col = next((c for c in user_cols if c.get("name") == "email"), None)
    if email_col and int(email_col.get("notnull") or 0) == 1:
        migration_stmts: list[tuple[str, list[Any]]] = [
            (
                """
                CREATE TABLE IF NOT EXISTS users_migrated (
                    id TEXT PRIMARY KEY,
                    uid TEXT UNIQUE,
                    name TEXT NOT NULL,
                    email TEXT UNIQUE,
                    organization TEXT NOT NULL,
                    role TEXT NOT NULL,
                    auth_provider TEXT NOT NULL DEFAULT 'email',
                    email_verified INTEGER NOT NULL DEFAULT 0,
                    password_hash TEXT,
                    created_at TEXT
                )
                """,
                [],
            ),
            (
                """
                INSERT INTO users_migrated (
                    id, uid, name, email, organization, role, auth_provider, email_verified, password_hash, created_at
                )
                SELECT id, uid, name, NULLIF(trim(email), ''), organization, role, auth_provider, email_verified, password_hash, created_at
                FROM users
                """,
                [],
            ),
            ("DROP TABLE users", []),
            ("ALTER TABLE users_migrated RENAME TO users", []),
        ]
        with _db_lock:
            with get_turso_client() as client:
                client._post_pipeline(
                    [
                        {"type": "execute", "stmt": _stmt_to_proto("PRAGMA foreign_keys = OFF", [])},
                        {"type": "batch", "batch": _batch_to_proto([(s, p) for s, p in migration_stmts])},
                        {"type": "execute", "stmt": _stmt_to_proto("PRAGMA foreign_keys = ON", [])},
                    ]
                )

    execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_uid ON users(uid)")
    execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_name_lower ON users(lower(name))")
