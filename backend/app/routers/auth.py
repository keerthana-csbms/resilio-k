"""Authentication router for Citizens (OTP + spatial home location)
and Admins (Badge ID + Password + MFA).
"""

import re
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from geoalchemy2 import WKTElement
from geoalchemy2.functions import ST_X, ST_Y
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import (
    admin_clear_failures,
    admin_is_locked,
    admin_mark_password_ok,
    admin_password_step_done,
    admin_register_failure,
    create_access_token,
    discard_otp,
    generate_and_store_otp,
    get_current_user,
    verify_password,
    verify_shared_admin_code,
    verify_stored_otp,
)
from app.email_service import send_otp_email
from app.config import settings
from app.database import get_db
from app.models import User, UserRole, UserStatus
from app.schemas import (
    CitizenSendOtpRequest,
    CitizenSendOtpResponse,
    CitizenVerifyOtpRequest,
    OfficialSendOtpRequest,
    OfficialSendOtpResponse,
    OfficialVerifyOtpRequest,
    TokenResponse,
    UserOut,
)

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _dev_fixed_codes_active() -> bool:
    """Local development with a fixed DEV_OTP_CODE: no email is sent."""
    return settings.ENVIRONMENT.lower() == "development" and bool(settings.DEV_OTP_CODE)


router = APIRouter(
    prefix="/auth",
    tags=["Authentication & RBAC"],
)


def build_user_out(
    user: User,
    home_lat: Optional[float] = None,
    home_lng: Optional[float] = None,
) -> UserOut:
    """Build a clean UserOut response without raw WKB geometry serialization errors."""

    return UserOut(
        id=user.id,
        role=user.role,
        official_id=user.official_id,
        contact=user.contact,
        status=user.status,
        subscribed_alerts=user.subscribed_alerts,
        home_lat=home_lat,
        home_lng=home_lng,
        created_at=user.created_at,
    )


# ==============================================================================
# CITIZEN AUTHENTICATION
# Mobile/Email + OTP + Optional Home Coordinates
# ==============================================================================


@router.post(
    "/citizen/send-otp",
    response_model=CitizenSendOtpResponse,
    summary="Dispatch time-bound OTP to Citizen Mobile/Email",
)
async def send_citizen_otp(
    payload: CitizenSendOtpRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    The OTP is generated server-side and delivered through
    the configured delivery layer.
    """

    contact = payload.contact.strip()

    if not contact:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Contact identifier cannot be blank",
        )

    use_email = not _dev_fixed_codes_active()
    if use_email:
        contact = contact.lower()
        if not EMAIL_RE.match(contact):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Please enter a valid email address.",
            )

    # Find existing citizen account.
    stmt = select(User).where(User.contact == contact)
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    # Reject inactive accounts.
    if user and user.status != UserStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been deactivated. Access denied.",
        )

    # Create a new citizen account if this is a new contact.
    if not user:
        user = User(
            id=uuid.uuid4(),
            role=UserRole.CITIZEN,
            official_id=None,  # Citizens NEVER have an official ID
            contact=contact,
            password_hash=None,
            status=UserStatus.ACTIVE,
            subscribed_alerts=True,
        )

        db.add(user)
        await db.commit()
        await db.refresh(user)

    # Generate and securely store the OTP (only its hash is kept), then email it.
    otp_code = generate_and_store_otp(
        contact,
        purpose="citizen",
    )

    if use_email:
        try:
            await send_otp_email(contact, otp_code)
        except HTTPException:
            discard_otp(contact, purpose="citizen")  # let the user retry immediately
            raise

    return CitizenSendOtpResponse(
        message=f"We emailed a 6-digit code to {contact}",
        contact=contact,
        expires_in_seconds=settings.OTP_EXPIRY_MINUTES * 60,
    )


@router.post(
    "/citizen/verify-otp",
    response_model=TokenResponse,
    summary="Verify OTP, optionally register home coordinates, and return Citizen JWT",
)
async def verify_citizen_otp(
    payload: CitizenVerifyOtpRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Validates candidate OTP code against the transient cache.

    If optional `lat` and `lng` are provided, persists
    `users.home_location` using PostGIS SRID 4326 and updates
    the citizen's alert subscription preference.
    """

    contact = payload.contact.strip()
    if not _dev_fixed_codes_active():
        contact = contact.lower()
    code = payload.otp_code.strip()

    # Verify OTP.
    is_valid = verify_stored_otp(
        contact,
        code,
    )

    if not is_valid:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired OTP code. Please request a fresh code.",
        )

    # Fetch user and existing coordinates.
    stmt = select(
        User,
        ST_Y(User.home_location).label("home_lat"),
        ST_X(User.home_location).label("home_lng"),
    ).where(User.contact == contact)

    result = await db.execute(stmt)
    row = result.first()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User account not found",
        )

    user: User = row[0]

    home_lat: Optional[float] = (
        float(row[1]) if row[1] is not None else None
    )

    home_lng: Optional[float] = (
        float(row[2]) if row[2] is not None else None
    )

    # Check account status.
    if user.status != UserStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account has been deactivated by administration",
        )

    # Update optional home coordinates.
    if payload.lat is not None and payload.lng is not None:
        user.home_location = WKTElement(
            f"POINT({payload.lng} {payload.lat})",
            srid=4326,
        )

        user.subscribed_alerts = (
            True
            if payload.subscribed_alerts is None
            else payload.subscribed_alerts
        )

        home_lat = payload.lat
        home_lng = payload.lng

        await db.commit()
        await db.refresh(user)

    # Update alert subscription preference if coordinates were not supplied.
    elif (
        payload.subscribed_alerts is not None
        and user.subscribed_alerts != payload.subscribed_alerts
    ):
        user.subscribed_alerts = payload.subscribed_alerts

        await db.commit()
        await db.refresh(user)

    # Create JWT.
    access_token = create_access_token(
        subject=user.contact,
        role=user.role.value,
        user_id=str(user.id),
    )

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        role=user.role.value,
        user=build_user_out(
            user,
            home_lat=home_lat,
            home_lng=home_lng,
        ),
    )


