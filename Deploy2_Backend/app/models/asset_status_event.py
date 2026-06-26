"""AssetStatusEvent ORM model - audit log for status-column changes.

Records who set/cleared a status column for an asset and when it happened.
This enables admin reporting like due/overdue and completion by user/time.
"""

import uuid
from datetime import datetime

from sqlalchemy import Column, String, Text, DateTime, ForeignKey
from sqlalchemy.orm import relationship

from app.database import Base


def utcnow():
    return datetime.utcnow()


def new_uuid():
    return str(uuid.uuid4())


class AssetStatusEvent(Base):
    __tablename__ = "asset_status_events"

    id = Column(String, primary_key=True, default=new_uuid)
    project_id = Column(String, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    asset_id = Column(String, ForeignKey("assets.id", ondelete="CASCADE"), nullable=False, index=True)

    # Which status column changed
    status_column = Column(String(255), nullable=False, index=True)

    # "set" or "clear"
    action = Column(String(16), nullable=False, index=True)

    # The value written to the asset.data[status_column] (stored as text for simplicity)
    value = Column(Text, nullable=True)

    performed_by_user_id = Column(String, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    performed_at = Column(DateTime, default=utcnow, index=True)

    performed_by = relationship("User", foreign_keys=[performed_by_user_id])

