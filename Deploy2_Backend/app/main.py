"""FastAPI application entry point.

CoordViz - Construction Asset Tracker
Plots Revit coordinates on CAD PDF drawings with status tracking.
"""

import asyncio
import traceback
import os
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from contextlib import asynccontextmanager
from pathlib import Path

from app.config import settings
from app.database import init_db
from app.api import projects, upload, assets, auth, admin
from app.services.cleanup import cleanup_loop


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup / shutdown events."""
    # Create tables on startup
    await init_db()
    print("[OK] Database initialized")
    print(f"[OK] Upload directory: {settings.UPLOAD_DIR}")
    _port = os.environ.get("PORT") or os.environ.get("WEBSITES_PORT") or str(settings.PORT)
    print(f"[OK] App bind port (env PORT / WEBSITES_PORT / settings): {_port}")

    # Background task: sweep stale staging files every hour
    _cleanup_task = asyncio.create_task(cleanup_loop(settings.UPLOAD_DIR))
    print("[OK] Stale-file cleanup task started (interval=3600s)")

    yield

    # Cancel cleanup task on shutdown
    _cleanup_task.cancel()
    try:
        await _cleanup_task
    except asyncio.CancelledError:
        pass
    print("[OK] Shutting down...")


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    description="Auto-detect and plot Revit coordinates on CAD PDF drawings",
    lifespan=lifespan,
)



# CORS
# In development, Expo Web is often opened via LAN IP (e.g. http://192.168.x.x:8030),
# which won't match a strict localhost-only list and will silently block API calls.
if settings.DEBUG:
    # For local dev, allow any origin. (Credentials/cookies are not used here.)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    allowed_origins = [
        "http://localhost:8030",
        "http://127.0.0.1:8030",
        "http://[::1]:8030",
        "http://localhost:8031",
        "http://127.0.0.1:8031",
        "http://[::1]:8031",
        "http://localhost:8032",
        "http://127.0.0.1:8032",
        "http://[::1]:8032",
        "http://localhost:8034",
        "http://127.0.0.1:8034",
        "http://[::1]:8034",
        "http://localhost:8035",
        "http://127.0.0.1:8035",
        "http://[::1]:8035",
    ]
    if settings.CORS_ORIGINS:
        for origin in settings.CORS_ORIGINS.split(","):
            o = origin.strip()
            if o and o not in allowed_origins:
                allowed_origins.append(o)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )


# Static files (uploaded drawings/images)
uploads_path = Path(settings.UPLOAD_DIR)
if uploads_path.exists():
    app.mount("/uploads", StaticFiles(directory=str(uploads_path)), name="uploads")

# Register routes
app.include_router(projects.router, prefix="/api")
app.include_router(upload.router, prefix="/api")
app.include_router(assets.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(admin.router, prefix="/api")


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    tb = traceback.format_exc()
    print(f"GLOBAL ERROR TRIGGERED:\n{tb}")
    if not settings.DEBUG:
        return JSONResponse(status_code=500, content={"detail": "Internal Server Error"})
    return JSONResponse(
        status_code=500,
        content={"detail": str(exc), "traceback": tb}
    )



@app.get("/")
async def root():
    return {
        "app": settings.APP_NAME,
        "version": settings.APP_VERSION,
        "docs": "/docs",
    }


@app.get("/health")
async def health():
    return {"status": "healthy"}
