# 🧠 RESILIO — Master System Architecture & Blueprint

> **MASTER SYSTEM SPECIFICATION:**  
> Single source of truth for the RESILIO AI Flash Flood Prediction & Spatial Alert Platform.

---

## 1. System Architecture Overview

```text
[Citizen Portal (React + Leaflet)] <---WebSockets / REST---> [FastAPI + scikit-learn AI] <---> [PostgreSQL 16 + PostGIS]
[Admin AI Console (React + Leaflet)] <------------------> [Weather Polling Worker]    <---> [OpenWeatherMap API]
```

### Core Design Decisions
1. **Light, Spacious Emergency UI:** Off-white background (`#F8FAFC`), deep slate typography (`#0F172A`), soft blue primary actions (`#2563EB`), and semantic zone color badges: `RED` (`#EF4444`), `ORANGE` (`#F97316`), `YELLOW` (`#F59E0B`), and `GREEN` (`#10B981`).
2. **Unified Landing Portal (`SlidingAuthPortal.jsx`):** Full-bleed interactive Leaflet.js map showing AI-predicted flood zone polygons and shelters, overlaid with a centered frosted-glass card toggling between `Citizen Access` (Direct `1070 / 112` Helpline, Public Live Weather & Shelters view, and Mobile/Email OTP subscription) and `Officials Login` (`ADM-*`).
3. **AI Weather Prediction Engine (`weather_ai.py`):** Uses `scikit-learn` (`RandomForestClassifier` + `GradientBoostingRegressor`) trained on hydrological/meteorological features (`rainfall_mmh`, `rainfall_3h_cum_mm`, `pressure_drop_hpa`, `humidity_pct`, `wind_gust_kmh`, `elevation_risk_factor`) to predict `zone_color`, `flood_probability`, `predicted_rainfall_mmh`, and `prediction_horizon_mins` for every `flood_zones` polygon.
4. **Role Hierarchy (`ADMIN` and `CITIZEN` Only):**
   - **`ADMIN` (`ADM-*`):** Zero-manual-work AI Threat Console with KPI metrics, split-screen map & predicted zone cards, one-click **`Send Zone Alert`** dispatch (`POST /api/v1/admin/zones/{zone_id}/send-alert`), citizen alert subscriber directory, and immutable `zone_alert_dispatches` + `audit_logs` viewers.
   - **`CITIZEN` (Public Visitor or OTP-Verified Subscriber):** Live AI weather forecast banner, real-time `ZONE_ALERT_DISPATCHED` banners, persistent **`1070 / 112`** emergency helpline buttons, nearby open shelter finder (`GET /api/v1/shelters/nearest`), and optional OTP subscription capturing `users.home_location` for `ST_DWithin` targeting.

---

## 2. Locked Data & Database Schemas

All geospatial geometries strictly use **SRID 4326 (`WGS 84`)**.

1. **`users`**:
   - `id (UUID PK)`, `role (ENUM: ADMIN, CITIZEN)`, `official_id (VARCHAR, nullable, unique)`, `contact (VARCHAR, unique)`, `password_hash (TEXT, nullable)`, `status (ENUM: ACTIVE, REVOKED)`, `home_location (GEOMETRY(Point, 4326), nullable)`, `subscribed_alerts (BOOLEAN DEFAULT TRUE)`, `created_at (TIMESTAMPTZ)`
2. **`flood_zones`**:
   - `id (UUID PK)`, `name (VARCHAR)`, `zone_color (ENUM: GREEN, YELLOW, ORANGE, RED)`, `rainfall_mmh (FLOAT)`, `predicted_rainfall_mmh (FLOAT)`, `flood_probability (FLOAT)`, `prediction_horizon_mins (INT)`, `geom (GEOMETRY(Polygon, 4326))`, `alert_sent_at (TIMESTAMPTZ, nullable)`, `updated_at (TIMESTAMPTZ)`
3. **`shelters`**:
   - `id (UUID PK)`, `name (VARCHAR)`, `capacity_total (INT)`, `capacity_used (INT)`, `status (ENUM: OPEN, FULL)`, `location (GEOMETRY(Point, 4326))`
4. **`zone_alert_dispatches`**:
   - `id (UUID PK)`, `zone_id (UUID FK -> flood_zones.id)`, `zone_color (ENUM: GREEN, YELLOW, ORANGE, RED)`, `message_template (TEXT)`, `recipients_count (INT)`, `triggered_by (UUID FK -> users.id)`, `dispatched_at (TIMESTAMPTZ)`
5. **`audit_logs`**:
   - `id (UUID PK)`, `actor_id (UUID FK -> users.id)`, `actor_role (ENUM: ADMIN, CITIZEN)`, `action (VARCHAR)`, `target_id (VARCHAR)`, `timestamp (TIMESTAMPTZ)`
   - Immutability trigger: `trg_audit_logs_enforce_immutable` unconditionally rejects `UPDATE` and `DELETE`.

---

## 3. Spatial Functions (`database/03_spatial_queries.sql`)
- `fn_detect_flood_zone(lat, lng)`: `ST_Contains` lookup returning intersecting zones ordered by `zone_color` severity.
- `fn_find_nearest_open_shelters(lat, lng, limit_count)`: `<->` KNN + `ST_Distance(::geography)` returning nearest `OPEN` shelters with remaining capacity in meters.
- `fn_get_citizens_in_alert_zone(target_zone_id, buffer_meters DEFAULT 2000)`: `ST_DWithin(::geography)` matching active, subscribed `CITIZEN` users within `buffer_meters` of the target flood polygon.
