"""Map telemetry, nearest shelter lookup, one-click alert dispatch, and Admin directory router."""

import json
import logging
import uuid
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from geoalchemy2 import Geography
from geoalchemy2.functions import (
    ST_AsGeoJSON,
    ST_Centroid,
    ST_Distance,
    ST_DWithin,
    ST_MakePoint,
    ST_SetSRID,
    ST_X,
    ST_Y,
)
from sqlalchemy import cast, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import decode_access_token, require_role
from app.database import get_db
from app.models import (
    AuditLog,
    FloodZone,
    Shelter,
    ShelterStatus,
    User,
    UserRole,
    UserStatus,
    ZoneAlertDispatch,
    ZoneColor,
)
from app.schemas import (
    AlertDispatchRequest,
    AuditLogOut,
    CitizenSosRequest,
    CitizenSosResponse,
    FloodZoneOut,
    MapStateResponse,
    SendZoneAlertResponse,
    ShelterOut,
    UserOut,
    ZoneAlertDispatchOut,
    ZoneAlertDispatchRequest,
    ZoneOverrideRequest,
)
from app.ws_manager import ws_manager

logger = logging.getLogger("resilio.map_admin")

router = APIRouter(tags=["Map & Admin Operations"])


def build_alert_message(
    zone: FloodZone,
    nearest_shelter: str,
    custom_message: Optional[str] = None,
) -> str:
    """Builds standardized zone alert copy automatically from predicted zone_color."""
    if custom_message and custom_message.strip():
        return custom_message.strip()

    if zone.zone_color == ZoneColor.RED:
        return (
            f"🚨 CRITICAL FLOOD EVACUATION: Severe flash flooding predicted in {zone.name} "
            f"within {zone.prediction_horizon_mins} mins. Move immediately to higher ground "
            f"or nearest open shelter: {nearest_shelter}. Emergency Helpline: 1070 / 112."
        )
    if zone.zone_color == ZoneColor.ORANGE:
        return (
            f"⚠️ FLOOD WARNING: Heavy cloudburst and waterlogging expected in {zone.name}. "
            f"Avoid low-lying roads and prepare to move to {nearest_shelter} if levels rise. "
            f"Helpline: 1070."
        )
    if zone.zone_color == ZoneColor.YELLOW:
        return (
            f"🟡 WEATHER WATCH: Moderate-to-heavy rainfall forecast for {zone.name}. "
            f"Stay indoors, monitor water levels, and check RESILIO for live shelter status."
        )
    return (
        f"🟢 WEATHER ADVISORY: Normal hydrological conditions reported in {zone.name}. "
        f"Continue monitoring RESILIO for live forecast updates."
    )


def dispatch_sms_and_email_notifications(
    recipients: List[User],
    zone: FloodZone,
    message: str,
) -> List[str]:
    """
    Simulates/dispatches SMS and Email notifications to targeted OTP-verified citizens.
    Returns list of notified contact identifiers.
    """
    notified: List[str] = []
    for citizen in recipients:
        channel = "EMAIL" if "@" in citizen.contact else "SMS"
        logger.info(
            "[%s ALERT DISPATCH] To=%s | Zone=%s (%s) | Msg=%s",
            channel,
            citizen.contact,
            zone.name,
            zone.zone_color.value,
            message,
        )
        notified.append(citizen.contact)
    return notified


# ==============================================================================
# 1. GET /map/state (Combined AI Flood Predictions, Shelters & Recent Alerts)
# ==============================================================================

