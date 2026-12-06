"""Authentication, JWT token lifecycle, password hashing, OTP and RBAC."""

import hashlib
import hmac
import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Dict, Optional

import bcrypt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_db
from app.models import User, UserRole, UserStatus

logger = logging.getLogger("resilio.auth")

security = HTTPBearer(auto_error=False)

# Temporary single-server OTP storage.
# Replace with Redis/database storage when running multiple backend instances.
_OTP_CACHE: Dict[str, Dict[str, object]] = {}


# ==============================================================================
# PASSWORD & HASHING
# ==============================================================================

def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against a bcrypt hash."""
    if not plain_password or not hashed_password:
        return False

    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"),
            hashed_password.encode("utf-8"),
        )
    except Exception as exc:
        logger.warning("Password verification failed safely: %s", exc)
        return False


def get_password_hash(password: str) -> str:
    """Generate a bcrypt password hash."""
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(
        password.encode("utf-8"),
        salt,
    ).decode("utf-8")


# ==============================================================================
# JWT
# ==============================================================================

def create_access_token(
    subject: str,
    role: str,
    user_id: Optional[str] = None,
    expires_delta: Optional[timedelta] = None,
) -> str:
    """Create a signed JWT access token."""
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(
            minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES
        )

    payload = {
        "sub": subject,
        "role": role,
        "user_id": user_id,
        "exp": expire,
        "iat": datetime.now(timezone.utc),
    }

    return jwt.encode(
        payload,
        settings.JWT_SECRET,
        algorithm=settings.JWT_ALGORITHM,
    )


def decode_access_token(token: str) -> dict:
    """Decode and validate a JWT."""
    try:
        return jwt.decode(
            token,
            settings.JWT_SECRET,
            algorithms=[settings.JWT_ALGORITHM],
        )
    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid, expired, or malformed authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )


# ==============================================================================
# OTP
# ==============================================================================

def _otp_cache_key(purpose: str, identifier: str) -> str:
    return f"{purpose}:{identifier.strip().lower()}"


def _hash_otp(
    purpose: str,
    identifier: str,
    code: str,
) -> str:
    """
    Hash OTP using a server secret.

    The plaintext OTP is never stored in the cache.
    """
    message = (
        f"{purpose}:{identifier.strip().lower()}:{code}"
    ).encode("utf-8")

    return hmac.new(
        settings.JWT_SECRET.encode("utf-8"),
        message,
        hashlib.sha256,
    ).hexdigest()


def generate_and_store_otp(
    identifier: str,
    purpose: str = "citizen",
    force: bool = False,
) -> str:
    """
    Generate a random 6-digit OTP and store only its hash.

    The returned plaintext is intended only for the delivery layer.
    """
    cache_key = _otp_cache_key(purpose, identifier)
    now = datetime.now(timezone.utc)

    existing = _OTP_CACHE.get(cache_key)

    if (
        existing
        and not force
        and now < existing["resend_available_at"]
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Please wait before requesting another OTP.",
        )

    otp_code = f"{secrets.randbelow(1_000_000):06d}"
    
    # Development convenience: fixed codes, never active in production.
    if settings.ENVIRONMENT.lower() == "development":
        fixed = settings.DEV_MFA_CODE if purpose == "admin" else settings.DEV_OTP_CODE
        if fixed:
            otp_code = fixed

    _OTP_CACHE[cache_key] = {
        "otp_hash": _hash_otp(
            purpose,
            identifier,
            otp_code,
        ),
        "expires_at": now + timedelta(
            minutes=settings.OTP_EXPIRY_MINUTES
        ),
        "resend_available_at": now + timedelta(
            seconds=settings.OTP_RESEND_COOLDOWN_SECONDS
        ),
        "attempts": 0,
    }

    # Delivery happens in the router (email via Resend); never log codes outside development.
    if settings.ENVIRONMENT.lower() == "development":
        logger.info("OTP for %s [%s]: %s", identifier, purpose, otp_code)
    else:
        logger.info("OTP generated for %s [%s]", identifier, purpose)

    return otp_code


def discard_otp(identifier: str, purpose: str = "citizen") -> None:
    """Forget a stored OTP (used when email delivery fails so the user can retry at once)."""
    _OTP_CACHE.pop(_otp_cache_key(purpose, identifier), None)


# ------------------------------------------------------------------------------
# Shared-admin-code sign in (fixed code, protected against guessing)
# ------------------------------------------------------------------------------
_ADMIN_STEP1_OK: Dict[str, datetime] = {}      # badge -> password verified until
_ADMIN_FAILS: Dict[str, Dict[str, object]] = {}  # badge -> {count, locked_until}
_ADMIN_MAX_FAILS = 5
_ADMIN_LOCK_MINUTES = 15


def admin_mark_password_ok(badge_id: str) -> None:
    _ADMIN_STEP1_OK[badge_id] = datetime.now(timezone.utc) + timedelta(
        minutes=settings.OTP_EXPIRY_MINUTES
    )


def admin_password_step_done(badge_id: str) -> bool:
    until = _ADMIN_STEP1_OK.get(badge_id)
    return bool(until and datetime.now(timezone.utc) < until)


def admin_is_locked(badge_id: str) -> bool:
    entry = _ADMIN_FAILS.get(badge_id)
    if not entry:
        return False
    locked_until = entry.get("locked_until")
    if locked_until and datetime.now(timezone.utc) < locked_until:
        return True
    if locked_until:
        _ADMIN_FAILS.pop(badge_id, None)
    return False


def admin_register_failure(badge_id: str) -> None:
    entry = _ADMIN_FAILS.setdefault(badge_id, {"count": 0, "locked_until": None})
    entry["count"] += 1
    if entry["count"] >= _ADMIN_MAX_FAILS:
        entry["locked_until"] = datetime.now(timezone.utc) + timedelta(minutes=_ADMIN_LOCK_MINUTES)
        entry["count"] = 0
        _ADMIN_STEP1_OK.pop(badge_id, None)


def admin_clear_failures(badge_id: str) -> None:
    _ADMIN_FAILS.pop(badge_id, None)
    _ADMIN_STEP1_OK.pop(badge_id, None)


def verify_shared_admin_code(code: str) -> bool:
    expected = settings.ADMIN_ACCESS_CODE
    if not expected:
        return False
    return hmac.compare_digest(code.strip().encode("utf-8"), expected.encode("utf-8"))


def verify_stored_otp(
    identifier: str,
    code: str,
    purpose: str = "citizen",
) -> bool:
    """
    Verify an OTP.

    Rules:
    - expires after configured TTL
    - maximum failed attempts
    - successful OTP is immediately consumed
    - OTP cannot be reused
    """
    cache_key = _otp_cache_key(purpose, identifier)
    entry = _OTP_CACHE.get(cache_key)

    if not entry:
        return False

    now = datetime.now(timezone.utc)

    if now > entry["expires_at"]:
        _OTP_CACHE.pop(cache_key, None)
        return False

    entry["attempts"] += 1

    if entry["attempts"] > settings.OTP_MAX_ATTEMPTS:
        _OTP_CACHE.pop(cache_key, None)
        return False

    candidate_hash = _hash_otp(
        purpose,
        identifier,
        code.strip(),
    )

    if hmac.compare_digest(
        candidate_hash,
        entry["otp_hash"],
    ):
        # One-time use.
        _OTP_CACHE.pop(cache_key, None)
        return True

    if entry["attempts"] >= settings.OTP_MAX_ATTEMPTS:
        _OTP_CACHE.pop(cache_key, None)

    return False


# ==============================================================================
# RBAC
# ==============================================================================

async def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User:
    """
    Extract JWT, validate it and perform a live database lookup.
    """
    if not credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials were not provided",
            headers={"WWW-Authenticate": "Bearer"},
        )

    payload = decode_access_token(credentials.credentials)

    user_id_str = payload.get("user_id")
    subject = payload.get("sub")

    if not user_id_str and not subject:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token payload is missing user identifiers",
        )

    stmt = select(User)

    if user_id_str:
        try:
            user_uuid = uuid.UUID(user_id_str)
            stmt = stmt.where(User.id == user_uuid)
        except ValueError:
            stmt = stmt.where(User.contact == subject)
    else:
        stmt = stmt.where(User.contact == subject)

    result = await db.execute(stmt)
    user = result.scalar_one_or_none()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account no longer exists in system",
        )

    if user.status != UserStatus.ACTIVE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Your account has been REVOKED by an administrator",
        )

    return user


async def get_optional_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> Optional[User]:
    """Optional authentication dependency."""
    if not credentials:
        return None

    try:
        return await get_current_user(credentials, db)
    except HTTPException:
        return None


def require_role(*allowed_roles: UserRole):
    """Create a dependency enforcing specific roles."""

    async def role_checker(
        current_user: User = Depends(get_current_user),
    ) -> User:
        if current_user.role not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Operation not permitted. Required role: "
                    f"{[r.value for r in allowed_roles]} "
                    f"(current: {current_user.role.value})"
                ),
            )

        return current_user

    return role_checker
