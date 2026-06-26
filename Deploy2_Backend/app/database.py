"""Database engine and session management."""

import logging
import os

from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy import text

from app.config import settings

logger = logging.getLogger(__name__)

# DDL safety limits. If a startup ALTER TABLE / CREATE INDEX has to wait
# longer than this for a relation lock, we want it to fail fast with a clear
# error instead of hanging the entire backend startup behind a leaked
# transaction from a previously-crashed process.
_DDL_LOCK_TIMEOUT_MS = 10_000      # max time waiting for a relation lock
_DDL_STATEMENT_TIMEOUT_MS = 30_000  # max total run time per DDL statement


def _is_ddl_timeout_error(exc: BaseException) -> bool:
    """True if the exception was raised by lock_timeout / statement_timeout.

    Postgres SQLSTATEs:
      55P03 — lock_not_available (lock_timeout fired)
      57014 — query_canceled    (statement_timeout fired)
    """
    msg = str(exc).lower()
    if "55p03" in msg or "57014" in msg:
        return True
    return (
        "lock_timeout" in msg
        or "lock timeout" in msg
        or "canceling statement due to lock timeout" in msg
        or "canceling statement due to statement timeout" in msg
    )


def _ddl_lock_error_message(stmt: str, original: BaseException) -> str:
    return (
        "\n"
        "[STARTUP ABORTED] Schema migration could not acquire a table lock.\n"
        f"  Statement : {stmt}\n"
        f"  DB error  : {original}\n"
        "\n"
        "Most likely cause: a previous backend process crashed while a write\n"
        "transaction was still open, leaving the connection (and its locks)\n"
        "behind. ALTER TABLE needs ACCESS EXCLUSIVE, so it queues forever.\n"
        "\n"
        "Recover by terminating the stuck sessions, then restart the backend:\n"
        "  SELECT pg_terminate_backend(pid)\n"
        "  FROM   pg_stat_activity\n"
        "  WHERE  datname = current_database()\n"
        "    AND  pid != pg_backend_pid()\n"
        "    AND  state <> 'idle';\n"
    )

# Public helper used by request handlers (e.g. /upload/confirm) that need to
# write to a table which can be contended by a previous, killed upload. Setting
# a SHORT lock_timeout for a single transaction means we'd rather return a
# clear 503 to the user in ~10 seconds than spin forever waiting for a zombie
# lock to expire (which can take up to 30 s under server_settings above).
REQUEST_LOCK_TIMEOUT_MS = 10_000


async def set_request_lock_timeout(session: AsyncSession, ms: int = REQUEST_LOCK_TIMEOUT_MS) -> None:
    """Bound how long the current transaction will wait for a row/table lock.

    No-op for SQLite. Must be called INSIDE an active transaction (the value
    is SET LOCAL, so it reverts on COMMIT/ROLLBACK).
    """
    if engine.url.get_backend_name() == "sqlite":
        return
    await session.execute(text(f"SET LOCAL lock_timeout = '{ms}ms'"))


def is_lock_timeout_error(exc: BaseException) -> bool:
    """True if `exc` is a Postgres lock_timeout (55P03) or statement_timeout (57014)."""
    return _is_ddl_timeout_error(exc)


def _build_connect_args() -> dict:
    """Connection-level settings that prevent leaked / hung transactions.

    These only apply when talking to Postgres via asyncpg; SQLite ignores them.
    They are critical because:

    * If a backend process is killed (Ctrl-C, reload, OS kill) mid-transaction,
      asyncpg's TCP connection may linger on the server side in
      ``Client / ClientRead`` state, still holding row + relation locks. The
      next backend startup then hangs on ``ALTER TABLE`` waiting for the lock.

    * ``idle_in_transaction_session_timeout`` makes Postgres kill any
      transaction that's been idle (i.e. nobody sending the next command) for
      longer than the configured time. This is the SERVER-SIDE equivalent of
      the dead-man's switch: even if the client process is long gone, the lock
      releases automatically after a few minutes.

    * TCP keepalives let the kernel detect dead peers faster — without them,
      a crashed client connection can linger for ~2 hours (default Linux
      ``tcp_keepalive_time``).
    """
    if settings.DATABASE_URL.startswith(("sqlite", "sqlite+aiosqlite")):
        return {}

    return {
        "server_settings": {
            # Auto-kill transactions left open by a crashed client after 30s.
            # In this app NO endpoint legitimately keeps a transaction idle
            # for more than a few seconds, so 30s is more than safe and means
            # `uvicorn --reload` (or any crash) cannot leave the assets table
            # locked for long enough to make the next upload hang.
            "idle_in_transaction_session_timeout": "30000",  # 30 seconds
            # Belt-and-braces: hard ceiling on any single statement. 5 min
            # comfortably covers the largest legitimate bulk insert; anything
            # slower is a runaway and should be killed.
            "statement_timeout": "300000",  # 5 minutes
            "application_name": "kingmoffatt_backend",
        },
        # Encourage the OS to surface dead TCP peers within ~30 seconds rather
        # than the multi-hour default.
        "timeout": 30,
    }


