-- ============================================================================
-- RESILIO FLASH FLOOD RESILIENCE & EMERGENCY RESPONSE PLATFORM
-- MODULE 1: SPATIAL QUERY PROCEDURES & KNN OPTIMIZATIONS
-- File: database/03_spatial_queries.sql
-- ============================================================================
-- Description:
--   Reusable PostGIS spatial functions, indexed KNN operators, and optimized
--   query patterns designed for the FastAPI backend (/api/v1) and Leaflet map engine.
--
-- Features:
--   1. ST_Contains geofence evaluation for AI flood zone prediction lookups.
--   2. Index-accelerated KNN (<->) + ST_Distance nearest OPEN shelter retrieval.
--   3. ST_DWithin spatial proximity targeting for OTP-registered citizen alerts.
--   4. Bounding box viewport query for the Leaflet Command Center.
-- ============================================================================

BEGIN;

-- Drop legacy functions if signatures changed during schema refactor
DROP FUNCTION IF EXISTS fn_get_active_sos_in_flood_zone(UUID);
DROP FUNCTION IF EXISTS fn_detect_flood_zone(DOUBLE PRECISION, DOUBLE PRECISION);
DROP FUNCTION IF EXISTS fn_find_nearest_open_shelters(DOUBLE PRECISION, DOUBLE PRECISION, INT);
DROP FUNCTION IF EXISTS fn_get_citizens_in_alert_zone(UUID, FLOAT);

-- ----------------------------------------------------------------------------
-- 1. FUNCTION: fn_detect_flood_zone(lat, lng)
-- ----------------------------------------------------------------------------
-- Evaluates whether a given WGS 84 coordinate (lat, lng) falls within one or more
-- flood hazard polygons using PostGIS ST_Contains.
-- Returns intersecting flood zones ordered by highest predicted zone_color severity.

