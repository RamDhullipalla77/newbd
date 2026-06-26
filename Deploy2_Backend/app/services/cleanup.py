"""Periodic cleanup of stale upload staging files.

Files written to uploads/excel/ and uploads/admin_users/ are temporary.
They should be deleted once an import completes, but if a user abandons
a wizard mid-way (browser close, page refresh, server restart) the file
is never removed.  This module sweeps those directories every hour and
deletes any file older than MAX_AGE_SECONDS.

Cleaned locations
-----------------
uploads/excel/
    {file_id}.xlsx / .xls / .csv  — Excel staging files (preview → confirm window)
    {job_id}_job.json              — Chunked-import job files (prepare → last-chunk window)

uploads/admin_users/
    ~$*.xlsx                       — Office lock/temp files left by crashed processes
    Any file older than MAX_AGE_SECONDS
"""

import asyncio
import logging
import time
from pathlib import Path

log = logging.getLogger(__name__)

# Files older than this are considered abandoned and safe to delete.
MAX_AGE_SECONDS: int = 3600  # 1 hour


def _sweep_directory(folder: Path, max_age: float, pattern: str = "*") -> int:
    """Delete files in *folder* matching *pattern* that are older than *max_age* seconds.

    Returns the number of files deleted.
    Errors on individual files are logged and skipped — never raised.
    """
    if not folder.exists():
        return 0

    now = time.time()
    deleted = 0
    for path in folder.glob(pattern):
        if not path.is_file():
            continue
        try:
            age = now - path.stat().st_mtime
            if age > max_age:
                path.unlink(missing_ok=True)
                log.info("[cleanup] removed stale file: %s (age=%.0fs)", path.name, age)
                deleted += 1
        except Exception as exc:
            log.warning("[cleanup] could not remove %s: %s", path, exc)
    return deleted


def run_cleanup(upload_dir: str) -> None:
    """Run a single cleanup pass over all staging directories.

    This is a blocking (synchronous) function — call it via
    ``asyncio.to_thread`` from async code.
    """
    base = Path(upload_dir)
    total = 0

    # Excel staging files + chunked-import job JSON files
    total += _sweep_directory(base / "excel", MAX_AGE_SECONDS)

    # Admin bulk-import staging files and any Office lock files (~$*.xlsx)
    total += _sweep_directory(base / "admin_users", MAX_AGE_SECONDS)

    if total:
        log.info("[cleanup] pass complete — removed %d stale staging file(s)", total)
    else:
        log.debug("[cleanup] pass complete — nothing to remove")


async def cleanup_loop(upload_dir: str, interval: int = 3600) -> None:
    """Long-running coroutine: sweep staging dirs immediately on start, then every *interval* seconds.

    Designed to be run as an ``asyncio.create_task`` from the app lifespan.
    Cancellation (on shutdown) is handled gracefully.
    """
    log.info("[cleanup] background task started (interval=%ds, max_age=%ds)", interval, MAX_AGE_SECONDS)
    while True:
        try:
            await asyncio.to_thread(run_cleanup, upload_dir)
        except asyncio.CancelledError:
            log.info("[cleanup] background task cancelled — shutting down")
            return
        except Exception as exc:
            log.warning("[cleanup] unexpected error during sweep: %s", exc)
        try:
            await asyncio.sleep(interval)
        except asyncio.CancelledError:
            log.info("[cleanup] background task cancelled during sleep — shutting down")
            return
