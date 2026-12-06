"""Email delivery through Resend (https://resend.com) using plain HTTPS."""

import logging

import httpx
from fastapi import HTTPException, status

from app.config import settings

logger = logging.getLogger("resilio.email")

RESEND_URL = "https://api.resend.com/emails"


async def send_otp_email(to_email: str, code: str) -> None:
    """Send a sign-in code. Raises HTTPException(502/503) with a readable message on failure."""
    if not settings.RESEND_API_KEY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Email sending is not configured on the server (RESEND_API_KEY missing).",
        )

    minutes = settings.OTP_EXPIRY_MINUTES
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px">
      <h2 style="margin:0 0 4px;color:#1d4ed8">RESILIO</h2>
      <p style="margin:0 0 16px;color:#475569;font-size:13px">Flash flood alerts for your neighbourhood</p>
      <p style="color:#0f172a">Your sign-in code is:</p>
      <p style="font-size:34px;letter-spacing:8px;font-weight:bold;color:#0f172a;margin:8px 0">{code}</p>
      <p style="color:#64748b;font-size:12px">It expires in {minutes} minutes. If you didn't request it, ignore this email.</p>
    </div>
    """

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.post(
                RESEND_URL,
                headers={"Authorization": f"Bearer {settings.RESEND_API_KEY}"},
                json={
                    "from": settings.EMAIL_FROM,
                    "to": [to_email],
                    "subject": f"{code} is your RESILIO sign-in code",
                    "html": html,
                    "text": f"Your RESILIO sign-in code is {code}. It expires in {minutes} minutes.",
                },
            )
    except httpx.HTTPError as exc:
        logger.error("Resend request failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not reach the email service. Please try again.",
        )

    if resp.status_code >= 400:
        logger.error("Resend rejected email (%s): %s", resp.status_code, resp.text)
        # 403 with an unverified domain is the most common first-time problem.
        detail = "Could not send the verification email. Please try again."
        if resp.status_code in (401, 403, 422) and settings.DEBUG:
            detail = f"Resend error {resp.status_code}: {resp.text}"
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=detail)
