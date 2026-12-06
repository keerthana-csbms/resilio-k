# 🌊 RESILIO — Integrated Flash Flood Resilience & AI Alert Platform

**RESILIO** is a full-stack, software-driven pre- and post-disaster flash flood prediction and alerting platform. Built without physical hardware sensor dependencies, it combines live meteorological telemetry, a `scikit-learn` flash-flood prediction engine, PostGIS spatial geofencing, real-time WebSocket command-and-control, and direct emergency helpline actions.

---

## ✨ Key Capabilities
- **AI Weather Prediction Engine (`scikit-learn`):** Continuously evaluates meteorological/hydrological telemetry (`rainfall_mmh`, `rainfall_3h_cum_mm`, `pressure_drop_hpa`, `humidity_pct`, `wind_gust_kmh`, `elevation_risk_factor`) to classify PostGIS `flood_zones` into **`GREEN`**, **`YELLOW`**, **`ORANGE`**, and **`RED`** risk levels with `flood_probability`, `predicted_rainfall_mmh`, and `prediction_horizon_mins`.
- **Zero-Manual-Work Admin Alert Console:** Admins review live AI-predicted zone cards alongside an interactive Leaflet hazard map and click a single **`Send Zone Alert`** button to automatically dispatch color-coded `RED`, `ORANGE`, and `YELLOW` warnings to nearby OTP-verified citizens (`ST_DWithin` within 2 km of `users.home_location`) via WebSocket banners, SMS, and Email.
- **Streamlined Citizen Portal & Direct Helpline:**
  - **Unified Sliding Landing Portal:** Interactive Leaflet map backdrop overlaid with a frosted-glass card toggling between **Citizen Access** and **Officials Login** (`ADM-*`).
  - **Zero-Login Public Access & Helpline:** Visitors can call **`1070 / 112`** in one tap (`tel:`) or open the public **Live Weather & Nearby Shelters** portal immediately without logging in.
  - **Optional OTP Alert Subscription:** Citizens can verify via Mobile Number or Email + OTP (capturing optional GPS `lat`/`lng`) to subscribe to automated neighborhood flood alerts.
  - **Live Shelter Availability:** Displays nearest `OPEN` and `FULL` shelters via PostGIS `ST_Distance` / `<->` KNN with live bed occupancy bars.

---

## 🏗️ Repository Structure
```text
RESILIO-Disaster-Management-/
├── .gitignore                   # Secret, dependency & build exclusions
├── docker-compose.yml           # PostgreSQL 16 + PostGIS local container
├── README.md                    # Project overview & quickstart
├── RULEBOOK.md                  # Security, RBAC & engineering guardrails
├── ARCHITECTURE_AND_PLAN.md     # System blueprint & schema contracts
├── render.yaml                  # Free-tier Render deployment blueprint
├── shared/
│   └── api_contracts.md         # Locked REST & WebSocket payloads
├── scripts/
│   └── test_contracts.mjs       # Automated cross-module contract & security suite
├── database/                    # Module 1: PostgreSQL + PostGIS schemas & seeds
│   ├── 01_init_postgis.sql
│   ├── 02_seed_zones_shelters.sql
│   └── 03_spatial_queries.sql
├── backend/                     # Module 2: FastAPI, scikit-learn AI, WebSockets & Auth
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── .env.example
│   └── app/
└── frontend/                    # React + Vite + Tailwind + Leaflet PWA
    ├── vercel.json
    ├── package.json
    ├── .env.example
    └── src/
        ├── shared/              # AuthContext, useLiveSocket, FloodMap, SlidingAuthPortal
        ├── citizen/             # Module 3: CitizenDashboard (Public + OTP Subscribers)
        └── officials/           # Module 4: AdminDashboard, RbacManagementTab, AuditLogTab
```

---

## 🚀 Quickstart Guide

### 1. Database (Docker Compose or Native PostGIS)
Using Docker Compose:
```bash
docker compose up -d
```
Or using native PostgreSQL 16 + PostGIS:
```bash
cd database
psql -U postgres -d postgres -c "CREATE DATABASE resilio;"
psql -U postgres -d resilio -f 01_init_postgis.sql
psql -U postgres -d resilio -f 02_seed_zones_shelters.sql
psql -U postgres -d resilio -f 03_spatial_queries.sql
```

### 2. Backend (FastAPI + scikit-learn + WebSockets)
```bash
cd backend
cp .env.example .env
python -m venv venv
# Windows: venv\Scripts\activate | Unix: source venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
- Interactive API Docs: `http://localhost:8000/docs`
- Live WebSocket Hub: `ws://localhost:8000/ws/live`

### 3. Frontend (React + Vite PWA)
```bash
cd frontend
cp .env.example .env
npm install
npm run dev
```
- Open `http://localhost:5173` in your browser.

---

## 🔑 Pre-Seeded Test Credentials

- **Admin Password (local):** `ResilioPass@2026` (set `ADMIN_PASSWORD` to change)
- **Admin Access Code (local):** `000000` (set `ADMIN_ACCESS_CODE` to change)
- **Citizen code (local dev only):** `123456`. In production citizens get a real code by email (Resend). See DEPLOY.md

| Account | Role | ID / Contact | Notes |
| :--- | :--- | :--- | :--- |
| **Admin 1** | `ADMIN` | `ADM-1001` | AI Threat Console, one-click zone alerts, subscribers & audit logs |
| **Admin 2** | `ADMIN` | `ADM-1002` | Command center operations |
| **Citizen 1** | `CITIZEN` | `+919876543210` | Subscribed in `RED` Adyar River Lower Basin |
| **Citizen 2** | `CITIZEN` | `citizen.deepa@example.com` | Subscribed within 2km buffer of `RED` zone |
| **Citizen 3** | `CITIZEN` | `+919876543212` | Subscribed in `ORANGE` Velachery zone |
| **Public Visitor** | *(No Login)* | *Zero-Login Button* | Live AI forecasts, nearest open shelters & `1070 / 112` helpline |
