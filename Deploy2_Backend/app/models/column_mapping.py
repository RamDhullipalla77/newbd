"""ColumnMapping ORM model - stores user-defined column configuration per project."""

from sqlalchemy import Column, String, Text, DateTime, ForeignKey
from sqlalchemy.orm import relationship

from app.database import Base
from app.models.project import new_uuid, utcnow


class ColumnMapping(Base):
    """Stores how the user's Excel columns map to app concepts.

    Created when the user uploads an Excel file and completes the column mapping wizard.
    One mapping per project.
    """
    __tablename__ = "column_mappings"

    id = Column(String, primary_key=True, default=new_uuid)
    project_id = Column(String, ForeignKey("projects.id"), nullable=False, unique=True)

    # Column assignments
    unique_id_column = Column(String(255), nullable=False)   # e.g. "ElementId"
    label_column = Column(String(255), nullable=True)        # e.g. "Element Name" (display name)
    coord_x_column = Column(String(255), nullable=True)      # e.g. "X_Cleaned"
    coord_y_column = Column(String(255), nullable=True)      # e.g. "Y_Cleaned"
    coord_z_column = Column(String(255), nullable=True)      # e.g. "Z"

    # Hierarchy levels in display order (JSON array of column names)
    # e.g. ["Floor", "Zone", "Room", "Discipline", "Element"]
    hierarchy_columns = Column(Text, nullable=False, default="[]")

    # Status tracking columns (JSON array)
    # e.g. ["1st Fix", "2nd Fix", "3rd Fix", "Tested", "Commissioned"]
    status_columns = Column(Text, nullable=False, default="[]")

    # Optional per-status-column colors (JSON dict)
    # e.g. {"1st Fix": "#22C55E", "2nd Fix": "#3B82F6"}
    status_colors = Column(Text, nullable=False, default="{}")

    # Display/info columns shown in detail panel (JSON array)
    info_columns = Column(Text, nullable=False, default="[]")

    # All original column names from the Excel file (JSON array)
    all_columns = Column(Text, nullable=False, default="[]")

    # Page-name column and mapping for multi-page PDF support
    # page_name_column: which Excel column contains the sheet/drawing name
    # page_mapping: JSON dict mapping distinct column values → drawing_id
    #   e.g. {"Ground Floor": "<drawing_id_1>", "Level 1": "<drawing_id_2>"}
    page_name_column = Column(String(255), nullable=True)
    page_mapping = Column(Text, nullable=True, default="{}")

    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

    # Relationships
    project = relationship("Project", back_populates="column_mapping")
