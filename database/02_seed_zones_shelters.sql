-- ============================================================================
-- RESILIO FLASH FLOOD RESILIENCE & EMERGENCY RESPONSE PLATFORM
-- MODULE 1: SEED DATA GENERATION SPECIFICATION
-- File: database/02_seed_zones_shelters.sql
-- ============================================================================
-- Description:
--   Seeds realistic development and testing records for:
--     1. System users (2 ADMIN, 5 CITIZEN with home_location SRID 4326) with
--        bcrypt hashes for Admins and strict official_id schema conformance.
--     2. 5 realistic flood hazard polygons across low-lying river basins
--        and urban depressions covering GREEN, YELLOW, ORANGE, and RED states
--        with AI rainfall & flood probability predictions.
--     3. 6 strategically distributed emergency shelters (OPEN / FULL).
--     4. Baseline zone alert dispatches and immutable audit logs.
--
-- Note on Security & Credentials:
--   - No Aadhaar, PAN, or government national identity numbers are included.
--   - Only ADMIN and CITIZEN roles exist.
--   - Default test password for seeded Admins: "ResilioPass@2026"
--   - Citizens authenticate via mobile/email OTP (password_hash is optional/null).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. SEED USERS (2 ADMIN + 5 CITIZEN Accounts)
-- ----------------------------------------------------------------------------
-- Bcrypt Hash for "ResilioPass@2026" (Cost 12):
-- $2a$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewY5GyY0mup2qV7u

DO $$
DECLARE
    v_admin_pwd_hash TEXT;
BEGIN
    -- Generate standard Blowfish bcrypt hash (12 rounds) or fallback to verified constant
    BEGIN
        v_admin_pwd_hash := crypt('ResilioPass@2026', gen_salt('bf', 12));
    EXCEPTION WHEN OTHERS THEN
        v_admin_pwd_hash := '$2a$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewY5GyY0mup2qV7u';
    END;

    -- A. Seed 2 ADMIN Accounts
    INSERT INTO users (id, role, official_id, contact, password_hash, status, home_location, subscribed_alerts)
    VALUES
        ('11111111-1111-4111-8111-111111111001', 'ADMIN', 'ADM-1001', '+919800001001', v_admin_pwd_hash, 'ACTIVE', NULL, FALSE),
        ('11111111-1111-4111-8111-111111111002', 'ADMIN', 'ADM-1002', '+919800001002', v_admin_pwd_hash, 'ACTIVE', NULL, FALSE)
    ON CONFLICT (contact) DO UPDATE
    SET role = EXCLUDED.role,
        official_id = EXCLUDED.official_id,
        password_hash = EXCLUDED.password_hash,
        status = EXCLUDED.status,
        home_location = EXCLUDED.home_location,
        subscribed_alerts = EXCLUDED.subscribed_alerts;

    -- B. Seed 5 CITIZEN Accounts with home_location coordinates inside/near Bengaluru flood polygons
    INSERT INTO users (id, role, official_id, contact, password_hash, status, home_location, subscribed_alerts)
    VALUES
        -- Citizen 1: Inside Bellandur Lake Basin (RED zone)
        (
            '33333333-3333-4333-8333-333333333001',
            'CITIZEN',
            NULL,
            '+919876543210',
            NULL,
            'ACTIVE',
            ST_GeomFromText('POINT(77.6680 12.9380)', 4326),
            TRUE
        ),
        -- Citizen 2: ~1.1km west of Bellandur Lake Basin (within 2km buffer of RED zone)
        (
            '33333333-3333-4333-8333-333333333002',
            'CITIZEN',
            NULL,
            'citizen.deepa@example.com',
            NULL,
            'ACTIVE',
            ST_GeomFromText('POINT(77.6460 12.9420)', 4326),
            TRUE
        ),
        -- Citizen 3: Inside Koramangala 4th Block Valley (ORANGE zone)
        (
            '33333333-3333-4333-8333-333333333003',
            'CITIZEN',
            NULL,
            '+919876543212',
            NULL,
            'ACTIVE',
            ST_GeomFromText('POINT(77.6250 12.9360)', 4326),
            TRUE
        ),
        -- Citizen 4: Inside Hebbal Stormwater Catchment (YELLOW zone)
        (
            '33333333-3333-4333-8333-333333333004',
            'CITIZEN',
            NULL,
            'arjun.mehta@example.com',
            NULL,
            'ACTIVE',
            ST_GeomFromText('POINT(77.5870 13.0450)', 4326),
            TRUE
        ),
        -- Citizen 5: Inside Varthur Tank Overflow Zone (GREEN zone)
        (
            '33333333-3333-4333-8333-333333333005',
            'CITIZEN',
            NULL,
            '+919876543214',
            NULL,
            'ACTIVE',
            ST_GeomFromText('POINT(77.7390 12.9420)', 4326),
            TRUE
        )
    ON CONFLICT (contact) DO UPDATE
    SET role = EXCLUDED.role,
        official_id = EXCLUDED.official_id,
        password_hash = EXCLUDED.password_hash,
        status = EXCLUDED.status,
        home_location = EXCLUDED.home_location,
        subscribed_alerts = EXCLUDED.subscribed_alerts;
