"""Background worker polling meteorological telemetry and running AI flood predictions."""

import asyncio
import logging
import random
from datetime import datetime, timezone
from typing import Dict, Optional

import httpx
from geoalchemy2.functions import ST_Centroid, ST_X, ST_Y
from sqlalchemy import select

from app.config import settings
from app.database import AsyncSessionLocal
from app.models import FloodZone, ZoneColor
from app.weather_ai import predict_zone_risk
from app.ws_manager import ws_manager

logger = logging.getLogger("resilio.weather_worker")

# Severity ranking to detect escalation events cleanly
COLOR_SEVERITY: Dict[ZoneColor, int] = {
    ZoneColor.GREEN: 0,
    ZoneColor.YELLOW: 1,
    ZoneColor.ORANGE: 2,
    ZoneColor.RED: 3,
}


def estimate_elevation_risk(zone_name: str) -> float:
    """Derives hydrological basin susceptibility factor [0.1, 1.0] from catchment profile."""
    lower = zone_name.lower()
    if "basin" in lower or "depression" in lower or "marsh" in lower:
        return 0.88
    if "channel" in lower or "corridor" in lower:
        return 0.65
    if "ridge" in lower or "elevated" in lower:
        return 0.22
    return 0.55


async def fetch_openweathermap_features(
    client: httpx.AsyncClient,
    lat: float,
    lon: float,
    zone_name: str,
) -> Optional[Dict[str, float]]:
    """Queries OpenWeatherMap API for current meteorological features."""
    if not settings.OPENWEATHER_API_KEY:
        return None

    url = "https://api.openweathermap.org/data/2.5/weather"
    params = {
        "lat": lat,
        "lon": lon,
        "appid": settings.OPENWEATHER_API_KEY,
        "units": "metric",
    }
    try:
        response = await client.get(url, params=params, timeout=10.0)
        if response.status_code == 200:
            data = response.json()
            rain_data = data.get("rain", {})
            main_data = data.get("main", {})
            wind_data = data.get("wind", {})

            rainfall_1h = float(rain_data.get("1h", 0.0))
            rainfall_3h = float(rain_data.get("3h", rainfall_1h * 2.1))
            pressure_hpa = float(main_data.get("pressure", 1010.0))
            humidity_pct = float(main_data.get("humidity", 75.0))
            wind_gust_kmh = float(wind_data.get("gust", wind_data.get("speed", 4.0))) * 3.6

            return {
                "rainfall_mmh": rainfall_1h,
                "rainfall_3h_cum_mm": rainfall_3h,
                "pressure_drop_hpa": max(0.0, 1013.25 - pressure_hpa),
                "humidity_pct": humidity_pct,
                "wind_gust_kmh": wind_gust_kmh,
                "elevation_risk_factor": estimate_elevation_risk(zone_name),
            }

        logger.warning(f"OpenWeatherMap returned status {response.status_code}: {response.text}")
        return None
    except Exception as exc:
        logger.error(f"Error connecting to OpenWeatherMap for ({lat}, {lon}): {exc}")
        return None


def simulate_meteorological_features(zone: FloodZone) -> Dict[str, float]:
    """Generates realistic monsoon telemetry fluctuations when no API key is configured."""
    variation = random.uniform(-3.0, 3.5)
    rainfall_mmh = max(0.0, round(zone.rainfall_mmh + variation, 1))

    # Occasional storm intensification pulse for elevated basins
    if zone.zone_color in (ZoneColor.YELLOW, ZoneColor.ORANGE) and random.random() < 0.15:
        rainfall_mmh = min(145.0, round(rainfall_mmh + 14.0, 1))

    elevation_risk = estimate_elevation_risk(zone.name)
    return {
        "rainfall_mmh": rainfall_mmh,
        "rainfall_3h_cum_mm": round(rainfall_mmh * random.uniform(1.7, 2.3), 1),
        "pressure_drop_hpa": round(max(0.5, (rainfall_mmh / 18.0) + random.uniform(0.5, 2.5)), 2),
        "humidity_pct": min(100.0, round(62.0 + rainfall_mmh * 0.28 + random.uniform(-3.0, 3.0), 1)),
        "wind_gust_kmh": round(16.0 + rainfall_mmh * 0.45 + random.uniform(-4.0, 6.0), 1),
        "elevation_risk_factor": elevation_risk,
    }


