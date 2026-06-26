"""Project and Drawing ORM models."""

import uuid
from datetime import datetime
from sqlalchemy import Column, String, Float, Integer, DateTime, Text, ForeignKey
from sqlalchemy.orm import relationship

from app.database import Base


def utcnow():
    # Use naive UTC timestamps for compatibility with Postgres "timestamp without time zone".
    return datetime.utcnow()


def new_uuid():
    return str(uuid.uuid4())


class Project(Base):
    __tablename__ = "projects"

    id = Column(String, primary_key=True, default=new_uuid)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utcnow)
    updated_at = Column(DateTime, default=utcnow, onupdate=utcnow)

    # Relationships
    drawings = relationship("DrawingSheet", back_populates="project", cascade="all, delete-orphan")
    assets = relationship("Asset", back_populates="project", cascade="all, delete-orphan")
    column_mapping = relationship("ColumnMapping", back_populates="project", uselist=False, cascade="all, delete-orphan")
    members = relationship("ProjectMember", back_populates="project", cascade="all, delete-orphan")


class DrawingSheet(Base):
    __tablename__ = "drawing_sheets"

    id = Column(String, primary_key=True, default=new_uuid)
    project_id = Column(String, ForeignKey("projects.id"), nullable=False)
    filename = Column(String(500), nullable=False)
    original_filename = Column(String(500), nullable=False)
    page_number = Column(Integer, default=1)
    width_px = Column(Float, nullable=True)
    height_px = Column(Float, nullable=True)
    floor_name = Column(String(255), nullable=True)
    sharepoint_path = Column(String(1000), nullable=True)  # remote path in SharePoint drive
    created_at = Column(DateTime, default=utcnow)

    # Relationships
    project = relationship("Project", back_populates="drawings")
    calibration = relationship("DrawingCalibration", back_populates="drawing", uselist=False, cascade="all, delete-orphan")


class DrawingCalibration(Base):
    """Maps PDF pixel space to real-world coordinate space using 2 reference points."""
    __tablename__ = "drawing_calibrations"

    id = Column(String, primary_key=True, default=new_uuid)
    drawing_id = Column(String, ForeignKey("drawing_sheets.id"), nullable=False, unique=True)

    # Reference point 1: PDF pixel coords <-> World coords
    pdf_x1 = Column(Float, nullable=False)
    pdf_y1 = Column(Float, nullable=False)
    world_x1 = Column(Float, nullable=False)
    world_y1 = Column(Float, nullable=False)

    # Reference point 2
    pdf_x2 = Column(Float, nullable=False)
    pdf_y2 = Column(Float, nullable=False)
    world_x2 = Column(Float, nullable=False)
    world_y2 = Column(Float, nullable=False)

    # Computed transform values
    scale_x = Column(Float, nullable=True)
    scale_y = Column(Float, nullable=True)
    offset_x = Column(Float, nullable=True)
    offset_y = Column(Float, nullable=True)
    rotation_deg = Column(Float, default=0.0)

    created_at = Column(DateTime, default=utcnow)

    # Relationships
    drawing = relationship("DrawingSheet", back_populates="calibration")
