"""FastAPI application entrypoint, WebSocket live stream endpoint, and predictive weather worker lifecycle."""

import asyncio
import json
import logging
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pathlib import Path
from app.db_init import init_database
from jose import JWTError, jwt
from sqlalchemy.exc import SQLAlchemyError

from app import __version__
from app.config import settings
from app.routers import auth, map_admin, reports
from app.weather_ai import flood_predictor
from app.weather_worker import run_weather_polling_worker
from app.ws_manager import ws_manager

logging.basicConfig(
    level=logging.INFO if not settings.DEBUG else logging.DEBUG,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("resilio.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Manages application lifecycle: AI model initialization and weather polling worker."""
    logger.info("Initializing RESILIO Predictive Flood Resilience backend...")
    await init_database()
    flood_predictor.ensure_trained()

    # Launch background meteorological prediction worker
    weather_task = asyncio.create_task(run_weather_polling_worker())

    yield

    logger.info("Shutting down RESILIO backend services...")
    weather_task.cancel()
    try:
        await weather_task
    except asyncio.CancelledError:
        pass


app = FastAPI(
    title=settings.PROJECT_NAME,
    version=__version__,
    description=(
        "RESILIO: Integrated Flash Flood Prediction & Spatial Alert Platform API. "
        "Scikit-learn flood risk engine, PostGIS geofencing, and real-time WebSocket alerts."
    ),
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
)

# ==============================================================================
# CORS MIDDLEWARE
# ==============================================================================
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.ALLOWED_ORIGINS,
    allow_credentials=False,  # auth uses Bearer tokens, not cookies
    allow_methods=["*"],
    allow_headers=["*"],
)


# ==============================================================================
# GLOBAL JSON EXCEPTION HANDLERS (Never return plain-text 500)
# ==============================================================================
@app.exception_handler(SQLAlchemyError)
async def sqlalchemy_exception_handler(request: Request, exc: SQLAlchemyError):
    """Logs the exact SQLAlchemy exception and returns structured JSON (503 for connectivity, 500 for query errors)."""
    logger.exception("Database error on %s %s: %s", request.method, request.url.path, exc)
    root_exc = getattr(exc, "orig", None) or getattr(exc, "__cause__", None) or exc
    detail_msg = str(root_exc).strip() or str(exc)

    conn_indicators = (
        "connection refused",
        "could not connect",
        "timeout",
        "winerror 1225",
        "connection does not exist",
        "connection was closed",
        "password authentication failed",
    )
    is_connectivity_error = isinstance(root_exc, OSError) or any(
        marker in detail_msg.lower() for marker in conn_indicators
    )

    if is_connectivity_error:
        return JSONResponse(
            status_code=503,
            content={
                "detail": (
                    f"Database connection unavailable ({detail_msg}). "
                    "Ensure PostgreSQL + PostGIS is running on port 5432 and matches backend/.env."
                )
            },
        )

    return JSONResponse(
        status_code=500,
        content={"detail": f"Database query error: {detail_msg}"},
    )


@app.exception_handler(OSError)
async def os_connection_exception_handler(request: Request, exc: OSError):
    """Handles connection refused / socket errors with structured JSON."""
    logger.error("Network/OS error on %s %s: %s", request.method, request.url.path, exc)
    return JSONResponse(
        status_code=503,
        content={
            "detail": f"Backend dependency connection failed: {exc}. Ensure PostgreSQL + PostGIS is running."
        },
    )


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Catches all unhandled exceptions and returns structured JSON instead of plain-text 500."""
    logger.exception("Unhandled exception on %s %s: %s", request.method, request.url.path, exc)
    return JSONResponse(
        status_code=500,
        content={"detail": f"Internal server error: {str(exc)}"},
    )


# ==============================================================================
# ROUTER INCLUSIONS (/api/v1)
# ==============================================================================
app.include_router(auth.router, prefix=settings.API_V1_PREFIX)
app.include_router(map_admin.router, prefix=settings.API_V1_PREFIX)
app.include_router(reports.router, prefix=settings.API_V1_PREFIX)


# ==============================================================================
# LIVE WEBSOCKET ALERT HUB (/ws/live)
# ==============================================================================
@app.websocket("/ws/live")
async def websocket_live_endpoint(
    websocket: WebSocket,
    token: Optional[str] = Query(None),
):
    """
    Bi-directional real-time WebSocket connection endpoint.
    Broadcasts:
      - WEATHER_PREDICTION_UPDATED: AI engine escalates/updates flood zone risk predictions.
      - ZONE_ALERT_DISPATCHED: Admin dispatches RED/ORANGE/YELLOW alerts to nearby citizens.
    Supports ping/pong heartbeats.
    """
    user_id: Optional[str] = None

    if token:
        try:
            payload = jwt.decode(
                token,
                settings.JWT_SECRET,
                algorithms=[settings.JWT_ALGORITHM],
            )
            user_id = payload.get("user_id")
        except JWTError:
            logger.warning("WebSocket attempted connection with invalid or expired JWT token")

    await ws_manager.connect(websocket, user_id=user_id)

    await ws_manager.send_json(websocket, {
        "event": "CONNECTED",
        "message": "Connected to RESILIO live predictive flood alert stream",
        "user_id": user_id,
    })

    try:
        while True:
            raw_text = await websocket.receive_text()
            if raw_text == "ping":
                await websocket.send_text("pong")
                continue

            try:
                data = json.loads(raw_text)
                if data.get("type") == "ping":
                    await ws_manager.send_json(websocket, {"type": "pong"})
            except json.JSONDecodeError:
                pass

    except WebSocketDisconnect:
        ws_manager.disconnect(websocket, user_id=user_id)
    except Exception as exc:
        logger.warning("Unexpected WebSocket error: %s", exc)
        ws_manager.disconnect(websocket, user_id=user_id)


# ==============================================================================
# HEALTH & METRICS ENDPOINTS
# ==============================================================================
@app.get("/health", tags=["System Health"])
async def health_check():
    """Service health and telemetry check."""
    return {
        "status": "healthy",
        "service": "resilio-backend",
        "version": __version__,
        "environment": settings.ENVIRONMENT,
        "active_websockets": len(ws_manager.active_connections),
    }


# ==============================================================================
# FRONTEND (built React app is copied into backend/static by the Dockerfile)
# One web address serves both the website and the API.
# ==============================================================================
STATIC_DIR = Path(__file__).resolve().parents[1] / "static"

if STATIC_DIR.exists():
    @app.get("/{full_path:path}", include_in_schema=False)
    async def serve_frontend(full_path: str):
        if full_path.startswith(("api/", "ws/", "docs", "redoc", "openapi.json")):
            return JSONResponse(status_code=404, content={"detail": "Not found"})
        candidate = (STATIC_DIR / full_path).resolve()
        if full_path and candidate.is_file() and STATIC_DIR in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(STATIC_DIR / "index.html")
else:
    @app.get("/", tags=["Root"])
    async def root():
        """Root API metadata (frontend not built into this image)."""
        return {
            "name": settings.PROJECT_NAME,
            "version": __version__,
            "documentation": "/docs",
            "live_websocket": "/ws/live",
        }
