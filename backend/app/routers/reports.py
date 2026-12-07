"""Citizen incident-photo reports. Photos live in the database, so they survive restarts."""

import logging
import uuid
from typing import List

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from geoalchemy2 import WKTElement
from geoalchemy2.functions import ST_X, ST_Y
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import get_current_user, require_role
from app.database import get_db
from app.models import IncidentReport, User, UserRole
from app.schemas import IncidentReportOut, IncidentStatusUpdate

logger = logging.getLogger("resilio.reports")
router = APIRouter(prefix="/reports", tags=["Incident Reports"])

MAX_IMAGE_BYTES = 8 * 1024 * 1024
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}


def detect_image_type(data: bytes):
    """Check file signatures rather than trusting the browser's MIME type."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _photo_url(report_id) -> str:
    return f"/api/v1/reports/{report_id}/photo"


@router.post("", response_model=IncidentReportOut, status_code=status.HTTP_201_CREATED,
             summary="Upload a geotagged incident photograph")
async def create_incident_report(
    category: str = Form(..., min_length=2, max_length=80),
    description: str = Form(default="", max_length=500),
    latitude: float = Form(..., ge=-90, le=90),
    longitude: float = Form(..., ge=-180, le=180),
    accuracy_m: float = Form(..., gt=0, le=100000),
    photo: UploadFile = File(...),
    current_user: User = Depends(require_role(UserRole.CITIZEN)),
    db: AsyncSession = Depends(get_db),
):
    if photo.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=415, detail="Upload a JPEG, PNG, or WebP image.")

    data = await photo.read(MAX_IMAGE_BYTES + 1)
    await photo.close()
    if not data:
        raise HTTPException(status_code=400, detail="The uploaded image is empty.")
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image is too large (max 8 MB).")

    detected = detect_image_type(data)
    if not detected or detected != photo.content_type:
        raise HTTPException(status_code=400, detail="The file content does not match its image type.")

    report = IncidentReport(
        id=uuid.uuid4(),
        user_id=current_user.id,
        category=category.strip(),
        description=description.strip(),
        image_data=data,
        image_content_type=detected,
        image_size_bytes=len(data),
        location=WKTElement(f"POINT({longitude} {latitude})", srid=4326),
        accuracy_m=accuracy_m,
        status="PENDING",
    )
    db.add(report)
    await db.commit()
    await db.refresh(report)

    return IncidentReportOut(
        id=report.id, category=report.category, description=report.description,
        photo_url=_photo_url(report.id), latitude=latitude, longitude=longitude,
        accuracy_m=report.accuracy_m, status=report.status, created_at=report.created_at,
        message="Incident report submitted successfully. It is awaiting verification.",
    )


@router.get("", response_model=List[IncidentReportOut], summary="Admin: list citizen incident reports")
async def list_incident_reports(
    limit: int = 100,
    _admin: User = Depends(require_role(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db),
):
    limit = max(1, min(limit, 200))
    stmt = (
        select(
            IncidentReport.id, IncidentReport.category, IncidentReport.description,
            IncidentReport.accuracy_m, IncidentReport.status, IncidentReport.created_at,
            ST_Y(IncidentReport.location).label("lat"), ST_X(IncidentReport.location).label("lng"),
            User.contact,
        )
        .join(User, User.id == IncidentReport.user_id)
        .order_by(IncidentReport.created_at.desc())
        .limit(limit)
    )
    rows = (await db.execute(stmt)).all()
    return [
        IncidentReportOut(
            id=r.id, category=r.category, description=r.description, photo_url=_photo_url(r.id),
            latitude=float(r.lat), longitude=float(r.lng), accuracy_m=r.accuracy_m,
            status=r.status, created_at=r.created_at, reporter=r.contact,
        )
        for r in rows
    ]


@router.get("/{report_id}/photo", summary="Fetch a report photo (admins, or the citizen who sent it)")
async def get_report_photo(
    report_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    row = (await db.execute(
        select(IncidentReport.image_data, IncidentReport.image_content_type, IncidentReport.user_id)
        .where(IncidentReport.id == report_id)
    )).first()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found.")
    if current_user.role != UserRole.ADMIN and row.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not allowed to view this photo.")
    return Response(content=bytes(row.image_data), media_type=row.image_content_type,
                    headers={"Cache-Control": "private, max-age=3600"})


@router.patch("/{report_id}/status", summary="Admin: verify / reject / resolve a report")
async def update_report_status(
    report_id: uuid.UUID,
    payload: IncidentStatusUpdate,
    _admin: User = Depends(require_role(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        update(IncidentReport).where(IncidentReport.id == report_id).values(status=payload.status)
    )
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="Report not found.")
    await db.commit()
    return {"id": str(report_id), "status": payload.status}