END $$;

-- ----------------------------------------------------------------------------
-- 2. SEED FLOOD HAZARD ZONES (Polygons in SRID 4326 + AI Predictions)
-- ----------------------------------------------------------------------------
-- Geospatial Reference: Bengaluru lake basins, stormwater drains, and valley corridors
-- Coordinates format: POLYGON((lon lat, lon lat, lon lat, ...))

INSERT INTO flood_zones (
    id,
    name,
    zone_color,
    rainfall_mmh,
    predicted_rainfall_mmh,
    flood_probability,
    prediction_horizon_mins,
    geom,
    alert_sent_at
)
VALUES
    -- Zone 1: Critical predicted lake overflow basin (RED)
    (
        '44444444-4444-4444-8444-444444444001',
        'Bellandur Lake Basin (Agara - Bellandur)',
        'RED',
        118.0,
        136.5,
        0.94,
        60,
        ST_GeomFromText(
            'POLYGON((77.6520 12.9280, 77.6840 12.9310, 77.6880 12.9470, 77.6620 12.9500, 77.6480 12.9390, 77.6520 12.9280))',
            4326
        ),
        NOW() - INTERVAL '15 minutes'
    ),
    -- Zone 2: Severe urban valley subject to stormwater overflow (ORANGE)
    (
        '44444444-4444-4444-8444-444444444002',
        'Koramangala 4th Block Valley',
        'ORANGE',
        74.5,
        92.0,
        0.79,
        60,
        ST_GeomFromText(
            'POLYGON((77.6140 12.9260, 77.6360 12.9280, 77.6400 12.9440, 77.6190 12.9470, 77.6100 12.9350, 77.6140 12.9260))',
            4326
        ),
        NOW() - INTERVAL '30 minutes'
    ),
    -- Zone 3: Major junction lowland receiving heavy runoff (ORANGE)
    (
        '44444444-4444-4444-8444-444444444003',
        'Silk Board Junction Lowland',
        'ORANGE',
        66.2,
        81.4,
        0.71,
        90,
        ST_GeomFromText(
            'POLYGON((77.6100 12.9090, 77.6320 12.9110, 77.6350 12.9240, 77.6140 12.9250, 77.6060 12.9160, 77.6100 12.9090))',
            4326
        ),
        NULL
    ),
    -- Zone 4: North Bengaluru lake catchment under elevated watch (YELLOW)
    (
        '44444444-4444-4444-8444-444444444004',
        'Hebbal Stormwater Catchment',
        'YELLOW',
        34.0,
        48.5,
        0.46,
        120,
        ST_GeomFromText(
            'POLYGON((77.5750 13.0350, 77.5990 13.0380, 77.6030 13.0530, 77.5800 13.0550, 77.5710 13.0440, 77.5750 13.0350))',
            4326
        ),
        NULL
    ),
    -- Zone 5: Eastern tank catchment with controlled outflow (GREEN)
    (
        '44444444-4444-4444-8444-444444444005',
        'Varthur Tank Overflow Zone',
        'GREEN',
        8.5,
        12.0,
        0.11,
        180,
        ST_GeomFromText(
            'POLYGON((77.7280 12.9320, 77.7510 12.9350, 77.7540 12.9510, 77.7330 12.9530, 77.7250 12.9420, 77.7280 12.9320))',
            4326
        ),
        NULL
    ),
    -- Zone 6: Central-East drain corridor under warning (ORANGE)
    (
        '44444444-4444-4444-8444-444444444006',
        'Indiranagar 100ft Drain Corridor',
        'ORANGE',
        68.0,
        84.5,
        0.74,
        60,
        ST_GeomFromText(
            'POLYGON((77.6380 12.9680, 77.6520 12.9690, 77.6540 12.9820, 77.6400 12.9830, 77.6360 12.9750, 77.6380 12.9680))',
            4326
        ),
        NULL
    ),
    -- Zone 7: Northern lake catchment under weather watch (YELLOW)
    (
        '44444444-4444-4444-8444-444444444007',
        'Yelahanka Lake Watch Zone',
        'YELLOW',
        38.5,
        46.0,
        0.44,
        90,
        ST_GeomFromText(
            'POLYGON((77.5880 13.0950, 77.6060 13.0970, 77.6080 13.1120, 77.5900 13.1130, 77.5850 13.1030, 77.5880 13.0950))',
            4326
        ),
        NULL
    )
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    zone_color = EXCLUDED.zone_color,
    rainfall_mmh = EXCLUDED.rainfall_mmh,
    predicted_rainfall_mmh = EXCLUDED.predicted_rainfall_mmh,
    flood_probability = EXCLUDED.flood_probability,
    prediction_horizon_mins = EXCLUDED.prediction_horizon_mins,
    geom = EXCLUDED.geom,
    alert_sent_at = EXCLUDED.alert_sent_at,
    updated_at = NOW();

