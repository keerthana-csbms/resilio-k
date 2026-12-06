-- ============================================================================
-- RESILIO FLASH FLOOD RESILIENCE & EMERGENCY RESPONSE PLATFORM
-- MODULE 1: DATABASE ARCHITECTURE & POSTGIS CORE SPECIFICATION
-- File: database/01_init_postgis.sql
-- ============================================================================
-- Description:
--   Initializes PostGIS extensions, domain ENUM types, core relational &
--   geospatial tables (SRID 4326), spatial GIST indexes, timestamp triggers,
--   and audit log immutability security rules.
--
-- Security & Governance Compliance:
--   1. Zero Government ID collection (Strictly Mobile/Email + OTP).
--   2. Strict RBAC: ADMIN and CITIZEN only (No RESCUE_LEAD or Dispatcher roles).
--   3. All spatial geometries use WGS 84 (EPSG:4326).
--   4. Append-only tamper-evident audit logging.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. EXTENSIONS
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "postgis";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 2. ENUM TYPES
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
        CREATE TYPE user_role AS ENUM ('ADMIN', 'CITIZEN');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_status') THEN
        CREATE TYPE user_status AS ENUM ('ACTIVE', 'REVOKED');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'zone_color') THEN
        CREATE TYPE zone_color AS ENUM ('GREEN', 'YELLOW', 'ORANGE', 'RED');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'shelter_status') THEN
        CREATE TYPE shelter_status AS ENUM ('OPEN', 'FULL');
    END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. CORE SCHEMAS & TABLES
-- ----------------------------------------------------------------------------

-- A. USERS TABLE
-- Stores credentials and roles for Officials (ADM-*) and OTP-verified Citizens.
-- Citizens store optional home_location (SRID 4326) for spatial flood alert matching.
-- Strictly prohibits government identifiers (Aadhaar, PAN).
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    role user_role NOT NULL,
    official_id VARCHAR(64) UNIQUE, -- e.g. ADM-1001 (NULL for citizens)
    contact VARCHAR(128) UNIQUE NOT NULL, -- Mobile phone (+E.164) or Email
    password_hash TEXT, -- Bcrypt hash for admins; nullable for OTP citizens
    status user_status NOT NULL DEFAULT 'ACTIVE',
    home_location GEOMETRY(Point, 4326), -- Citizen home pin for ST_DWithin flood alerts
    subscribed_alerts BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_official_id_role CHECK (
        (role = 'ADMIN' AND official_id IS NOT NULL) OR
        (role = 'CITIZEN' AND official_id IS NULL)
    )
);

-- B. FLOOD ZONES TABLE
-- Geofenced flood basins and catchment polygons with AI weather predictions.
CREATE TABLE IF NOT EXISTS flood_zones (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    zone_color zone_color NOT NULL DEFAULT 'GREEN',
    rainfall_mmh FLOAT NOT NULL DEFAULT 0.0 CHECK (rainfall_mmh >= 0.0),
    predicted_rainfall_mmh FLOAT NOT NULL DEFAULT 0.0 CHECK (predicted_rainfall_mmh >= 0.0),
    flood_probability FLOAT NOT NULL DEFAULT 0.0 CHECK (flood_probability >= 0.0 AND flood_probability <= 1.0),
    prediction_horizon_mins INT NOT NULL DEFAULT 60 CHECK (prediction_horizon_mins > 0),
    geom GEOMETRY(Polygon, 4326) NOT NULL,
    alert_sent_at TIMESTAMPTZ NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- C. SHELTERS TABLE
-- Pre-designated flood evacuation centers and capacity telemetry.
CREATE TABLE IF NOT EXISTS shelters (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(255) NOT NULL,
    capacity_total INT NOT NULL CHECK (capacity_total > 0),
    capacity_used INT NOT NULL DEFAULT 0 CHECK (capacity_used >= 0 AND capacity_used <= capacity_total),
    status shelter_status NOT NULL DEFAULT 'OPEN',
    location GEOMETRY(Point, 4326) NOT NULL
);

-- D. ZONE ALERT DISPATCHES TABLE
-- Tracks broadcast flood warnings dispatched by Admins to nearby subscribed citizens.
CREATE TABLE IF NOT EXISTS zone_alert_dispatches (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    zone_id UUID NOT NULL REFERENCES flood_zones(id) ON DELETE CASCADE,
    zone_color zone_color NOT NULL,
    message_template TEXT NOT NULL,
    recipients_count INT NOT NULL DEFAULT 0 CHECK (recipients_count >= 0),
    triggered_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    dispatched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- E. AUDIT LOGS TABLE
-- Append-only tamper-evident compliance audit trail for high-privilege actions.
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    actor_id UUID REFERENCES users(id) ON DELETE RESTRICT,
    actor_role user_role NOT NULL,
    action VARCHAR(100) NOT NULL, -- e.g. 'USER_REVOKED', 'ZONE_ALERT_DISPATCHED', 'WEATHER_OVERRIDE'
    target_id VARCHAR(255) NOT NULL, -- Referenced entity ID or identifier
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 4. INDEXES & CONSTRAINTS
-- ----------------------------------------------------------------------------

-- Spatial Indexes (GIST on SRID 4326):
-- Accelerates ST_Contains, ST_DWithin alert matching, and KNN (<->) shelter queries.
CREATE INDEX IF NOT EXISTS idx_users_home_location_gist
    ON users USING GIST (home_location)
    WHERE home_location IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_flood_zones_geom_gist
    ON flood_zones USING GIST (geom);

CREATE INDEX IF NOT EXISTS idx_shelters_location_gist
    ON shelters USING GIST (location);

-- B-Tree & Partial Indexes for Operational Lookups:
CREATE INDEX IF NOT EXISTS idx_users_role_status
    ON users(role, status);

CREATE INDEX IF NOT EXISTS idx_users_citizen_alert_subs
    ON users(role, subscribed_alerts)
    WHERE role = 'CITIZEN' AND subscribed_alerts = TRUE;

CREATE INDEX IF NOT EXISTS idx_flood_zones_color
    ON flood_zones(zone_color);

CREATE INDEX IF NOT EXISTS idx_zone_alert_dispatches_zone_time
    ON zone_alert_dispatches(zone_id, dispatched_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_timestamp
    ON audit_logs(actor_id, timestamp DESC);

-- ----------------------------------------------------------------------------
-- 5. TRIGGERS & PROCEDURES
-- ----------------------------------------------------------------------------

-- A. Automatic updated_at timestamp maintenance procedure
CREATE OR REPLACE FUNCTION trg_fn_update_timestamp()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger: flood_zones auto-update timestamp
DROP TRIGGER IF EXISTS trg_flood_zones_timestamp_update ON flood_zones;
CREATE TRIGGER trg_flood_zones_timestamp_update
    BEFORE UPDATE ON flood_zones
    FOR EACH ROW
    EXECUTE FUNCTION trg_fn_update_timestamp();

-- B. Audit Logs Immutability Trigger
-- Strict tamper-proof enforcement: Prevents any UPDATE or DELETE operations on audit_logs
CREATE OR REPLACE FUNCTION trg_fn_prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'SECURITY VIOLATION: audit_logs entries are strictly immutable and cannot be updated or deleted. Action attempted: % on ID %', TG_OP, OLD.id
        USING ERRCODE = 'integrity_constraint_violation';
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_enforce_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_enforce_immutable
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW
    EXECUTE FUNCTION trg_fn_prevent_audit_log_mutation();

COMMIT;
