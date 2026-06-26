"""Auth business logic: OTP lifecycle and token resolution."""

from datetime import datetime, timedelta

from sqlalchemy import select, func, update, exists
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import IntegrityError

from app.config import settings
from app.models.login_code import LoginCode
from app.models.user import User
from app.security import normalize_email, generate_otp_code, hash_otp, create_access_token
from app.services.email import send_otp_email


async def get_user_by_email(db: AsyncSession, email: str) -> User | None:
    """Return the User row for a normalized email, or None."""
    result = await db.execute(select(User).where(User.email == normalize_email(email)))
    return result.scalar_one_or_none()


async def ensure_bootstrap_admin(db: AsyncSession, user: User) -> None:
    """Promote the very first verified user to global admin."""
    # Atomic "first admin wins" guard:
    # Promote this user IFF no global admin exists yet.
    if user.is_global_admin:
        return

    stmt = (
        update(User)
        .where(
            User.id == user.id,
            User.is_global_admin.is_(False),
            ~exists(select(1).select_from(User).where(User.is_global_admin.is_(True))),
        )
        .values(is_global_admin=True)
    )
    try:
        res = await db.execute(stmt)
        if (res.rowcount or 0) > 0:
            # Keep the in-memory instance consistent for the caller.
            user.is_global_admin = True
        await db.commit()
    except IntegrityError:
        # A concurrent request won the race and already set is_global_admin = TRUE.
        # The partial unique index (uq_one_global_admin) rejected our UPDATE.
        # This is the expected loser path — roll back silently; the first admin is set.
        await db.rollback()


async def create_and_send_otp(db: AsyncSession, email: str) -> tuple[str, datetime, bool]:
    """Generate OTP, persist it, send via email.

    Returns (code, expires_at, email_sent).
    """
    code = generate_otp_code()
    expires_at = datetime.utcnow() + timedelta(minutes=settings.OTP_EXPIRE_MINUTES)
    db.add(LoginCode(
        email=email,
        code_hash=hash_otp(email, code),
        expires_at=expires_at,
        consumed=False,
    ))
    await db.commit()
    # In DEBUG the API returns the code in JSON — skip outbound email so login is not blocked by M365/SMTP latency.
    if settings.DEBUG:
        email_sent = False
    else:
        email_sent = await send_otp_email(email, code, settings.OTP_EXPIRE_MINUTES)
    return code, expires_at, email_sent


async def verify_and_consume_code(db: AsyncSession, email: str, code: str) -> User | None:
    """Validate OTP, consume it, run bootstrap check, return JWT token string.

    Returns access token string, or None if code is invalid/expired.
    """
    now = datetime.utcnow()
    stmt = (
        select(LoginCode)
        .where(
            LoginCode.email == email,
            LoginCode.consumed.is_(False),
            LoginCode.expires_at >= now,
            LoginCode.code_hash == hash_otp(email, code),
        )
        .order_by(LoginCode.created_at.desc())
        .limit(1)
    )
    login_code = (await db.execute(stmt)).scalar_one_or_none()
    if not login_code:
        return None

    await db.execute(update(LoginCode).where(LoginCode.id == login_code.id).values(consumed=True))
    await db.commit()
    return login_code


def mint_token(user_id: str) -> str:
    """Create a signed JWT for the given user ID."""
    return create_access_token(subject=user_id)
