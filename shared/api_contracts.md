# 📡 RESILIO — Locked API & WebSocket Contracts

Specification for `/api/v1` REST endpoints and `/ws/live` real-time WebSocket events.

---

## 1. REST Endpoints (`/api/v1`)

### Authentication & RBAC
- `POST /auth/citizen/send-otp`
  - Body: `{ "contact": "+919876543210" }`
  - Returns: `{ "message": "...", "contact": "...", "dev_otp": "123456" }`
- `POST /auth/citizen/verify-otp`
  - Body: `{ "contact": "+919876543210", "otp_code": "123456", "lat": 13.0152, "lng": 80.2245, "subscribed_alerts": true }` (`lat`, `lng`, `subscribed_alerts` optional)
  - Persists `users.home_location` (SRID 4326) when coordinates are supplied.
  - Returns: `{ "access_token": "...", "token_type": "bearer", "role": "CITIZEN", "user": { ... } }`
- `POST /auth/official/login` (`ADMIN` only)
  - Body: `{ "official_id": "ADM-1001", "password": "...", "mfa_code": "000000" }`
  - Returns: `{ "access_token": "...", "token_type": "bearer", "role": "ADMIN", "user": { ... } }`
- `GET /auth/me`
  - Header: `Authorization: Bearer <token>`
  - Returns authenticated user profile including `subscribed_alerts`, `home_lat`, and `home_lng`.

### Map Telemetry & Predictive Alert Dispatch
- `GET /map/state`
  - Returns `{ "flood_zones": [...], "shelters": [...], "recent_alerts": [...] }`
  - Each `flood_zone` includes `zone_color`, `rainfall_mmh`, `predicted_rainfall_mmh`, `flood_probability`, `prediction_horizon_mins`, `alert_sent_at`, `updated_at`, and `geojson`.
- `GET /shelters/nearest?lat=...&lng=...&limit=3`
  - Computes top N nearest `OPEN` shelters with available capacity ordered by geodesic distance in meters (`ST_Distance`).
- `POST /admin/zones/{zone_id}/send-alert` (`ADMIN` only)
  - Body (optional): `{ "buffer_meters": 2000.0, "custom_message": null }`
  - Generates automated `RED`, `ORANGE`, `YELLOW`, or `GREEN` message incorporating the nearest open shelter name, queries subscribed active `CITIZEN` users via `ST_DWithin` (`2000m`), dispatches SMS/Email notifications, inserts into `zone_alert_dispatches` & `audit_logs`, updates `flood_zones.alert_sent_at`, and broadcasts `ZONE_ALERT_DISPATCHED`.
- `PATCH /admin/zones/{zone_id}/override` (`ADMIN` only)
  - Body: `{ "zone_color": "RED", "predicted_rainfall_mmh": 136.5, "flood_probability": 0.94, "prediction_horizon_mins": 45 }`
  - Manually updates predicted state, writes `audit_logs`, and broadcasts `WEATHER_PREDICTION_UPDATED`.
- `GET /admin/users` (`ADMIN` only)
  - Lists registered `ADMIN` accounts and `CITIZEN` alert subscribers (`subscribed_alerts`, `home_lat`, `home_lng`).
- `GET /admin/audit-logs` (`ADMIN` only)
  - Retrieves append-only compliance audit trail.

---

## 2. WebSocket Stream (`/ws/live`)

Connection endpoint: `ws://localhost:8000/ws/live?token=<jwt>`

### Event Schemas:
1. `WEATHER_PREDICTION_UPDATED`:
   ```json
   {
     "event": "WEATHER_PREDICTION_UPDATED",
     "data": {
       "zone_id": "...",
       "zone_name": "...",
       "zone_color": "ORANGE",
       "rainfall_mmh": 74.5,
       "predicted_rainfall_mmh": 92.0,
       "flood_probability": 0.79,
       "prediction_horizon_mins": 60,
       "updated_at": "..."
     }
   }
   ```
2. `ZONE_ALERT_DISPATCHED`:
   ```json
   {
     "event": "ZONE_ALERT_DISPATCHED",
     "data": {
       "id": "...",
       "zone_id": "...",
       "zone_name": "...",
       "zone_color": "RED",
       "message_template": "🚨 CRITICAL FLOOD EVACUATION: ...",
       "recipients_count": 3,
       "nearest_shelter": "Saidapet Government Model Higher Secondary School Shelter",
       "target_citizen_ids": ["..."],
       "dispatched_at": "..."
     }
   }
   ```

## Incident photo reports
- `POST /api/v1/reports` (citizen JWT, multipart: `photo`, `category`, `description`, `latitude`, `longitude`, `accuracy_m`)
- `GET /api/v1/reports` (admin) list; `GET /api/v1/reports/{id}/photo` (admin or owner); `PATCH /api/v1/reports/{id}/status` (admin)