async def poll_flood_zones_weather() -> None:
    """
    Core predictive polling cycle:
      1. Loads all flood hazard zones with centroid coordinates.
      2. Obtains meteorological features (live OpenWeatherMap or simulator fallback).
      3. Evaluates flash-flood risk via scikit-learn `predict_zone_risk()`.
      4. Persists updated predictions to PostgreSQL and broadcasts
         `WEATHER_PREDICTION_UPDATED` whenever any zone escalates to YELLOW, ORANGE, or RED.
    """
    async with AsyncSessionLocal() as db:
        try:
            centroid_geom = ST_Centroid(FloodZone.geom)
            stmt = select(
                FloodZone,
                ST_X(centroid_geom).label("centroid_lon"),
                ST_Y(centroid_geom).label("centroid_lat"),
            )
            result = await db.execute(stmt)
            rows = result.all()

            if not rows:
                return

            async with httpx.AsyncClient() as http_client:
                for row in rows:
                    zone: FloodZone = row[0]
                    lon: float = float(row[1])
                    lat: float = float(row[2])

                    features = await fetch_openweathermap_features(http_client, lat, lon, zone.name)
                    if features is None:
                        features = simulate_meteorological_features(zone)

                    prediction = predict_zone_risk(features)
                    new_color = ZoneColor(prediction["zone_color"])
                    old_color = zone.zone_color
                    new_rainfall = features["rainfall_mmh"]
                    new_pred_rainfall = prediction["predicted_rainfall_mmh"]
                    new_prob = prediction["flood_probability"]
                    new_horizon = prediction["prediction_horizon_mins"]

                    color_changed = new_color != old_color
                    escalated = COLOR_SEVERITY[new_color] > COLOR_SEVERITY[old_color]
                    significant_shift = abs(new_pred_rainfall - zone.predicted_rainfall_mmh) >= 5.0

                    if color_changed or significant_shift:
                        zone.zone_color = new_color
                        zone.rainfall_mmh = new_rainfall
                        zone.predicted_rainfall_mmh = new_pred_rainfall
                        zone.flood_probability = new_prob
                        zone.prediction_horizon_mins = new_horizon
                        zone.updated_at = datetime.now(timezone.utc)
                        await db.commit()

                        logger.info(
                            "AI Prediction for '%s': %s -> %s (pred=%.1f mm/h, prob=%.2f, horizon=%d mins)",
                            zone.name,
                            old_color.value,
                            new_color.value,
                            new_pred_rainfall,
                            new_prob,
                            new_horizon,
                        )

                        # Broadcast WEATHER_PREDICTION_UPDATED when escalating to YELLOW, ORANGE, or RED
                        # (or when an elevated zone's forecast shifts)
                        if new_color in (ZoneColor.YELLOW, ZoneColor.ORANGE, ZoneColor.RED) and (
                            escalated or color_changed or significant_shift
                        ):
                            await ws_manager.broadcast_weather_prediction({
                                "zone_id": str(zone.id),
                                "zone_name": zone.name,
                                "zone_color": new_color.value,
                                "rainfall_mmh": new_rainfall,
                                "predicted_rainfall_mmh": new_pred_rainfall,
                                "flood_probability": new_prob,
                                "prediction_horizon_mins": new_horizon,
                                "updated_at": zone.updated_at.isoformat(),
                            })

        except Exception as exc:
            logger.error(f"Error during predictive weather polling: {exc}", exc_info=True)


async def run_weather_polling_worker() -> None:
    """Continuous background loop running during FastAPI server lifecycle."""
    if not settings.ENABLE_WEATHER_WORKER:
        logger.info("Weather polling background worker is disabled via configuration.")
        return

    logger.info(
        f"Starting AI Predictive Weather Worker (Interval: {settings.WEATHER_POLL_INTERVAL_SECONDS}s)"
    )

    while True:
        try:
            await poll_flood_zones_weather()
        except asyncio.CancelledError:
            logger.info("Weather polling worker cancelled gracefully.")
            break
        except Exception as exc:
            logger.error(f"Unexpected exception in weather worker loop: {exc}")

        try:
            await asyncio.sleep(settings.WEATHER_POLL_INTERVAL_SECONDS)
        except asyncio.CancelledError:
            break