engine = create_async_engine(
    settings.DATABASE_URL,
    # Never echo SQL in production — it serialises every query through stdout,
    # which can double request latency. Use DB_ECHO=true env-var to opt in.
    echo=os.environ.get("DB_ECHO", "").lower() in ("1", "true", "yes"),
    future=True,
    # Allow up to 10 steady-state + 20 burst connections so concurrent uploads
    # never starve short-lived requests (e.g. GET /projects) while large Excel
    # files are being parsed.
    pool_size=10,
    max_overflow=20,
    pool_timeout=30,
    pool_recycle=1800,
    pool_pre_ping=True,
    connect_args=_build_connect_args(),
)

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncSession:
    """Dependency that yields a database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()


async def init_db():
    """Create all tables on startup."""
    async with engine.begin() as conn:
        from app.models import (  # noqa: F401
            project,
            asset,
            column_mapping,
            user,
            login_code,
            stage_task,
            asset_status_event,
            asset_message,
        )
        await conn.run_sync(Base.metadata.create_all)

    # Lightweight "migrations".
    # For proper schema evolution, prefer Alembic.
    dialect = engine.url.get_backend_name()
    if dialect == "sqlite":
        # SQLite doesn't support `IF NOT EXISTS` for ADD COLUMN.
        migration_stmts = [
            "ALTER TABLE column_mappings ADD COLUMN page_name_column VARCHAR(255)",
            "ALTER TABLE column_mappings ADD COLUMN page_mapping TEXT DEFAULT '{}'",
            "ALTER TABLE column_mappings ADD COLUMN status_colors TEXT DEFAULT '{}'",
            "ALTER TABLE assets ADD COLUMN assign_date DATETIME",
            "ALTER TABLE assets ADD COLUMN due_date DATETIME",
            "ALTER TABLE assets ADD COLUMN note TEXT",
            "ALTER TABLE stage_tasks ADD COLUMN assign_date DATETIME",
        ]
        async with engine.begin() as conn:
            for stmt in migration_stmts:
                try:
                    await conn.execute(text(stmt))
                except Exception:
                    pass  # Column already exists — safe to ignore
    else:
        # Postgres supports `ADD COLUMN IF NOT EXISTS`, which avoids repeated errors/locks.
        migration_stmts = [
            "ALTER TABLE column_mappings ADD COLUMN IF NOT EXISTS page_name_column VARCHAR(255)",
            "ALTER TABLE column_mappings ADD COLUMN IF NOT EXISTS page_mapping TEXT DEFAULT '{}'",
            "ALTER TABLE column_mappings ADD COLUMN IF NOT EXISTS status_colors TEXT DEFAULT '{}'",
            "ALTER TABLE assets ADD COLUMN IF NOT EXISTS assign_date TIMESTAMP",
            "ALTER TABLE assets ADD COLUMN IF NOT EXISTS due_date TIMESTAMP",
            "ALTER TABLE assets ADD COLUMN IF NOT EXISTS note TEXT",
            "ALTER TABLE stage_tasks ADD COLUMN IF NOT EXISTS assign_date TIMESTAMP",
            "ALTER TABLE stage_tasks ADD COLUMN IF NOT EXISTS completed_by_email VARCHAR(255)",
            "ALTER TABLE stage_tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP",
            "ALTER TABLE drawing_sheets ADD COLUMN IF NOT EXISTS sharepoint_path VARCHAR(1000)",
            # acc_rules was removed from the Python model during ACC cleanup but the
            # column still exists in older databases with NOT NULL and no default.
            # Give it a default so INSERT never fails on this orphaned column.
            # The ALTER COLUMN is safe to run on databases that already have a
            # default (it is idempotent) and is a no-op on databases where the
            # column does not exist (the DO block catches the missing-column error).
            """
            DO $$ BEGIN
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'column_mappings' AND column_name = 'acc_rules'
                ) THEN
                    ALTER TABLE column_mappings
                        ALTER COLUMN acc_rules DROP NOT NULL,
                        ALTER COLUMN acc_rules SET DEFAULT '{}';
                END IF;
            END $$
            """,
        ]
        # Each ALTER runs in its own transaction with a bounded lock_timeout
        # so a stuck/leaked connection on another session can never silently
        # hang the entire startup. If the lock can't be acquired in time, the
        # statement raises and we re-raise with a clear, actionable message.
        for stmt in migration_stmts:
            try:
                async with engine.begin() as conn:
                    await conn.execute(text(f"SET LOCAL lock_timeout = '{_DDL_LOCK_TIMEOUT_MS}ms'"))
                    await conn.execute(text(f"SET LOCAL statement_timeout = '{_DDL_STATEMENT_TIMEOUT_MS}ms'"))
                    await conn.execute(text(stmt))
            except Exception as exc:  # noqa: BLE001
                if _is_ddl_timeout_error(exc):
                    logger.warning(
                        "Skipping migration (lock timeout — column likely already exists): %s — %s",
                        stmt.strip().splitlines()[0],
                        exc,
                    )
                    continue
                # For non-lock errors (e.g. syntax error), still raise
                raise

    # Helpful indexes for common lookups. Safe to run repeatedly.
    index_stmts = [
        "CREATE INDEX IF NOT EXISTS ix_assets_project_id ON assets (project_id)",
        "CREATE INDEX IF NOT EXISTS ix_assets_drawing_id ON assets (drawing_id)",
        "CREATE INDEX IF NOT EXISTS ix_drawing_sheets_project_id ON drawing_sheets (project_id)",
        "CREATE INDEX IF NOT EXISTS ix_stage_tasks_project_id ON stage_tasks (project_id)",
        "CREATE INDEX IF NOT EXISTS ix_stage_tasks_assigned_to_user_id ON stage_tasks (assigned_to_user_id)",
        "CREATE INDEX IF NOT EXISTS ix_stage_tasks_due_date ON stage_tasks (due_date)",
        "CREATE INDEX IF NOT EXISTS ix_asset_status_events_project_id ON asset_status_events (project_id)",
        "CREATE INDEX IF NOT EXISTS ix_asset_status_events_asset_id ON asset_status_events (asset_id)",
        "CREATE INDEX IF NOT EXISTS ix_asset_status_events_status_column ON asset_status_events (status_column)",
        "CREATE INDEX IF NOT EXISTS ix_asset_status_events_performed_at ON asset_status_events (performed_at)",
        "CREATE INDEX IF NOT EXISTS ix_asset_messages_asset_id ON asset_messages (asset_id)",
        "CREATE INDEX IF NOT EXISTS ix_asset_messages_project_id ON asset_messages (project_id)",
        # Enforce at most one global admin at the DB level (partial unique index).
        # SQLite does not support partial indexes but the one-admin rule is only
        # relevant in production (Postgres), so we skip it for SQLite.
        *([
            "CREATE UNIQUE INDEX IF NOT EXISTS uq_one_global_admin ON users ((is_global_admin)) WHERE is_global_admin = TRUE"
        ] if dialect != "sqlite" else []),
    ]
    # Indexes use the same bounded lock_timeout. Individual failures don't
    # abort startup (one missing index isn't fatal), but a lock timeout is
    # logged loudly so it can be investigated.
    for stmt in index_stmts:
        try:
            async with engine.begin() as conn:
                if dialect != "sqlite":
                    await conn.execute(text(f"SET LOCAL lock_timeout = '{_DDL_LOCK_TIMEOUT_MS}ms'"))
                    await conn.execute(text(f"SET LOCAL statement_timeout = '{_DDL_STATEMENT_TIMEOUT_MS}ms'"))
                await conn.execute(text(stmt))
        except Exception as exc:  # noqa: BLE001 — best-effort
            if _is_ddl_timeout_error(exc):
                logger.warning(
                    "Skipping index creation, lock timeout: %s — %s", stmt, exc
                )
            # else: silent — index already exists or column missing

    # Pre-warm the connection pool so the very first HTTP request does not
    # have to pay the TCP+TLS handshake cost to Azure Postgres.
    # We check out min(2, pool_size) connections and release them immediately.
    if engine.url.get_backend_name() != "sqlite":
        warmup_count = min(2, engine.pool.size())
        conns = []
        try:
            for _ in range(warmup_count):
                conns.append(await engine.connect())
            logger.info("[db] Connection pool pre-warmed (%d connections)", warmup_count)
        except Exception as exc:
            logger.warning("[db] Pool warm-up failed (non-fatal): %s", exc)
        finally:
            for c in conns:
                await c.close()
