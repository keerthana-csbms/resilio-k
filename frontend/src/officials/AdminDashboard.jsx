import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../shared/AuthContext';
import { useLiveSocket } from '../shared/useLiveSocket';
import FloodMap from '../shared/FloodMap';
import RbacManagementTab from './RbacManagementTab';
import AuditLogTab from './AuditLogTab';
import ReportsTab from './ReportsTab';
import {
  AlertTriangle,
  BellRing,
  Building2,
  Camera,
  CheckCircle2,
  Clock,
  CloudRain,
  LogOut,
  Radio,
  RefreshCw,
  ScrollText,
  Send,
  Shield,
  Users,
  X,
} from 'lucide-react';

const COLOR_WEIGHT = { RED: 4, ORANGE: 3, YELLOW: 2, GREEN: 1 };

const ZONE_BADGE_STYLES = {
  RED: 'bg-red-600 text-white',
  ORANGE: 'bg-orange-500 text-white',
  YELLOW: 'bg-amber-500 text-slate-950',
  GREEN: 'bg-emerald-600 text-white',
};

const ALERT_BUTTON_STYLES = {
  RED: 'bg-red-600 hover:bg-red-700 active:bg-red-800 text-white shadow-red-600/25',
  ORANGE: 'bg-orange-500 hover:bg-orange-600 active:bg-orange-700 text-white shadow-orange-500/25',
  YELLOW: 'bg-amber-500 hover:bg-amber-600 active:bg-amber-700 text-slate-950 shadow-amber-500/25',
};

function getTemplatePreview(zone, nearestShelterName) {
  const shelter = nearestShelterName || 'Nearest Open Shelter';
  const horizon = zone.prediction_horizon_mins ?? 60;
  if (zone.zone_color === 'RED') {
    return `🚨 CRITICAL FLOOD EVACUATION: Severe flash flooding predicted in ${zone.name} within ${horizon} mins. Move immediately to higher ground or nearest open shelter: ${shelter}. Emergency Helpline: 1070 / 112.`;
  }
  if (zone.zone_color === 'ORANGE') {
    return `⚠️ FLOOD WARNING: Heavy cloudburst and waterlogging expected in ${zone.name}. Avoid low-lying roads and prepare to move to ${shelter} if levels rise. Helpline: 1070.`;
  }
  if (zone.zone_color === 'YELLOW') {
    return `🟡 WEATHER WATCH: Moderate-to-heavy rainfall forecast for ${zone.name}. Stay indoors, monitor water levels, and check RESILIO for live shelter status.`;
  }
  return '';
}

function getZoneCentroid(geojson) {
  const ring = geojson?.coordinates?.[0];
  if (!Array.isArray(ring) || ring.length === 0) return null;
  let sumLng = 0;
  let sumLat = 0;
  ring.forEach(([lng, lat]) => {
    sumLng += lng;
    sumLat += lat;
  });
  return [sumLat / ring.length, sumLng / ring.length];
}