# ==============================================================================
# ADMIN AUTHENTICATION
# ADM-* Badge + Password + OTP
# ==============================================================================


@router.post(
    "/official/send-otp",
    response_model=OfficialSendOtpResponse,
    summary="Validate administrator password and dispatch MFA OTP",
)
async def send_official_otp(
    payload: OfficialSendOtpRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Validates the administrator badge ID and password.

    If valid, generates a time-bound OTP for the administrator's
    registered contact.
    """

    badge_id = payload.official_id.strip().upper()

    if admin_is_locked(badge_id):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed attempts. Try again in 15 minutes.",
        )

    # Find administrator.
    stmt = select(User).where(
        User.official_id == badge_id
    )

    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    # Validate administrator identity.
    if not user or user.role != UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid administrator badge ID or credentials",
        )

    # Check account status.
    if user.status != UserStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: This administrator account is inactive",
        )

    # Verify administrator password.
    if not verify_password(
        payload.password,
        user.password_hash or "",
    ):
        admin_register_failure(badge_id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid administrator badge ID or credentials",
        )

    if admin_is_locked(badge_id):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed attempts. Try again in 15 minutes.",
        )

    admin_mark_password_ok(badge_id)

    if settings.ADMIN_ACCESS_CODE:
        # Shared fixed code: nothing to send. The admin already knows it.
        return OfficialSendOtpResponse(
            message="Password accepted. Enter the admin access code.",
            official_id=badge_id,
            expires_in_seconds=settings.OTP_EXPIRY_MINUTES * 60,
        )

    # Fallback (local development only): generate a one-time code and log it.
    generate_and_store_otp(
        user.contact,
        purpose="admin",
        force=True,
    )

    return OfficialSendOtpResponse(
        message="Verification code generated (development mode: see backend log).",
        official_id=badge_id,
        expires_in_seconds=settings.OTP_EXPIRY_MINUTES * 60,
    )


@router.post(
    "/official/verify-otp",
    response_model=TokenResponse,
    summary="Verify administrator MFA OTP and return JWT",
)
async def verify_official_otp(
    payload: OfficialVerifyOtpRequest,
    db: AsyncSession = Depends(get_db),
):
    """
    Verifies the administrator's time-bound OTP and returns
    a role-scoped JWT.
    """

    badge_id = payload.official_id.strip().upper()

    # Find administrator.
    stmt = select(User).where(
        User.official_id == badge_id
    )

    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    # Validate administrator identity.
    if not user or user.role != UserRole.ADMIN:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid administrator authentication request",
        )

    # Check account status.
    if user.status != UserStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: This administrator account is inactive",
        )

    if admin_is_locked(badge_id):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed attempts. Try again in 15 minutes.",
        )

    # The password step must have been completed recently (stops direct code guessing).
    if not admin_password_step_done(badge_id):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Enter your badge ID and password again.",
        )

    # Verify the shared fixed code, or (dev fallback) the generated one.
    if settings.ADMIN_ACCESS_CODE:
        code_ok = verify_shared_admin_code(payload.otp_code)
    else:
        code_ok = verify_stored_otp(user.contact, payload.otp_code.strip(), purpose="admin")

    if not code_ok:
        admin_register_failure(badge_id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect admin access code.",
        )

    admin_clear_failures(badge_id)

    # Create admin JWT.
    access_token = create_access_token(
        subject=user.contact,
        role=user.role.value,
        user_id=str(user.id),
    )

    return TokenResponse(
        access_token=access_token,
        token_type="bearer",
        role=user.role.value,
        user=build_user_out(user),
    )


# ==============================================================================
# SESSION VERIFICATION
# ==============================================================================


@router.get(
    "/me",
    response_model=UserOut,
    summary="Get profile and role of currently authenticated session",
)
async def get_current_user_profile(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Returns the profile for the currently active authenticated user,
    including home coordinates if set.
    """

    stmt = select(
        ST_Y(User.home_location).label("home_lat"),
        ST_X(User.home_location).label("home_lng"),
    ).where(User.id == current_user.id)

    row = (await db.execute(stmt)).first()

    home_lat = (
        float(row[0])
        if row and row[0] is not None
        else None
    )

    home_lng = (
        float(row[1])
        if row and row[1] is not None
        else None
    )

    return build_user_out(
        current_user,
        home_lat=home_lat,
        home_lng=home_lng,
    )
