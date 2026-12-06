# 🛡️ RESILIO — Engineering & AI Rulebook

> **MANDATORY NOTICE FOR TEAM MEMBERS & AI AGENTS:**  
> Read and enforce every rule in this document before writing code, running terminal commands, or modifying repository files.

---

## 1. Git & Branch Governance
1. **Strict Branch Isolation:** Team members work on their designated feature branches (`feature/db-postgis-schema`, `feature/backend-fastapi-core`, `feature/frontend-citizen-pwa`, `feature/frontend-officials-ui`) and merge to `main` via Repository Owner review (`--no-ff`).
2. **Commit Hygiene:** Use clear, scoped conventional commits (`feat(...)`, `refactor(...)`, `fix(...)`, `docs(...)`).

---

## 2. Security, Privacy & RBAC Guardrails
1. **No Government IDs / Aadhaar Collection:** Citizen authentication is strictly limited to **Mobile Number or Email + Time-Bound OTP** (plus optional spatial `home_location` for neighborhood flood alerts). Never add fields, schemas, or parsers for Aadhaar, PAN, or government identity numbers.
2. **Role-Based Access Control (RBAC):**
   - Only two user roles exist across the platform: `ADMIN` (`ADM-*`) and `CITIZEN`. There is **no** `RESCUE_LEAD`, `GUEST_SOS`, or intermediate Dispatcher role.
   - Backend endpoints validate JWT role claims and live database `status == 'ACTIVE'` on every protected request.
3. **Persistent Session Policy:** Authenticated sessions remain active across browser restarts via `localStorage` until the user explicitly clicks **Sign Out**.
4. **Zero-Manual-Work Alert Integrity:** Automated `RED`, `ORANGE`, and `YELLOW` zone alert messages are generated server-side from predicted `zone_color` and nearest open shelter data, and every dispatch is recorded in both `zone_alert_dispatches` and the immutable `audit_logs` table (`NO UPDATE/DELETE`).
5. **Direct Voice Emergency Access:** The Citizen Portal always provides zero-login, one-tap `tel:1070` and `tel:112` helpline actions (with no camera upload or offline SOS ticket queues).
6. **Secrets Management:** Never commit `.env` files, API keys (`OPENWEATHER_API_KEY`, SMTP/SMS keys), or JWT secrets. Always update `.env.example` when adding new environment variables.

---

## 3. Cross-Module Architecture
1. **Directory Ownership:**
   - `/database` $\rightarrow$ Member 1: PostgreSQL 16 + PostGIS schemas (`users`, `flood_zones`, `shelters`, `zone_alert_dispatches`, `audit_logs`), GIST indexes, triggers, and spatial functions.
   - `/backend` $\rightarrow$ Member 2: FastAPI application, async SQLAlchemy 2.0, GeoAlchemy2, `scikit-learn` predictive weather AI (`weather_ai.py`), polling worker (`weather_worker.py`), WebSocket hub, and spatial alert dispatch.
   - `/frontend/src/shared` & `/frontend/src/citizen` $\rightarrow$ Member 3: `AuthContext`, `useLiveSocket`, `FloodMap`, `SlidingAuthPortal`, and `CitizenDashboard`.
   - `/frontend/src/officials` & `/frontend/src/App.jsx` $\rightarrow$ Member 4: `AdminDashboard`, `RbacManagementTab`, and `AuditLogTab`.
   - `/shared/api_contracts.md` $\rightarrow$ Locked REST and WebSocket contracts.
