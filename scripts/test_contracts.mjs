// RESILIO Contract & Integration Verification Suite
import fs from 'fs';

console.log('====================================================');
console.log('🧪 RUNNING RESILIO INTEGRATION & CONTRACT AUDIT');
console.log('====================================================');

let passedTests = 0;
let totalTests = 0;

function assert(condition, message) {
  totalTests++;
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passedTests++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
  }
}

// 1. Secrets & Env Verification
const backendEnvEx = fs.readFileSync('backend/.env.example', 'utf-8');
const frontendEnvEx = fs.readFileSync('frontend/.env.example', 'utf-8');
const gitignore = fs.readFileSync('.gitignore', 'utf-8');

assert(
  !fs.existsSync('.env') && !fs.existsSync('backend/.env') && !fs.existsSync('frontend/.env'),
  'No active .env secret files committed in git tree'
);
assert(
  gitignore.includes('.env') && gitignore.includes('node_modules'),
  '.gitignore covers secrets and node_modules'
);
assert(
  backendEnvEx.includes('DATABASE_URL') &&
    backendEnvEx.includes('JWT_SECRET') &&
    backendEnvEx.includes('OPENWEATHER_API_KEY'),
  'backend/.env.example contains all required backend keys'
);
assert(
  frontendEnvEx.includes('VITE_API_URL') && frontendEnvEx.includes('VITE_WS_URL'),
  'frontend/.env.example contains matching VITE_API_URL and VITE_WS_URL'
);

// 2. Database Tables, ENUMs & Security Rules
const initSql = fs.readFileSync('database/01_init_postgis.sql', 'utf-8');
const seedSql = fs.readFileSync('database/02_seed_zones_shelters.sql', 'utf-8');
const spatialSql = fs.readFileSync('database/03_spatial_queries.sql', 'utf-8');
const modelsPy = fs.readFileSync('backend/app/models.py', 'utf-8');

const requiredTables = [
  'users',
  'flood_zones',
  'shelters',
  'zone_alert_dispatches',
  'audit_logs',
];
requiredTables.forEach((tbl) => {
  assert(
    initSql.includes(`CREATE TABLE IF NOT EXISTS ${tbl}`) &&
      modelsPy.includes(`__tablename__ = "${tbl}"`),
    `Table '${tbl}' aligned across PostGIS DDL and SQLAlchemy models`
  );
});

const requiredEnums = [
  'ADMIN',
  'CITIZEN',
  'ACTIVE',
  'REVOKED',
  'GREEN',
  'YELLOW',
  'ORANGE',
  'RED',
  'OPEN',
  'FULL',
];
requiredEnums.forEach((val) => {
  assert(
    initSql.includes(val) && modelsPy.includes(val),
    `Enum value '${val}' exists in both PostGIS DDL and SQLAlchemy models`
  );
});

// Spatial columns & functions verification
assert(
  initSql.includes('home_location GEOMETRY(Point, 4326)') &&
    initSql.includes('subscribed_alerts BOOLEAN'),
  'users table includes home_location (SRID 4326) and subscribed_alerts'
);
assert(
  spatialSql.includes('fn_find_nearest_open_shelters') &&
    spatialSql.includes('fn_get_citizens_in_alert_zone') &&
    spatialSql.includes('ST_DWithin'),
  '03_spatial_queries.sql defines nearest shelter KNN and ST_DWithin citizen targeting'
);

// Immutability trigger in DB
assert(
  initSql.includes('trg_fn_prevent_audit_log_mutation') &&
    initSql.includes('BEFORE UPDATE OR DELETE ON audit_logs'),
  'Immutability trigger protects audit_logs against mutation or deletion'
);

