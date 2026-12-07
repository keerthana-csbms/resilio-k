"""Pydantic request/response schemas for the RESILIO API."""

import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.models import ShelterStatus, UserRole, UserStatus, ZoneColor


# ==============================================================================
# AUTH
# ==============================================================================

class CitizenSendOtpRequest(BaseModel):
    contact: str = Field(
        ...,
        description="Mobile number in E.164 format or Email address",
    )


class CitizenSendOtpResponse(BaseModel):
    message: str
    contact: str
    expires_in_seconds: int


class CitizenVerifyOtpRequest(BaseModel):
    contact: str
    otp_code: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")
    lat: Optional[float] = Field(None, ge=-90.0, le=90.0)
    lng: Optional[float] = Field(None, ge=-180.0, le=180.0)
    subscribed_alerts: Optional[bool] = Field(default=True)


class OfficialSendOtpRequest(BaseModel):
    official_id: str = Field(..., description="Official badge ID, e.g. ADM-1001")
    password: str = Field(..., min_length=6)


class OfficialSendOtpResponse(BaseModel):
    message: str
    official_id: str
    expires_in_seconds: int


class OfficialVerifyOtpRequest(BaseModel):
    official_id: str = Field(..., description="Official badge ID, e.g. ADM-1001")
    otp_code: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    role: UserRole
    official_id: Optional[str] = None
    contact: str
    status: UserStatus
    subscribed_alerts: bool
    home_lat: Optional[float] = None
    home_lng: Optional[float] = None
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    user: UserOut


# ==============================================================================
# MAP, SHELTERS, ALERTS
# ==============================================================================

class FloodZoneOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    zone_color: ZoneColor
    rainfall_mmh: float
    predicted_rainfall_mmh: float
    flood_probability: float
    prediction_horizon_mins: int
    alert_sent_at: Optional[datetime] = None
    updated_at: datetime
    geojson: Dict[str, Any] = Field(default_factory=dict)


class ShelterOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    capacity_total: int
    capacity_used: int
    capacity_available: int
    status: ShelterStatus
    lat: float
    lng: float
    distance_meters: Optional[float] = None


class ZoneAlertDispatchOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    zone_id: uuid.UUID
    zone_name: Optional[str] = None
    zone_color: ZoneColor
    message_template: str
    recipients_count: int
    triggered_by: uuid.UUID
    dispatched_at: datetime


class MapStateResponse(BaseModel):
    flood_zones: List[FloodZoneOut]
    shelters: List[ShelterOut]
    recent_alerts: List[ZoneAlertDispatchOut]


class ZoneAlertDispatchRequest(BaseModel):
    buffer_meters: float = Field(default=2000.0, gt=0.0, le=50000.0)
    custom_message: Optional[str] = Field(default=None, max_length=1000)


class AlertDispatchRequest(ZoneAlertDispatchRequest):
    zone_id: uuid.UUID


class SendZoneAlertResponse(BaseModel):
    dispatch: ZoneAlertDispatchOut
    nearest_shelter: str
    notified_contacts: List[str]


class ZoneOverrideRequest(BaseModel):
    zone_color: ZoneColor
    predicted_rainfall_mmh: Optional[float] = Field(default=None, ge=0.0)
    flood_probability: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    prediction_horizon_mins: Optional[int] = Field(default=None, gt=0)


# ==============================================================================
# AUDIT
# ==============================================================================

class AuditLogOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_id: Optional[uuid.UUID] = None
    actor_role: UserRole
    action: str
    target_id: str
    timestamp: datetime


# ==============================================================================
# CITIZEN SOS
# ==============================================================================

class CitizenSosRequest(BaseModel):
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    contact: Optional[str] = Field(default=None, max_length=255)
    note: Optional[str] = Field(default=None, max_length=500)
    nearest_shelter_name: Optional[str] = Field(default=None, max_length=255)
    nearest_zone_name: Optional[str] = Field(default=None, max_length=255)
    nearest_zone_color: Optional[str] = Field(default=None, max_length=32)


class CitizenSosResponse(BaseModel):
    sos_id: uuid.UUID
    status: str
    citizen_contact: str
    lat: Optional[float] = None
    lng: Optional[float] = None
    timestamp: datetime
    message: str


# ==============================================================================
# INCIDENT REPORTS
# ==============================================================================

class IncidentReportOut(BaseModel):
    id: uuid.UUID
    category: str
    description: str
    photo_url: str
    latitude: float
    longitude: float
    accuracy_m: float
    status: str
    created_at: datetime
    message: str = ""
    reporter: Optional[str] = None


class IncidentStatusUpdate(BaseModel):
    status: str = Field(..., pattern=r"^(PENDING|VERIFIED|REJECTED|RESOLVED)$")
