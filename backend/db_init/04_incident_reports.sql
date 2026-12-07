-- Citizen incident photo reports. Photos are stored IN the database (BYTEA) so they
-- survive restarts on hosts with temporary disks (Render free tier). Safe to run repeatedly.
CREATE TABLE IF NOT EXISTS incident_reports (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category VARCHAR(80) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    image_data BYTEA NOT NULL,
    image_content_type VARCHAR(50) NOT NULL,
    image_size_bytes INTEGER NOT NULL CHECK (image_size_bytes > 0),
    location GEOMETRY(Point, 4326) NOT NULL,
    accuracy_m DOUBLE PRECISION NOT NULL CHECK (accuracy_m > 0),
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','VERIFIED','REJECTED','RESOLVED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_incident_reports_status_created ON incident_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incident_reports_user_created ON incident_reports(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incident_reports_location_gist ON incident_reports USING GIST(location);
