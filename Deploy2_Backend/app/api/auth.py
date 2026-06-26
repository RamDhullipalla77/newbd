"""Auth router: passwordless OTP login and FastAPI auth dependencies."""

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models.user import User
from app.schemas.schemas import AuthRequestCode, AuthVerifyCode, TokenResponse, UserResponse
from app.security import normalize_email, decode_access_token
from app.services import auth_service
from sqlalchemy import select

router = APIRouter(prefix="/auth", tags=["Auth"])
bearer = HTTPBearer(auto_error=False)


# ── Routes ──

@router.post("/request-code")
async def request_code(payload: AuthRequestCode, db: AsyncSession = Depends(get_db)):
    email = normalize_email(payload.email)
    if not email:
        raise HTTPException(status_code=400, detail="Email is required")

    user = await auth_service.get_user_by_email(db, email)
    if not user:
        raise HTTPException(status_code=403, detail="No access. Contact your administrator.")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="Your account is inactive. Contact your administrator.")

    code, expires_at, email_sent = await auth_service.create_and_send_otp(db, email)

    if settings.DEBUG:
        return {
            "message": "OTP generated" + (" and sent" if email_sent else " (send failed, see console)"),
            "email": email,
            "code": code,
            "expires_at": expires_at.isoformat(),
        }

    if not email_sent:
        raise HTTPException(status_code=500, detail="Failed to send OTP. Try again.")

    return {"message": "OTP sent", "email": email}


@router.post("/verify-code", response_model=TokenResponse)
async def verify_code(payload: AuthVerifyCode, db: AsyncSession = Depends(get_db)):
    email = normalize_email(payload.email)
    code = (payload.code or "").strip()
    if not email or not code:
        raise HTTPException(status_code=400, detail="Email and code are required")

    user = await auth_service.get_user_by_email(db, email)
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Invalid login")

    login_code = await auth_service.verify_and_consume_code(db, email, code)
    if not login_code:
        raise HTTPException(status_code=401, detail="Invalid or expired code")

    await auth_service.ensure_bootstrap_admin(db, user)
    return TokenResponse(access_token=auth_service.mint_token(user.id))


# ── FastAPI dependency helpers (used by all other routers) ──

async def _resolve_token(raw: str, db: AsyncSession, request: Request | None = None) -> User:
    try:
        payload = decode_access_token(raw)
    except Exception:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")

    # Cache the resolved User in request.state so that a single HTTP request
    # which calls multiple auth/permission dependencies only hits the DB once.
    if request is not None:
        cached = getattr(request.state, "_auth_user", None)
        if cached is not None and getattr(cached, "id", None) == user_id:
            return cached

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid user")

    if request is not None:
        request.state._auth_user = user
    return user


async def get_current_user(
    request: Request,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    if not creds or not creds.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Auth required")
    return await _resolve_token(creds.credentials, db, request)


async def get_current_user_query(
    request: Request,
    token: str | None = None,
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    """Accepts auth via Bearer header OR ?token= query param (for <img> src URLs)."""
    raw = (creds.credentials if creds else None) or token
    if not raw:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Auth required")
    return await _resolve_token(raw, db, request)


async def require_global_admin(current_user: User = Depends(get_current_user)) -> User:
    if not current_user.is_global_admin:
        raise HTTPException(status_code=403, detail="Admin required")
    return current_user


@router.get("/me", response_model=UserResponse)
async def me(current_user: User = Depends(get_current_user)):
    return current_user