@router.get(
    "/map/state",
    response_model=MapStateResponse,
    summary="Get flood zones with AI predictions, shelters, and recent alert dispatches",
)
async def get_map_state(
    db: AsyncSession = Depends(get_db),
):
    """
    Returns full geospatial layer data for the Leaflet interactive map:
      1. Flood hazard polygons with AI predictions (`zone_color`, `predicted_rainfall_mmh`, `flood_probability`).
      2. Evacuation shelters with capacity telemetry.
      3. Recent zone alert dispatches (`recent_alerts`).
    """
    # 1. Flood Zones Query
    fz_stmt = select(
        FloodZone,
        ST_AsGeoJSON(FloodZone.geom).label("geojson_str"),
    )
    fz_res = await db.execute(fz_stmt)
    flood_zones_out: List[FloodZoneOut] = []
    zone_names: dict = {}

    for row in fz_res.all():
        zone: FloodZone = row[0]
        geojson_dict = json.loads(row[1]) if row[1] else {}
        zone_names[zone.id] = zone.name
        flood_zones_out.append(
            FloodZoneOut(
                id=zone.id,
                name=zone.name,
                zone_color=zone.zone_color,
                rainfall_mmh=zone.rainfall_mmh,
                predicted_rainfall_mmh=zone.predicted_rainfall_mmh,
                flood_probability=zone.flood_probability,
                prediction_horizon_mins=zone.prediction_horizon_mins,
                alert_sent_at=zone.alert_sent_at,
                updated_at=zone.updated_at,
                geojson=geojson_dict,
            )
        )

    # 2. Shelters Query
    sh_stmt = select(
        Shelter,
        ST_X(Shelter.location).label("lng"),
        ST_Y(Shelter.location).label("lat"),
    )
    sh_res = await db.execute(sh_stmt)
    shelters_out: List[ShelterOut] = []
    for row in sh_res.all():
        sh: Shelter = row[0]
        shelters_out.append(
            ShelterOut(
                id=sh.id,
                name=sh.name,
                capacity_total=sh.capacity_total,
                capacity_used=sh.capacity_used,
                capacity_available=max(0, sh.capacity_total - sh.capacity_used),
                status=sh.status,
                lng=float(row[1]),
                lat=float(row[2]),
                distance_meters=None,
            )
        )

    # 3. Recent Zone Alert Dispatches
    alert_stmt = (
        select(ZoneAlertDispatch)
        .order_by(ZoneAlertDispatch.dispatched_at.desc())
        .limit(15)
    )
    alert_res = await db.execute(alert_stmt)
    recent_alerts_out: List[ZoneAlertDispatchOut] = [
        ZoneAlertDispatchOut(
            id=a.id,
            zone_id=a.zone_id,
            zone_name=zone_names.get(a.zone_id),
            zone_color=a.zone_color,
            message_template=a.message_template,
            recipients_count=a.recipients_count,
            triggered_by=a.triggered_by,
            dispatched_at=a.dispatched_at,
        )
        for a in alert_res.scalars().all()
    ]

    return MapStateResponse(
        flood_zones=flood_zones_out,
        shelters=shelters_out,
        recent_alerts=recent_alerts_out,
    )


# ==============================================================================
# 2. GET /shelters/nearest (Spatial Proximity Nearest-N Shelter Query)
# ==============================================================================

@router.get(
    "/shelters/nearest",
    response_model=List[ShelterOut],
    summary="Find nearest OPEN shelters with capacity using PostGIS Geodesic Distance",
)
async def get_nearest_shelters(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    limit: int = Query(3, ge=1, le=10),
    db: AsyncSession = Depends(get_db),
):
    """
    Computes top N nearest OPEN shelters with available capacity from citizen coordinates.
    Uses PostGIS geodesic distance calculations in meters on the WGS 84 ellipsoid.
    """
    user_point = ST_SetSRID(ST_MakePoint(lng, lat), 4326)

    geog_distance = ST_Distance(
        cast(Shelter.location, Geography),
        cast(user_point, Geography),
    )

    stmt = (
        select(
            Shelter,
            ST_X(Shelter.location).label("lng"),
            ST_Y(Shelter.location).label("lat"),
            geog_distance.label("distance_meters"),
        )
        .where(
            Shelter.status == ShelterStatus.OPEN,
            (Shelter.capacity_total - Shelter.capacity_used) > 0,
        )
        .order_by(geog_distance.asc())
        .limit(limit)
    )

    result = await db.execute(stmt)
    rows = result.all()

    output: List[ShelterOut] = []
    for row in rows:
        sh: Shelter = row[0]
        output.append(
            ShelterOut(
                id=sh.id,
                name=sh.name,
                capacity_total=sh.capacity_total,
                capacity_used=sh.capacity_used,
                capacity_available=max(0, sh.capacity_total - sh.capacity_used),
                status=sh.status,
                lng=float(row[1]),
                lat=float(row[2]),
                distance_meters=round(float(row[3]), 1) if row[3] is not None else None,
            )
        )
    return output


# ==============================================================================
# 3. POST /admin/zones/{zone_id}/send-alert (One-Click Spatial Alert Dispatch)
# ==============================================================================

