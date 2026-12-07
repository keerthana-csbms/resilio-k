"""SQLAlchemy models for RESILIO database schema matching 01_init_postgis.sql."""

import enum
import uuid

from geoalchemy2 import Geometry
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Enum as SAEnum,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from app.database import Base


# ==============================================================================
# ENUM DEFINITIONS (Matching PostgreSQL Custom Types)
# ==============================================================================

class UserRole(str, enum.Enum):
    ADMIN = "ADMIN"
    CITIZEN = "CITIZEN"


class UserStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    REVOKED = "REVOKED"


class ZoneColor(str, enum.Enum):
    GREEN = "GREEN"
    YELLOW = "YELLOW"
    ORANGE = "ORANGE"
    RED = "RED"


class ShelterStatus(str, enum.Enum):
    OPEN = "OPEN"
    FULL = "FULL"


# ==============================================================================
# RELATIONAL & GEOSPATIAL MODELS
# ==============================================================================

class User(Base):
    __tablename__ = "users"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    role = Column(
        SAEnum(UserRole, name="user_role", create_type=False),
        nullable=False,
    )
    official_id = Column(String(64), unique=True, nullable=True)
    contact = Column(String(128), unique=True, nullable=False, index=True)
    password_hash = Column(Text, nullable=True)
    status = Column(
        SAEnum(UserStatus, name="user_status", create_type=False),
        nullable=False,
        default=UserStatus.ACTIVE,
    )
    home_location = Column(Geometry("POINT", srid=4326), nullable=True)
    subscribed_alerts = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    # Relationships
    audit_actions = relationship(
        "AuditLog",
        back_populates="actor",
         lazy="noload",
    )
    dispatched_alerts = relationship(
        "ZoneAlertDispatch",
        back_populates="triggered_by_user",
         lazy="noload",
    )


class FloodZone(Base):
    __tablename__ = "flood_zones"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(255), nullable=False)
    zone_color = Column(
        SAEnum(ZoneColor, name="zone_color", create_type=False),
        nullable=False,
        default=ZoneColor.GREEN,
    )
    rainfall_mmh = Column(Float, nullable=False, default=0.0)
    predicted_rainfall_mmh = Column(Float, nullable=False, default=0.0)
    flood_probability = Column(Float, nullable=False, default=0.0)
    prediction_horizon_mins = Column(Integer, nullable=False, default=60)
    geom = Column(Geometry("POLYGON", srid=4326), nullable=False)
    alert_sent_at = Column(DateTime(timezone=True), nullable=True)
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    # Relationships
    alert_dispatches = relationship(
        "ZoneAlertDispatch",
        back_populates="zone",
         lazy="noload",
    
    )


class Shelter(Base):
    __tablename__ = "shelters"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    name = Column(String(255), nullable=False)
    capacity_total = Column(Integer, nullable=False)
    capacity_used = Column(Integer, nullable=False, default=0)
    status = Column(
        SAEnum(ShelterStatus, name="shelter_status", create_type=False),
        nullable=False,
        default=ShelterStatus.OPEN,
    )
    location = Column(Geometry("POINT", srid=4326), nullable=False)


class ZoneAlertDispatch(Base):
    __tablename__ = "zone_alert_dispatches"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    zone_id = Column(
        UUID(as_uuid=True),
        ForeignKey("flood_zones.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    zone_color = Column(
        SAEnum(ZoneColor, name="zone_color", create_type=False),
        nullable=False,
    )
    message_template = Column(Text, nullable=False)
    recipients_count = Column(Integer, nullable=False, default=0)
    triggered_by = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )
    dispatched_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    # Relationships
    zone = relationship("FloodZone", back_populates="alert_dispatches")
    triggered_by_user = relationship("User", back_populates="dispatched_alerts")


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    actor_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
    )
    actor_role = Column(
        SAEnum(UserRole, name="user_role", create_type=False),
        nullable=False,
    )
    action = Column(String(100), nullable=False)
    target_id = Column(String(255), nullable=False)
    timestamp = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    # Relationships
    actor = relationship("User", back_populates="audit_actions")


class IncidentReport(Base):
    """Citizen-submitted disaster observation. The photo itself is stored in the database."""

    __tablename__ = "incident_reports"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    category = Column(String(80), nullable=False)
    description = Column(String(500), nullable=False, default="")
    image_data = Column(LargeBinary, nullable=False)
    image_content_type = Column(String(50), nullable=False)
    image_size_bytes = Column(Integer, nullable=False)
    location = Column(Geometry("POINT", srid=4326), nullable=False)
    accuracy_m = Column(Float, nullable=False)
    status = Column(String(20), nullable=False, default="PENDING", index=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
