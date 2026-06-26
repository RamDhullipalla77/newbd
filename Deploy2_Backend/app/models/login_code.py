"""Passwordless login codes (OTP) ORM model."""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, Column, DateTime, String, Index

from app.database import Base


def utcnow():
    return datetime.utcnow()


def new_uuid():
    return str(uuid.uuid4())


class LoginCode(Base):
    __tablename__ = "login_codes"

    id = Column(String, primary_key=True, default=new_uuid)
    email = Column(String(320), nullable=False, index=True)
    code_hash = Column(String(255), nullable=False)
    expires_at = Column(DateTime, nullable=False)
    consumed = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=utcnow)


Index("ix_login_codes_email_expires", LoginCode.email, LoginCode.expires_at)