async def _execute_send_zone_alert(
    zone_id: uuid.UUID,
    buffer_meters: float,
    custom_message: Optional[str],
    current_admin: User,
    db: AsyncSession,
) -> SendZoneAlertResponse:
    """Shared implementation for spatial zone alert dispatch and WebSocket broadcast."""
    centroid = ST_Centroid(FloodZone.geom)
    zone_stmt = select(
        FloodZone,
        ST_X(centroid).label("centroid_lng"),
        ST_Y(centroid).label("centroid_lat"),
    ).where(FloodZone.id == zone_id)
    zone_row = (await db.execute(zone_stmt)).first()

    if not zone_row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Flood zone not found",
        )

    zone: FloodZone = zone_row[0]
    centroid_point = ST_SetSRID(ST_MakePoint(float(zone_row[1]), float(zone_row[2])), 4326)

    # Locate nearest OPEN shelter with capacity to include in evacuation messaging
    shelter_dist = ST_Distance(cast(Shelter.location, Geography), cast(centroid_point, Geography))
    shelter_stmt = (
        select(Shelter.name)
        .where(
            Shelter.status == ShelterStatus.OPEN,
            (Shelter.capacity_total - Shelter.capacity_used) > 0,
        )
        .order_by(shelter_dist.asc())
        .limit(1)
    )
    nearest_shelter_name = (await db.execute(shelter_stmt)).scalar_one_or_none()
    if not nearest_shelter_name:
        nearest_shelter_name = "Nearest Designated Relief Center"

    message = build_alert_message(zone, nearest_shelter_name, custom_message)

    # Spatial query targeting subscribed active citizens within buffer_meters using ST_DWithin
    # Join FloodZone column expression directly so PostGIS evaluates native polygon geometry
    # instead of serializing a WKBElement parameter through ST_GeogFromText.
    citizens_stmt = (
        select(User)
        .join(FloodZone, FloodZone.id == zone.id)
        .where(
            User.role == UserRole.CITIZEN,
            User.status == UserStatus.ACTIVE,
            User.subscribed_alerts.is_(True),
            User.home_location.is_not(None),
            ST_DWithin(
                cast(User.home_location, Geography),
                cast(FloodZone.geom, Geography),
                buffer_meters,
            ),
        )
    )
    target_citizens = list((await db.execute(citizens_stmt)).scalars().all())
    notified_contacts = dispatch_sms_and_email_notifications(target_citizens, zone, message)

    now = datetime.now(timezone.utc)
    dispatch_record = ZoneAlertDispatch(
        id=uuid.uuid4(),
        zone_id=zone.id,
        zone_color=zone.zone_color,
        message_template=message,
        recipients_count=len(target_citizens),
        triggered_by=current_admin.id,
        dispatched_at=now,
    )
    db.add(dispatch_record)

    zone.alert_sent_at = now

    audit_entry = AuditLog(
        id=uuid.uuid4(),
        actor_id=current_admin.id,
        actor_role=current_admin.role,
        action="ZONE_ALERT_DISPATCHED",
        target_id=f"ZONE:{zone.id}:{zone.zone_color.value}:RECIPIENTS={len(target_citizens)}",
    )
    db.add(audit_entry)

    await db.commit()
    await db.refresh(dispatch_record)

    dispatch_out = ZoneAlertDispatchOut(
        id=dispatch_record.id,
        zone_id=dispatch_record.zone_id,
        zone_name=zone.name,
        zone_color=dispatch_record.zone_color,
        message_template=dispatch_record.message_template,
        recipients_count=dispatch_record.recipients_count,
        triggered_by=dispatch_record.triggered_by,
        dispatched_at=dispatch_record.dispatched_at,
    )

    await ws_manager.broadcast_zone_alert_dispatched({
        "id": str(dispatch_record.id),
        "zone_id": str(zone.id),
        "zone_name": zone.name,
        "zone_color": dispatch_record.zone_color.value,
        "message_template": dispatch_record.message_template,
        "recipients_count": dispatch_record.recipients_count,
        "nearest_shelter": nearest_shelter_name,
        "target_citizen_ids": [str(c.id) for c in target_citizens],
        "dispatched_at": dispatch_record.dispatched_at.isoformat(),
    })

    return SendZoneAlertResponse(
        dispatch=dispatch_out,
        nearest_shelter=nearest_shelter_name,
        notified_contacts=notified_contacts,
    )


