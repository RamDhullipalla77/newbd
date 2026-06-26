#!/bin/sh
# Azure App Service (Linux) — run from this directory (backend) as the app root.
# Platform sets PORT and/or WEBSITES_PORT. Set in Azure: WEBSITES_PORT=8031 if you use 8031.
#
# Workers: set WEB_CONCURRENCY in Azure App Service → Configuration to override.
# Auto-formula: (2 × CPU cores) + 1, capped at 9 so memory stays reasonable.
# Examples:
#   1-core plan  → 3 workers    (WEB_CONCURRENCY=3)
#   2-core plan  → 5 workers    (WEB_CONCURRENCY=5)
#   4-core plan  → 9 workers    (WEB_CONCURRENCY=9)
set -e
BIND_PORT="${PORT:-${WEBSITES_PORT:-8031}}"

if [ -z "${WEB_CONCURRENCY}" ]; then
  CORES=$(nproc 2>/dev/null || echo 2)
  CALCULATED=$(( CORES * 2 + 1 ))
  # Cap at 4 on small plans — beyond that, memory pressure outweighs concurrency gains
  WEB_CONCURRENCY=$(( CALCULATED > 4 ? 4 : CALCULATED ))
fi

exec gunicorn app.main:app \
  --worker-class uvicorn.workers.UvicornWorker \
  --workers "${WEB_CONCURRENCY}" \
  --bind "0.0.0.0:${BIND_PORT}" \
  --timeout 300 \
  --graceful-timeout 30 \
  --keep-alive 65 \
  --access-logfile - \
  --error-logfile -