CREATE OR REPLACE FUNCTION fn_detect_flood_zone(
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION
)
RETURNS TABLE (
    zone_id UUID,
    zone_name VARCHAR,
    zone_color zone_color,
    rainfall_mmh FLOAT,
    predicted_rainfall_mmh FLOAT,
    flood_probability FLOAT,
    prediction_horizon_mins INT,
    alert_sent_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT
        fz.id AS zone_id,
        fz.name AS zone_name,
        fz.zone_color,
        fz.rainfall_mmh,
        fz.predicted_rainfall_mmh,
        fz.flood_probability,
        fz.prediction_horizon_mins,
        fz.alert_sent_at,
        fz.updated_at
    FROM flood_zones fz
    WHERE ST_Contains(
        fz.geom,
        ST_SetSRID(ST_MakePoint(lng, lat), 4326)
    )
    ORDER BY
        CASE fz.zone_color
            WHEN 'RED'    THEN 1
            WHEN 'ORANGE' THEN 2
            WHEN 'YELLOW' THEN 3
            WHEN 'GREEN'  THEN 4
            ELSE 5
        END ASC;
$$;

COMMENT ON FUNCTION fn_detect_flood_zone(DOUBLE PRECISION, DOUBLE PRECISION) IS
'Detects all flood hazard zones containing the given lat/lng coordinates via ST_Contains.';


-- ----------------------------------------------------------------------------
-- 2. FUNCTION: fn_find_nearest_open_shelters(lat, lng, limit_count)
-- ----------------------------------------------------------------------------
-- Computes the top N nearest OPEN shelters with remaining capacity.
-- Combines PostGIS `<->` index operator for candidate ordering and geodesic
-- `ST_Distance(::geography)` for exact metric distance on the WGS 84 spheroid.

CREATE OR REPLACE FUNCTION fn_find_nearest_open_shelters(
    lat DOUBLE PRECISION,
    lng DOUBLE PRECISION,
    limit_count INT DEFAULT 3
)
RETURNS TABLE (
    shelter_id UUID,
    shelter_name VARCHAR,
    capacity_total INT,
    capacity_used INT,
    capacity_available INT,
    status shelter_status,
    distance_meters DOUBLE PRECISION,
    shelter_lat DOUBLE PRECISION,
    shelter_lng DOUBLE PRECISION,
    location_wkt TEXT
)
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT
        s.id AS shelter_id,
        s.name AS shelter_name,
        s.capacity_total,
        s.capacity_used,
        (s.capacity_total - s.capacity_used) AS capacity_available,
        s.status,
        ROUND(
            ST_Distance(
                s.location::geography,
                ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography
            )::numeric,
            1
        )::DOUBLE PRECISION AS distance_meters,
        ST_Y(s.location) AS shelter_lat,
        ST_X(s.location) AS shelter_lng,
        ST_AsText(s.location) AS location_wkt
    FROM shelters s
    WHERE s.status = 'OPEN'
      AND (s.capacity_total - s.capacity_used) > 0
    ORDER BY
        -- Index-accelerated KNN operator for ultra-fast candidate sorting
        s.location <-> ST_SetSRID(ST_MakePoint(lng, lat), 4326)
    LIMIT limit_count;
$$;

COMMENT ON FUNCTION fn_find_nearest_open_shelters(DOUBLE PRECISION, DOUBLE PRECISION, INT) IS
'Finds the top N nearest OPEN shelters with positive capacity ordered by KNN (<->) and ST_Distance in meters.';


-- ----------------------------------------------------------------------------
-- 3. FUNCTION: fn_get_citizens_in_alert_zone(target_zone_id, buffer_meters)
-- ----------------------------------------------------------------------------
-- Targets all ACTIVE, alert-subscribed CITIZEN accounts whose home_location
-- lies inside or within `buffer_meters` (default 2000m) of a designated flood zone.
-- Uses ST_DWithin on WGS 84 geography for accurate metric perimeter matching.

CREATE OR REPLACE FUNCTION fn_get_citizens_in_alert_zone(
    target_zone_id UUID,
    buffer_meters FLOAT DEFAULT 2000
)
RETURNS TABLE (
    citizen_id UUID,
    contact VARCHAR,
    home_lat DOUBLE PRECISION,
    home_lng DOUBLE PRECISION,
    distance_meters DOUBLE PRECISION
)
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT
        u.id AS citizen_id,
        u.contact,
        ST_Y(u.home_location) AS home_lat,
        ST_X(u.home_location) AS home_lng,
        ROUND(
            ST_Distance(
                u.home_location::geography,
                fz.geom::geography
            )::numeric,
            1
        )::DOUBLE PRECISION AS distance_meters
    FROM users u
    JOIN flood_zones fz ON fz.id = target_zone_id
    WHERE u.role = 'CITIZEN'
      AND u.status = 'ACTIVE'
      AND u.subscribed_alerts = TRUE
      AND u.home_location IS NOT NULL
      AND ST_DWithin(
          u.home_location::geography,
          fz.geom::geography,
          buffer_meters
      )
    ORDER BY distance_meters ASC, u.created_at ASC;
$$;

COMMENT ON FUNCTION fn_get_citizens_in_alert_zone(UUID, FLOAT) IS
'Returns subscribed active CITIZEN users inside or within buffer_meters of target_zone_id using ST_DWithin.';


-- ----------------------------------------------------------------------------
-- 4. RAW PARAMETERIZED SQL PATTERNS (FOR FASTAPI ASYNCPG / SQLALCHEMY)
-- ----------------------------------------------------------------------------

-- A. Detect Zone & Prediction State from Citizen Coordinate
-- Parameters: :lat (float), :lng (float)
/*
SELECT
    fz.id,
    fz.name,
    fz.zone_color,
    fz.rainfall_mmh,
    fz.predicted_rainfall_mmh,
    fz.flood_probability,
    fz.prediction_horizon_mins
FROM flood_zones fz
WHERE ST_Contains(
    fz.geom,
    ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)
)
LIMIT 1;
*/

-- B. Top N Nearest Open Shelters Query (FastAPI GET /shelters/nearest)
-- Parameters: :lat (float), :lng (float), :limit_count (int)
/*
SELECT
    s.id,
    s.name,
    s.capacity_total,
    s.capacity_used,
    (s.capacity_total - s.capacity_used) AS capacity_available,
    s.status,
    ST_X(s.location) AS lng,
    ST_Y(s.location) AS lat,
    ROUND(
        ST_Distance(
            s.location::geography,
            ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)::geography
        )::numeric,
        1
    ) AS distance_meters
FROM shelters s
WHERE s.status = 'OPEN'
  AND (s.capacity_total - s.capacity_used) > 0
ORDER BY s.location <-> ST_SetSRID(ST_MakePoint(:lng, :lat), 4326)
LIMIT :limit_count;
*/

-- C. Target Citizens for Red/Orange/Yellow Zone Alert Dispatch
-- Parameters: :target_zone_id (uuid), :buffer_meters (float)
/*
SELECT
    u.id,
    u.contact,
    ST_Y(u.home_location) AS home_lat,
    ST_X(u.home_location) AS home_lng,
    ROUND(
        ST_Distance(
            u.home_location::geography,
            fz.geom::geography
        )::numeric,
        1
    ) AS distance_meters
FROM users u
JOIN flood_zones fz ON fz.id = :target_zone_id
WHERE u.role = 'CITIZEN'
  AND u.status = 'ACTIVE'
  AND u.subscribed_alerts = TRUE
  AND u.home_location IS NOT NULL
  AND ST_DWithin(u.home_location::geography, fz.geom::geography, :buffer_meters)
ORDER BY distance_meters ASC;
*/

-- D. Map Viewport Bounding Box Filter (FastAPI GET /map/state?bbox=minLon,minLat,maxLon,maxLat)
-- Parameters: :min_lon, :min_lat, :max_lon, :max_lat
/*
SELECT
    json_build_object(
        'flood_zones', (
            SELECT coalesce(json_agg(json_build_object(
                'id', fz.id,
                'name', fz.name,
                'zone_color', fz.zone_color,
                'rainfall_mmh', fz.rainfall_mmh,
                'predicted_rainfall_mmh', fz.predicted_rainfall_mmh,
                'flood_probability', fz.flood_probability,
                'prediction_horizon_mins', fz.prediction_horizon_mins,
                'alert_sent_at', fz.alert_sent_at,
                'geojson', ST_AsGeoJSON(fz.geom)::json
            )), '[]'::json)
            FROM flood_zones fz
            WHERE ST_Intersects(fz.geom, ST_MakeEnvelope(:min_lon, :min_lat, :max_lon, :max_lat, 4326))
        ),
        'shelters', (
            SELECT coalesce(json_agg(json_build_object(
                'id', sh.id,
                'name', sh.name,
                'capacity_total', sh.capacity_total,
                'capacity_used', sh.capacity_used,
                'status', sh.status,
                'geojson', ST_AsGeoJSON(sh.location)::json
            )), '[]'::json)
            FROM shelters sh
            WHERE ST_Intersects(sh.location, ST_MakeEnvelope(:min_lon, :min_lat, :max_lon, :max_lat, 4326))
        )
    ) AS map_state;
*/

-- ----------------------------------------------------------------------------
-- 5. VERIFICATION TESTS (SAMPLE INVOCATIONS)
-- ----------------------------------------------------------------------------
-- Test 1: Coordinate in Bellandur Lake Basin (lat=12.9380, lng=77.6680)
-- Expected: Detects 'Bellandur Lake Basin (Agara - Bellandur)' with zone_color 'RED'
SELECT * FROM fn_detect_flood_zone(12.9380, 77.6680);

-- Test 2: Nearest Open Shelters from Bellandur Coordinate
-- Expected: Top 3 shelters ordered by distance in meters (excluding FULL shelters)
SELECT * FROM fn_find_nearest_open_shelters(12.9380, 77.6680, 3);

-- Test 3: Subscribed Citizens within 2000m of Bellandur Lake Basin (RED zone)
SELECT * FROM fn_get_citizens_in_alert_zone('44444444-4444-4444-8444-444444444001', 2000);

COMMIT;
