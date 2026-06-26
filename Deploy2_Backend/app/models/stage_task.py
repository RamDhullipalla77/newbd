"""StageTask ORM model - per-status-column assignments with due dates.

Designed for Fieldwire-style workflows:
- Assign a status stage (e.g. 1st Fix) to a user
- Scope to a set of asset ids (single asset or bulk selection)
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


class StageTask(Base):
    __tablename__ = "stage_tasks"

    id = Column(String, primary_key=True, default=new_uuid)
    project_id = Column(String, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)

    # Which status column this assignment refers to (must exist in ColumnMapping.status_columns)
    status_column = Column(String(255), nullable=False, index=True)

    # Scope: 'asset' or 'selection'
    scope = Column(String(32), nullable=False, default="selection")

    # JSON list of asset ids (TEXT for SQLite/Postgres compatibility)
    asset_ids_json = Column(Text, nullable=False, default="[]")

    # Assignment
    assigned_to_user_id = Column(String, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    assigned_by_user_id = Column(String, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)

    due_date = Column(DateTime, nullable=True, index=True)
    assign_date = Column(DateTime, nullable=True)
    note = Column(Text, nullable=True)

    # Completion tracking
    completed_by_email = Column(String(255), nullable=True)
    completed_at = Column(DateTime, nullable=True)

    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

    assigned_to = relationship("User", foreign_keys=[assigned_to_user_id])
    assigned_by = relationship("User", foreign_keys=[assigned_by_user_id])

