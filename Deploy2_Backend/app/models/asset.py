"""Asset ORM model - stores data rows from user-uploaded Excel/CSV files.

Uses a dynamic JSON `data` column to support any column structure.
Only coordinates and canvas positions are stored as fixed columns for
efficient querying during calibration and mapping.
"""

from datetime import datetime, timezone
from sqlalchemy import Column, String, Float, Integer, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship

from app.database import Base
from app.models.project import new_uuid, utcnow


class Asset(Base):
    """Each row from the uploaded file becomes one Asset record.

    The user's original data is stored in the `data` JSON column.
    Coordinate and canvas fields are extracted based on the project's
    ColumnMapping configuration.
    """
    __tablename__ = "assets"

    id = Column(String, primary_key=True, default=new_uuid)
    project_id = Column(String, ForeignKey("projects.id"), nullable=False)

    # The value from the user's chosen unique-ID column
    unique_id = Column(String(500), nullable=False)

    # Coordinates (extracted from user-mapped columns)
    coord_x = Column(Float, nullable=True)
    coord_y = Column(Float, nullable=True)
    coord_z = Column(Float, nullable=True)

    # Canvas positions (computed after calibration)
    canvas_x = Column(Float, nullable=True)
    canvas_y = Column(Float, nullable=True)

    # ALL original row data stored as JSON
    data = Column(Text, nullable=False, default="{}")

    # Asset-level dates
    assign_date = Column(DateTime, nullable=True)
    due_date = Column(DateTime, nullable=True)

    # Asset-level note
    note = Column(Text, nullable=True)

    # Metadata
    drawing_id = Column(String, ForeignKey("drawing_sheets.id"), nullable=True)
    row_number = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

    # Relationships
    project = relationship("Project", back_populates="assets")