export default function AdminDashboard() {
  const { user, token, logout } = useAuth();
  const { isConnected, subscribe } = useLiveSocket();

  // Active View Tab: 'map' | 'rbac' | 'audit'
  const [activeTab, setActiveTab] = useState('map');

  // Core Data
  const [mapState, setMapState] = useState({ flood_zones: [], shelters: [], recent_alerts: [] });
  const [subscribedCitizenCount, setSubscribedCitizenCount] = useState(0);
  const [selectedZoneId, setSelectedZoneId] = useState(null);
  const [mapCenter, setMapCenter] = useState([12.9716, 77.5946]);
  const [mapZoom, setMapZoom] = useState(12);
  const [loadingMap, setLoadingMap] = useState(false);

  // One-click dispatch state
  const [sendingZoneId, setSendingZoneId] = useState(null);
  const [toast, setToast] = useState(null);

  // Live incoming Citizen SOS alerts
  const [sosAlerts, setSosAlerts] = useState([]);

  const fetchMapState = useCallback(async () => {
    setLoadingMap(true);
    try {
      const res = await fetch('/api/v1/map/state');
      if (res.ok) {
        const data = await res.json();
        setMapState({
          flood_zones: data.flood_zones || [],
          shelters: data.shelters || [],
          recent_alerts: data.recent_alerts || [],
        });
      }
    } catch (err) {
      console.warn('Admin map state fetch failed:', err);
    } finally {
      setLoadingMap(false);
    }
  }, []);

  const fetchSubscriberStats = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/v1/admin/users?role=CITIZEN', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const citizens = await res.json();
        const activeSubscribers = citizens.filter((c) => c.subscribed_alerts && c.status === 'ACTIVE');
        setSubscribedCitizenCount(activeSubscribers.length);
      }
    } catch (err) {
      console.warn('Subscriber stats fetch failed:', err);
    }
  }, [token]);

  useEffect(() => {
    fetchMapState();
    fetchSubscriberStats();
  }, [fetchMapState, fetchSubscriberStats]);

  // Real-Time WebSocket Sync (WEATHER_PREDICTION_UPDATED & ZONE_ALERT_DISPATCHED)
  useEffect(() => {
    const unsubPrediction = subscribe('WEATHER_PREDICTION_UPDATED', (data) => {
      setMapState((prev) => ({
        ...prev,
        flood_zones: prev.flood_zones.map((z) =>
          String(z.id) === String(data.zone_id)
            ? {
                ...z,
                zone_color: data.zone_color,
                rainfall_mmh: data.rainfall_mmh ?? z.rainfall_mmh,
                predicted_rainfall_mmh: data.predicted_rainfall_mmh ?? z.predicted_rainfall_mmh,
                flood_probability: data.flood_probability ?? z.flood_probability,
                prediction_horizon_mins: data.prediction_horizon_mins ?? z.prediction_horizon_mins,
                updated_at: data.updated_at || z.updated_at,
              }
            : z
        ),
      }));
    });

    const unsubDispatched = subscribe('ZONE_ALERT_DISPATCHED', (dispatch) => {
      setMapState((prev) => {
        const exists = prev.recent_alerts.some((a) => String(a.id) === String(dispatch.id));
        const nextAlerts = exists
          ? prev.recent_alerts
          : [dispatch, ...prev.recent_alerts].slice(0, 15);
        return {
          ...prev,
          flood_zones: prev.flood_zones.map((z) =>
            String(z.id) === String(dispatch.zone_id)
              ? { ...z, alert_sent_at: dispatch.dispatched_at }
              : z
          ),
          recent_alerts: nextAlerts,
        };
      });
    });

    const unsubSos = subscribe('CITIZEN_SOS_ALERT', (sos) => {
      setSosAlerts((prev) => [sos, ...prev].slice(0, 10));
    });

    return () => {
      unsubPrediction();
      unsubDispatched();
      unsubSos();
    };
  }, [subscribe]);

  // One-click Send Zone Alert handler (Zero typing required)
  const handleSendZoneAlert = async (zone) => {
    if (!token) return;
    setSendingZoneId(zone.id);
    setToast(null);

    try {
      const res = await fetch(`/api/v1/admin/zones/${zone.id}/send-alert`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ buffer_meters: 2000 }),
      });

      const rawText = await res.text();
      let data = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = null;
        }
      }
      if (!res.ok) {
        throw new Error(data?.detail || rawText || `Alert dispatch failed (HTTP ${res.status}).`);
      }

      const dispatch = data.dispatch;
      setMapState((prev) => ({
        ...prev,
        flood_zones: prev.flood_zones.map((z) =>
          String(z.id) === String(zone.id)
            ? { ...z, alert_sent_at: dispatch.dispatched_at }
            : z
        ),
        recent_alerts: [
          dispatch,
          ...prev.recent_alerts.filter((a) => String(a.id) !== String(dispatch.id)),
        ].slice(0, 15),
      }));

      setToast({
        type: 'success',
        title: `${dispatch.zone_color} Alert Dispatched for ${zone.name}`,
        message: `Notified ${dispatch.recipients_count} nearby OTP-subscribed citizen${
          dispatch.recipients_count === 1 ? '' : 's'
        } (Nearest Open Shelter: ${data.nearest_shelter || 'Designated Relief Center'}).`,
      });
    } catch (err) {
      setToast({
        type: 'error',
        title: 'Alert Dispatch Error',
        message: err.message,
      });
    } finally {
      setSendingZoneId(null);
    }
  };

  // Focus map on selected zone polygon centroid
  const handleFocusZone = (zone) => {
    setSelectedZoneId(zone.id);
    const centroid = getZoneCentroid(zone.geojson);
    if (centroid) {
      setMapCenter(centroid);
      setMapZoom(13);
    }
  };

  // Derived KPI metrics
  const sortedZones = [...mapState.flood_zones].sort(
    (a, b) => (COLOR_WEIGHT[b.zone_color] || 0) - (COLOR_WEIGHT[a.zone_color] || 0)
  );
  const redOrangeCount = mapState.flood_zones.filter(
    (z) => z.zone_color === 'RED' || z.zone_color === 'ORANGE'
  ).length;
  const openShelters = mapState.shelters.filter((s) => s.status === 'OPEN');
  const firstOpenShelterName = openShelters[0]?.name || 'Nearest Open Shelter';

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-background text-foreground">
      {/* ==================================================================== */}
      {/* 1. TOP COMMAND BAR */}
      {/* ==================================================================== */}
      <header className="bg-slate-900 text-white px-4 py-2.5 flex items-center justify-between z-30 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center font-black text-white text-base shadow">
            R
          </div>
          <div>
            <h1 className="text-sm font-black tracking-tight leading-none">
              RESILIO AI Command Center — Administrator
            </h1>
            <p className="text-[11px] text-slate-400 font-mono">
              Badge: <span className="text-blue-400 font-bold">{user?.official_id || 'ADM-ADMIN'}</span> | {user?.contact}
            </p>
          </div>
        </div>

        {/* Desktop Navigation Tabs */}
        <div className="hidden md:flex p-1 bg-slate-800 rounded-xl text-xs font-bold gap-1">
          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
              activeTab === 'map' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>AI Hazard Map &amp; Alerts</span>
            {redOrangeCount > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-red-600 text-[10px] text-white">
                {redOrangeCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('rbac')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
              activeTab === 'rbac' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Admins &amp; Subscribers</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
              activeTab === 'audit' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <ScrollText className="w-3.5 h-3.5" />
            <span>Dispatches &amp; Audit Logs</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
              activeTab === 'reports' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Citizen Reports</span>
          </button>
        </div>

        {/* Live Telemetry Pill & Sign Out */}
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5 bg-slate-800 px-2.5 py-1 rounded-full text-[11px] font-medium text-slate-300">
            <span
              className={`w-2 h-2 rounded-full ${
                isConnected ? 'bg-emerald-400 animate-pulse' : 'bg-red-500'
              }`}
            />
            <span className="hidden sm:inline">{isConnected ? 'AI Telemetry Live' : 'Reconnecting'}</span>
          </div>

          <button
            type="button"
            onClick={logout}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign Out</span>
          </button>
        </div>
      </header>

      {/* Mobile Tab Bar */}
      <div className="md:hidden flex bg-slate-800 text-white text-[11px] font-bold border-b border-slate-700 overflow-x-auto">
        {[
          { id: 'map', label: 'AI Map & Alerts' },
          { id: 'rbac', label: 'Subscribers' },
          { id: 'audit', label: 'Dispatches & Audit' },
          { id: 'reports', label: 'Citizen Reports' },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-2 whitespace-nowrap ${
              activeTab === tab.id ? 'border-b-2 border-blue-500 text-blue-400' : 'text-slate-300'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ==================================================================== */}
      {/* 2. TOP KPI METRICS BAR */}
      {/* ==================================================================== */}
      <section className="bg-white border-b border-slate-200 px-4 py-2.5 grid grid-cols-2 lg:grid-cols-4 gap-3 z-20">
        <div className="flex items-center justify-between p-2.5 rounded-xl bg-red-50/70 border border-red-200">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-red-700 block">
              Red / Orange Zones
            </span>
            <span className="text-lg font-black text-red-700 leading-tight">{redOrangeCount}</span>
          </div>
          <AlertTriangle className="w-5 h-5 text-red-600" />
        </div>

        <div className="flex items-center justify-between p-2.5 rounded-xl bg-blue-50/70 border border-blue-200">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 block">
              Subscribed Citizens
            </span>
            <span className="text-lg font-black text-blue-700 leading-tight">
              {subscribedCitizenCount}
            </span>
          </div>
          <Users className="w-5 h-5 text-blue-600" />
        </div>

        <div className="flex items-center justify-between p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 block">
              Open Shelters
            </span>
            <span className="text-lg font-black text-emerald-700 leading-tight">
              {openShelters.length}
            </span>
          </div>
          <Building2 className="w-5 h-5 text-emerald-600" />
        </div>

        <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">
              Recent Alerts Dispatched
            </span>
            <span className="text-lg font-black text-slate-900 leading-tight">
              {mapState.recent_alerts.length}
            </span>
          </div>
          <BellRing className="w-5 h-5 text-slate-700" />
        </div>
      </section>

      {/* Live Citizen SOS Alert Banner */}
      {sosAlerts.length > 0 && (() => {
        const activeSos = sosAlerts[0];
        const targetZone =
          mapState.flood_zones.find(
            (z) => activeSos.nearest_zone_name && z.name === activeSos.nearest_zone_name
          ) || sortedZones[0];
        const isSendingSosAlert = targetZone && sendingZoneId === targetZone.id;

        return (
          <div className="bg-red-600 text-white px-4 py-2.5 border-b border-red-700 flex items-center justify-between gap-3 text-xs z-30 shadow-md">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <span className="px-2 py-0.5 rounded bg-white text-red-700 font-black uppercase tracking-wider animate-pulse flex-shrink-0">
                SOS ({sosAlerts.length})
              </span>
              <div className="truncate sm:whitespace-normal">
                <strong className="mr-1.5">{activeSos.citizen_contact}</strong>
                <span className="opacity-95">
                  {activeSos.lat != null && activeSos.lng != null
                    ? `at (${Number(activeSos.lat).toFixed(4)}, ${Number(activeSos.lng).toFixed(4)})`
                    : '(location unavailable)'}
                  {activeSos.nearest_zone_name ? ` • Zone: ${activeSos.nearest_zone_name}` : ''}
                  {activeSos.nearest_shelter_name ? ` • Nearest Shelter: ${activeSos.nearest_shelter_name}` : ''}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              {targetZone && (
                <button
                  type="button"
                  disabled={isSendingSosAlert}
                  onClick={() => handleSendZoneAlert(targetZone)}
                  className="px-2.5 py-1 rounded-lg bg-amber-300 hover:bg-amber-200 text-slate-950 font-black inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Send className="w-3 h-3" />
                  <span>{isSendingSosAlert ? 'Sending...' : 'Send Alert'}</span>
                </button>
              )}
              {activeSos.lat != null && activeSos.lng != null && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('map');
                    setMapCenter([Number(activeSos.lat), Number(activeSos.lng)]);
                    setMapZoom(15);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white text-red-700 hover:bg-red-50 font-black transition-colors cursor-pointer"
                >
                  Locate on Map
                </button>
              )}
              <button
                type="button"
                onClick={() => setSosAlerts((prev) => prev.slice(1))}
                className="p-1 rounded hover:bg-red-700 transition-colors"
                aria-label="Dismiss SOS alert"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        );
      })()}

      {/* Dispatch Feedback Toast */}
      {toast && (
        <div
          className={`mx-4 mt-3 px-4 py-3 rounded-2xl border shadow-md flex items-center justify-between gap-3 text-xs z-30 ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-red-50 border-red-300 text-red-950'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0" />
            )}
            <div>
              <p className="font-black">{toast.title}</p>
              <p className="font-medium opacity-90">{toast.message}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-1 rounded-lg hover:bg-black/10"
            aria-label="Close notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 3. TAB 1: SPLIT-SCREEN AI HAZARD MAP & AUTOMATED PREDICTIONS PANEL */}
      {/* ==================================================================== */}
      {activeTab === 'map' && (
        <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative mt-2 md:mt-0">
          {/* Left / Top: Interactive AI Hazard Map */}
          <div className="flex-1 h-[48vh] md:h-full relative">
            <FloodMap
              floodZones={mapState.flood_zones}
              shelters={mapState.shelters}
              center={mapCenter}
              zoom={mapZoom}
              interactive={true}
              onSelectZone={(z) => setSelectedZoneId(z.id)}
            />

            {/* Floating Map Legend */}
            <div className="hidden sm:flex absolute bottom-4 left-4 z-20 bg-white/95 backdrop-blur-md px-3 py-2 rounded-xl shadow-lg border border-slate-200 items-center gap-3 text-[11px] font-bold text-slate-700">
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500" /> RED
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-orange-500" /> ORANGE
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> YELLOW
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> GREEN
              </span>
            </div>
          </div>

          {/* Right / Bottom: Automated AI Weather Predictions Panel */}
          <aside className="w-full md:w-[440px] bg-white border-t md:border-t-0 md:border-l border-slate-200 flex flex-col h-[52vh] md:h-full z-10 shadow-xl">
            <div className="p-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="font-black text-xs uppercase tracking-wider text-slate-900 flex items-center gap-1.5">
                  <CloudRain className="w-4 h-4 text-blue-600" />
                  Automated AI Weather Predictions
                </h2>
                <p className="text-[10px] font-semibold text-slate-500">
                  One-click spatial alert dispatch (zero typing required)
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  fetchMapState();
                  fetchSubscriberStats();
                }}
                className="p-1.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-white transition-colors"
                title="Refresh AI Predictions"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingMap ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-3">
              {sortedZones.map((zone) => {
                const isSelected = selectedZoneId === zone.id;
                const probPct = Math.round((zone.flood_probability || 0) * 100);
                const canDispatchAlert = ['RED', 'ORANGE', 'YELLOW'].includes(zone.zone_color);
                const previewText = getTemplatePreview(zone, firstOpenShelterName);
                const isSending = sendingZoneId === zone.id;

                return (
                  <div
                    key={zone.id}
                    onClick={() => handleFocusZone(zone)}
                    className={`p-3.5 rounded-2xl border transition-all cursor-pointer space-y-2.5 ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/50 shadow-md ring-2 ring-blue-500/20'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    {/* Header: Zone Name & Color Badge */}
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-bold text-xs sm:text-sm text-slate-900 leading-snug">
                        {zone.name}
                      </h3>
                      <span
                        className={`text-[10px] font-black uppercase px-2 py-0.5 rounded flex-shrink-0 ${
                          ZONE_BADGE_STYLES[zone.zone_color] || ZONE_BADGE_STYLES.GREEN
                        }`}
                      >
                        {zone.zone_color}
                      </span>
                    </div>

                    {/* ML Model Telemetry Strip */}
                    <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-xl p-2 border border-slate-100">
                      <div>
                        <span className="block text-[9px] font-bold uppercase text-slate-500">
                          Pred. Rainfall
                        </span>
                        <span className="font-mono font-black text-xs text-slate-900">
                          {zone.predicted_rainfall_mmh ?? zone.rainfall_mmh ?? 0} mm/h
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9px] font-bold uppercase text-slate-500">
                          Flood Prob.
                        </span>
                        <span className="font-mono font-black text-xs text-slate-900">{probPct}%</span>
                      </div>
                      <div>
                        <span className="block text-[9px] font-bold uppercase text-slate-500">
                          Horizon
                        </span>
                        <span className="font-mono font-black text-xs text-slate-900">
                          {zone.prediction_horizon_mins ?? 60} min
                        </span>
                      </div>
                    </div>

                    {/* Last Alert Sent Timestamp */}
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        Last Alert Sent:
                      </span>
                      <span className="font-semibold text-slate-700">
                        {zone.alert_sent_at
                          ? new Date(zone.alert_sent_at).toLocaleString()
                          : 'Not yet dispatched'}
                      </span>
                    </div>

                    {/* One-Click Send Zone Alert Button (YELLOW / ORANGE / RED) */}
                    {canDispatchAlert ? (
                      <button
                        type="button"
                        disabled={isSending}
                        title={previewText}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSendZoneAlert(zone);
                        }}
                        className={`w-full py-2 px-3 rounded-xl text-xs font-black uppercase tracking-wider shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-60 ${
                          ALERT_BUTTON_STYLES[zone.zone_color]
                        }`}
                      >
                        {isSending ? (
                          <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <>
                            <Send className="w-3.5 h-3.5" />
                            <span>Send Zone Alert ({zone.zone_color})</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <div className="py-1.5 px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-semibold text-center flex items-center justify-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Normal Conditions — No Alert Needed</span>
                      </div>
                    )}
                  </div>
                );
              })}

              {sortedZones.length === 0 && (
                <div className="p-8 text-center bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-500 text-xs">
                  Loading AI flood catchment predictions...
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 4. TAB 2: ADMINS & CITIZEN ALERT SUBSCRIBERS */}
      {/* ==================================================================== */}
      {activeTab === 'rbac' && <RbacManagementTab />}

      {/* ==================================================================== */}
      {/* 5. TAB 3: ZONE ALERT DISPATCHES & IMMUTABLE AUDIT LOGS */}
      {/* ==================================================================== */}
      {activeTab === 'audit' && <AuditLogTab />}

      {activeTab === 'reports' && <ReportsTab />}
    </div>
  );
}
