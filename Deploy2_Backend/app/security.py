"""Auth helpers: OTP hashing + JWT creation/verification."""

import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from jose import jwt, JWTError

from app.config import settings


def normalize_email(email: str) -> str:
    return (email or "").strip().lower()


def generate_otp_code() -> str:
    # 6-digit numeric code, human-friendly for email copy/paste.
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_otp(email: str, code: str) -> str:
    # Tie the hash to email + app secret so DB leaks don't expose usable codes.
    payload = f"{normalize_email(email)}|{code.strip()}|{settings.SECRET_KEY}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def create_access_token(*, subject: str, expires_minutes: Optional[int] = None, extra: Optional[dict[str, Any]] = None) -> str:
    now = datetime.now(timezone.utc)
    exp_minutes = expires_minutes if expires_minutes is not None else settings.ACCESS_TOKEN_EXPIRE_MINUTES
    payload: dict[str, Any] = {"sub": subject, "iat": int(now.timestamp()), "exp": int((now + timedelta(minutes=exp_minutes)).timestamp())}
    if extra:
        payload.update(extra)
    return jwt.encode(payload, settings.SECRET_KEY, algorithm="HS256")


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        return jwt.decode(token, settings.SECRET_KEY, algorithms=["HS256"])
    except JWTError as e:
        raise ValueError("Invalid token") from e