// Zero-Legacy & Privacy Assertions
const sqlWithoutComments = initSql.replace(/--.*$/gm, '');
const modelsWithoutComments = modelsPy.replace(/#.*$/gm, '');
const backendCode =
  modelsWithoutComments +
  fs.readFileSync('backend/app/schemas.py', 'utf-8') +
  fs.readFileSync('backend/app/routers/auth.py', 'utf-8') +
  fs.readFileSync('backend/app/routers/map_admin.py', 'utf-8') +
  fs.readFileSync('backend/app/ws_manager.py', 'utf-8') +
  fs.readFileSync('backend/app/main.py', 'utf-8');
const frontendCode =
  fs.readFileSync('frontend/src/App.jsx', 'utf-8') +
  fs.readFileSync('frontend/src/shared/AuthContext.jsx', 'utf-8') +
  fs.readFileSync('frontend/src/shared/FloodMap.jsx', 'utf-8') +
  fs.readFileSync('frontend/src/shared/SlidingAuthPortal.jsx', 'utf-8') +
  fs.readFileSync('frontend/src/shared/useLiveSocket.js', 'utf-8') +
  fs.readFileSync('frontend/src/citizen/CitizenDashboard.jsx', 'utf-8') +
  fs.readFileSync('frontend/src/officials/AdminDashboard.jsx', 'utf-8') +
  fs.readFileSync('frontend/src/officials/RbacManagementTab.jsx', 'utf-8') +
  fs.readFileSync('frontend/src/officials/AuditLogTab.jsx', 'utf-8');

const backendCodeNoDocstrings = backendCode.replace(/"""[\s\S]*?"""/g, '');
assert(
  !/\b(aadhaar|pan_number|pan_card|dispatcher)\b/i.test(sqlWithoutComments) &&
    !/\b(aadhaar|pan_number|pan_card|dispatcher)\b/i.test(backendCodeNoDocstrings),
  'Zero government IDs and zero intermediate Dispatcher roles in schemas and backend'
);

const legacyFilesRemoved = [
  'backend/app/routers/sos.py',
  'frontend/src/citizen/LiveCameraModal.jsx',
  'frontend/src/citizen/offlineOutbox.js',
  'frontend/src/officials/RescueLeadConsole.jsx',
  'frontend/src/officials/RevocationModal.jsx',
  'frontend/src/officials/TicketInspectorModal.jsx',
];
legacyFilesRemoved.forEach((file) => {
  assert(!fs.existsSync(file), `Legacy SOS/Rescue file removed: ${file}`);
});

const legacyTokens = [
  'RESCUE_LEAD',
  'GUEST_SOS',
  'ACCESS_REVOKED',
  'sos_tickets',
  'SosTicket',
  'gps_source',
  'media_url',
  'session_token',
];
legacyTokens.forEach((tok) => {
  assert(
    !sqlWithoutComments.includes(tok) &&
      !backendCode.includes(tok) &&
      !frontendCode.includes(tok),
    `Zero legacy token '${tok}' across DB DDL, backend, and frontend`
  );
});

// 3. AI Weather Engine & Worker Verification
const reqTxt = fs.readFileSync('backend/requirements.txt', 'utf-8');
const weatherAiPy = fs.readFileSync('backend/app/weather_ai.py', 'utf-8');
const weatherWorkerPy = fs.readFileSync('backend/app/weather_worker.py', 'utf-8');
assert(
  reqTxt.includes('scikit-learn') && reqTxt.includes('numpy'),
  'backend/requirements.txt includes scikit-learn and numpy'
);
assert(
  weatherAiPy.includes('predict_zone_risk') &&
    weatherAiPy.includes('RandomForestClassifier') &&
    weatherWorkerPy.includes('predict_zone_risk'),
  'AI Weather Prediction engine uses scikit-learn and integrates with weather_worker.py'
);

// 4. REST & WebSocket API Contract Matching
const routesPy =
  fs.readFileSync('backend/app/routers/auth.py', 'utf-8') +
  fs.readFileSync('backend/app/routers/map_admin.py', 'utf-8');

const expectedRoutes = [
  '/citizen/send-otp',
  '/citizen/verify-otp',
  '/official/login',
  '/me',
  '/map/state',
  '/shelters/nearest',
  '/admin/zones/{zone_id}/send-alert',
  '/admin/zones/{zone_id}/override',
  '/admin/users',
  '/admin/audit-logs',
];
expectedRoutes.forEach((r) => {
  assert(routesPy.includes(r), `FastAPI router declares route pattern '${r}'`);
});

// Frontend route integrations
assert(
  frontendCode.includes('/api/v1/admin/zones/${zone.id}/send-alert') &&
    frontendCode.includes('/api/v1/map/state') &&
    frontendCode.includes('/api/v1/shelters/nearest') &&
    frontendCode.includes('tel:1070') &&
    frontendCode.includes('tel:112'),
  'Frontend calls updated AI alert, map, shelter, and direct helpline endpoints'
);

// WebSocket Events Check
const wsPy = fs.readFileSync('backend/app/ws_manager.py', 'utf-8');
const wsEvents = ['WEATHER_PREDICTION_UPDATED', 'ZONE_ALERT_DISPATCHED'];
wsEvents.forEach((evt) => {
  assert(
    wsPy.includes(evt) && frontendCode.includes(evt),
    `WebSocket event '${evt}' aligned across backend hub and frontend subscribers`
  );
});

// 5. CORS check
const mainPy = fs.readFileSync('backend/app/main.py', 'utf-8');
assert(
  mainPy.includes('CORSMiddleware') && mainPy.includes('allow_origins=settings.ALLOWED_ORIGINS'),
  'FastAPI CORS middleware actively configured'
);

// 6. Seed Credentials Verification
assert(seedSql.includes('ADM-1001') && seedSql.includes('ADM-1002'), 'Seed SQL contains ADM-1001 and ADM-1002 Admin accounts');
assert(seedSql.includes('ResilioPass@2026'), 'Seed SQL documents default official password');

console.log('====================================================');
console.log(`🏁 AUDIT COMPLETE: ${passedTests}/${totalTests} CHECKS PASSED`);
console.log('====================================================');
if (passedTests !== totalTests) {
  process.exit(1);
}