-- ----------------------------------------------------------------------------
-- 3. SEED EMERGENCY SHELTERS (Points in SRID 4326)
-- ----------------------------------------------------------------------------
-- Points format: POINT(lon lat)
-- Mix of OPEN shelters with available capacity and FULL shelters across Bengaluru.

INSERT INTO shelters (id, name, capacity_total, capacity_used, status, location)
VALUES
    -- Shelter 1: Near HSR Layout / Bellandur (OPEN)
    (
        '55555555-5555-4555-8555-555555555001',
        'HSR Layout Sector 2 Govt School Relief Camp',
        450,
        275,
        'OPEN',
        ST_GeomFromText('POINT(77.6410 12.9180)', 4326)
    ),
    -- Shelter 2: Large Koramangala sports facility (OPEN)
    (
        '55555555-5555-4555-8555-555555555002',
        'Koramangala Indoor Stadium Regional Evacuation Hub',
        1200,
        410,
        'OPEN',
        ST_GeomFromText('POINT(77.6195 12.9385)', 4326)
    ),
    -- Shelter 3: Central Bengaluru indoor stadium (OPEN)
    (
        '55555555-5555-4555-8555-555555555003',
        'Kanteerava Indoor Stadium Central Relief Camp',
        850,
        340,
        'OPEN',
        ST_GeomFromText('POINT(77.5935 12.9698)', 4326)
    ),
    -- Shelter 4: BTM Layout local center at maximum capacity (FULL)
    (
        '55555555-5555-4555-8555-555555555004',
        'BTM Layout Community Disaster Relief Hall',
        600,
        600,
        'FULL',
        ST_GeomFromText('POINT(77.6105 12.9165)', 4326)
    ),
    -- Shelter 5: Bellandur lakefront shelter at capacity (FULL)
    (
        '55555555-5555-4555-8555-555555555005',
        'Bellandur Lakefront Multi-Purpose Emergency Shelter',
        500,
        500,
        'FULL',
        ST_GeomFromText('POINT(77.6710 12.9275)', 4326)
    ),
    -- Shelter 6: Indiranagar high-capacity relief center (OPEN)
    (
        '55555555-5555-4555-8555-555555555006',
        'Indiranagar BDA Complex Emergency Refuge',
        750,
        160,
        'OPEN',
        ST_GeomFromText('POINT(77.6408 12.9784)', 4326)
    )
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    capacity_total = EXCLUDED.capacity_total,
    capacity_used = EXCLUDED.capacity_used,
    status = EXCLUDED.status,
    location = EXCLUDED.location;

-- ----------------------------------------------------------------------------
-- 4. SEED BASELINE ZONE ALERT DISPATCHES & AUDIT LOGS
-- ----------------------------------------------------------------------------

INSERT INTO zone_alert_dispatches (
    id,
    zone_id,
    zone_color,
    message_template,
    recipients_count,
    triggered_by,
    dispatched_at
)
VALUES
    (
        '66666666-6666-4666-8666-666666666001',
        '44444444-4444-4444-8444-444444444001',
        'RED',
        'RED ALERT: Bellandur Lake Basin projected to exceed flood stage within 60 mins (136.5 mm/h). Evacuate to HSR Layout Sector 2 Govt School Relief Camp or Koramangala Indoor Stadium immediately.',
        2,
        '11111111-1111-4111-8111-111111111001',
        NOW() - INTERVAL '15 minutes'
    ),
    (
        '66666666-6666-4666-8666-666666666002',
        '44444444-4444-4444-8444-444444444002',
        'ORANGE',
        'ORANGE ALERT: Heavy rainfall predicted (92.0 mm/h) across Koramangala 4th Block Valley. Move valuables to upper floors and prepare for evacuation.',
        1,
        '11111111-1111-4111-8111-111111111001',
        NOW() - INTERVAL '30 minutes'
    )
ON CONFLICT (id) DO UPDATE
SET zone_id = EXCLUDED.zone_id,
    zone_color = EXCLUDED.zone_color,
    message_template = EXCLUDED.message_template,
    recipients_count = EXCLUDED.recipients_count,
    triggered_by = EXCLUDED.triggered_by,
    dispatched_at = EXCLUDED.dispatched_at;

INSERT INTO audit_logs (id, actor_id, actor_role, action, target_id)
VALUES
    (
        '77777777-7777-4777-8777-777777777001',
        '11111111-1111-4111-8111-111111111001',
        'ADMIN',
        'SYSTEM_INITIALIZED',
        'MODULE_1_POSTGIS'
    ),
    (
        '77777777-7777-4777-8777-777777777002',
        '11111111-1111-4111-8111-111111111001',
        'ADMIN',
        'ZONE_ALERT_DISPATCHED',
        '44444444-4444-4444-8444-444444444001:RED'
    )
ON CONFLICT (id) DO NOTHING;

COMMIT;