@router.post(
    "/admin/zones/{zone_id}/send-alert",
    response_model=SendZoneAlertResponse,
    summary="Admin triggers one-click predictive flood alert to nearby subscribed citizens",
)
async def send_zone_alert(
    zone_id: uuid.UUID,
    payload: Optional[ZoneAlertDispatchRequest] = Body(default=None),
    current_admin: User = Depends(require_role(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db),
):
    """
    ADMIN only:
      1. Builds distinct automated alert copy based on `zone_color` (RED/ORANGE/YELLOW/GREEN)
         and nearest open shelter to the zone centroid.
      2. Queries OTP-registered citizens via `ST_DWithin` on `users.home_location` within
         `buffer_meters` (default 2000m) where `subscribed_alerts = True`.
      3. Dispatches SMS/Email notifications, inserts records in `zone_alert_dispatches`
         and `audit_logs`, updates `flood_zones.alert_sent_at`, and broadcasts
         `ZONE_ALERT_DISPATCHED` via WebSocket.
    """
    return await _execute_send_zone_alert(
        zone_id=zone_id,
        buffer_meters=payload.buffer_meters if payload else 2000.0,
        custom_message=payload.custom_message if payload else None,
        current_admin=current_admin,
        db=db,
    )


@router.post(
    "/alerts/dispatch",
    response_model=SendZoneAlertResponse,
    summary="Dispatch predictive flood zone alert to subscribed nearby citizens (Admin only)",
)
async def dispatch_alert(
    payload: AlertDispatchRequest,
    current_admin: User = Depends(require_role(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db),
):
    """ADMIN only: Convenience dispatch endpoint accepting `zone_id` in the request body."""
    return await _execute_send_zone_alert(
        zone_id=payload.zone_id,
        buffer_meters=payload.buffer_meters,
        custom_message=payload.custom_message,
        current_admin=current_admin,
        db=db,
    )


# ==============================================================================
# 4. PATCH /admin/zones/{zone_id}/override (Manual Weather Prediction Override)
# ==============================================================================

@router.patch(
    "/admin/zones/{zone_id}/override",
    response_model=FloodZoneOut,
    summary="Admin manually overrides flood zone predicted color & rainfall telemetry",
)
async def override_zone_threat(
    zone_id: uuid.UUID,
    payload: ZoneOverrideRequest,
    current_admin: User = Depends(require_role(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db),
):
    """ADMIN only: Manually updates zone_color/prediction values and broadcasts WEATHER_PREDICTION_UPDATED."""
    stmt = select(FloodZone, ST_AsGeoJSON(FloodZone.geom).label("geojson_str")).where(FloodZone.id == zone_id)
    result = await db.execute(stmt)
    row = result.first()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Flood zone not found",
        )

    zone: FloodZone = row[0]
    geojson_dict = json.loads(row[1]) if row[1] else {}

    old_color = zone.zone_color
    zone.zone_color = payload.zone_color
    if payload.predicted_rainfall_mmh is not None:
        zone.predicted_rainfall_mmh = payload.predicted_rainfall_mmh
    if payload.flood_probability is not None:
        zone.flood_probability = payload.flood_probability
    if payload.prediction_horizon_mins is not None:
        zone.prediction_horizon_mins = payload.prediction_horizon_mins
    zone.updated_at = datetime.now(timezone.utc)

    audit_entry = AuditLog(
        id=uuid.uuid4(),
        actor_id=current_admin.id,
        actor_role=current_admin.role,
        action="WEATHER_OVERRIDE",
        target_id=f"ZONE:{zone.id}:{zone.name}:{old_color.value}->{zone.zone_color.value}",
    )
    db.add(audit_entry)

    await db.commit()
    await db.refresh(zone)

    await ws_manager.broadcast_weather_prediction({
        "zone_id": str(zone.id),
        "zone_name": zone.name,
        "zone_color": zone.zone_color.value,
        "rainfall_mmh": zone.rainfall_mmh,
        "predicted_rainfall_mmh": zone.predicted_rainfall_mmh,
        "flood_probability": zone.flood_probability,
        "prediction_horizon_mins": zone.prediction_horizon_mins,
        "updated_at": zone.updated_at.isoformat(),
    })

    return FloodZoneOut(
        id=zone.id,
        name=zone.name,
        zone_color=zone.zone_color,
        rainfall_mmh=zone.rainfall_mmh,
        predicted_rainfall_mmh=zone.predicted_rainfall_mmh,
        flood_probability=zone.flood_probability,
        prediction_horizon_mins=zone.prediction_horizon_mins,
        alert_sent_at=zone.alert_sent_at,
        updated_at=zone.updated_at,
        geojson=geojson_dict,
    )


# ==============================================================================
# 5. GET /admin/users (Admin & Citizen Directory)
# ==============================================================================

@router.get(
    "/admin/users",
    response_model=List[UserOut],
    summary="List registered admins and citizens (Admin only)",
)
async def list_users(
    role: Optional[UserRole] = Query(None),
    status_filter: Optional[UserStatus] = Query(None, alias="status"),
    current_admin: User = Depends(require_role(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db),
):
    """ADMIN only: Lists users filtered by role or status."""
    stmt = select(
        User,
        ST_Y(User.home_location).label("home_lat"),
        ST_X(User.home_location).label("home_lng"),
    ).order_by(User.role.asc(), User.created_at.desc())

    if role:
        stmt = stmt.where(User.role == role)
    if status_filter:
        stmt = stmt.where(User.status == status_filter)

    rows = (await db.execute(stmt)).all()
    return [
        UserOut(
            id=row[0].id,
            role=row[0].role,
            official_id=row[0].official_id,
            contact=row[0].contact,
            status=row[0].status,
            subscribed_alerts=row[0].subscribed_alerts,
            home_lat=float(row[1]) if row[1] is not None else None,
            home_lng=float(row[2]) if row[2] is not None else None,
            created_at=row[0].created_at,
        )
        for row in rows
    ]


# ==============================================================================
# 6. GET /admin/audit-logs (Immutable Compliance Log Retrieval)
# ==============================================================================

@router.get(
    "/admin/audit-logs",
    response_model=List[AuditLogOut],
    summary="Retrieve compliance audit logs (Admin only)",
)
async def get_audit_logs(
    limit: int = Query(50, ge=1, le=200),
    current_admin: User = Depends(require_role(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db),
):
    """ADMIN only: Retrieves immutable system audit logs ordered from newest to oldest."""
    stmt = select(AuditLog).order_by(AuditLog.timestamp.desc()).limit(limit)
    result = await db.execute(stmt)
    logs = result.scalars().all()
    return [AuditLogOut.model_validate(log) for log in logs]


# ==============================================================================
# 7. POST /sos (Citizen Emergency SOS Dispatch to Admin Command Center)
# ==============================================================================

_optional_bearer = HTTPBearer(auto_error=False)


@router.post(
    "/sos",
    response_model=CitizenSosResponse,
    summary="Trigger Citizen Emergency SOS with live GPS location and details to Admin",
)
async def trigger_citizen_sos(
    payload: CitizenSosRequest,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_optional_bearer),
    db: AsyncSession = Depends(get_db),
):
    """
    Logs an emergency SOS request in `audit_logs` and broadcasts a live
    `CITIZEN_SOS_ALERT` event to connected Admin Command Center clients.
    Works for both OTP-verified citizens and unauthenticated public visitors.
    """
    actor_user: Optional[User] = None
    if credentials and credentials.credentials:
        try:
            token_data = decode_access_token(credentials.credentials)
            user_id = token_data.get("user_id")
            if user_id:
                res = await db.execute(select(User).where(User.id == uuid.UUID(str(user_id))))
                actor_user = res.scalar_one_or_none()
        except Exception:
            actor_user = None

    citizen_contact = (
        (actor_user.contact if actor_user else None)
        or (payload.contact.strip() if payload.contact else None)
        or "Public Visitor"
    )
    now_utc = datetime.now(timezone.utc)
    sos_id = uuid.uuid4()

    coords_label = (
        f"{payload.lat:.5f},{payload.lng:.5f}"
        if payload.lat is not None and payload.lng is not None
        else "unknown"
    )
    target_summary = f"SOS:{citizen_contact}@{coords_label}"
    if payload.nearest_zone_name:
        target_summary = f"{target_summary}|{payload.nearest_zone_name}"

    audit = AuditLog(
        actor_id=actor_user.id if actor_user else None,
        actor_role=actor_user.role if actor_user else UserRole.CITIZEN,
        action="CITIZEN_SOS_TRIGGERED",
        target_id=target_summary[:255],
    )
    db.add(audit)
    await db.commit()

    await ws_manager.broadcast({
        "event": "CITIZEN_SOS_ALERT",
        "data": {
            "sos_id": str(sos_id),
            "citizen_contact": citizen_contact,
            "user_id": str(actor_user.id) if actor_user else None,
            "lat": payload.lat,
            "lng": payload.lng,
            "nearest_shelter_name": payload.nearest_shelter_name,
            "nearest_zone_name": payload.nearest_zone_name,
            "nearest_zone_color": payload.nearest_zone_color,
            "note": payload.note or "Emergency SOS triggered from Citizen Portal",
            "timestamp": now_utc.isoformat(),
        },
    })

    logger.warning(
        "[CITIZEN SOS] Contact=%s | Coords=%s | Zone=%s (%s) | Shelter=%s",
        citizen_contact,
        coords_label,
        payload.nearest_zone_name,
        payload.nearest_zone_color,
        payload.nearest_shelter_name,
    )

    return CitizenSosResponse(
        sos_id=sos_id,
        status="DISPATCHED",
        citizen_contact=citizen_contact,
        lat=payload.lat,
        lng=payload.lng,
        timestamp=now_utc,
        message="Emergency SOS sent to Admin Command Center with your location and details.",
    )
