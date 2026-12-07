import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth } from '../shared/AuthContext';
import { useLiveSocket } from '../shared/useLiveSocket';
import FloodMap from '../shared/FloodMap';
import IncidentReportCapture from './IncidentReportCapture';
import {
  AlertTriangle,
  Camera,
  ArrowLeft,
  BellRing,
  Building2,
  CheckCircle2,
  CloudRain,
  Clock,
  Compass,
  Droplets,
  ExternalLink,
  LocateFixed,
  LogIn,
  LogOut,
  MapPin,
  Navigation,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  Thermometer,
  Wifi,
  WifiOff,
  Wind,
  X,
} from 'lucide-react';

const ZONE_BANNER_STYLES = {
  RED: {
    bg: 'bg-red-600',
    text: 'text-white',
    badge: 'bg-red-950 text-red-100 border-red-800',
    card: 'bg-red-50 border-red-300 text-red-950',
    pill: 'bg-red-600 text-white border-red-700',
    pillIdle: 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100',
    dot: 'bg-red-500',
    advisory: 'CRITICAL FLOOD ALERT: High flash-flood probability. Evacuate low-lying areas immediately.',
  },
  ORANGE: {
    bg: 'bg-orange-500',
    text: 'text-white',
    badge: 'bg-orange-950 text-orange-100 border-orange-800',
    card: 'bg-orange-50 border-orange-300 text-orange-950',
    pill: 'bg-orange-500 text-white border-orange-600',
    pillIdle: 'bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100',
    dot: 'bg-orange-500',
    advisory: 'FLOOD WARNING: Heavy cloudburst predicted. Avoid flood-prone roads and prepare to move.',
  },
  YELLOW: {
    bg: 'bg-amber-500',
    text: 'text-slate-950',
    badge: 'bg-amber-950 text-amber-100 border-amber-800',
    card: 'bg-amber-50 border-amber-300 text-amber-950',
    pill: 'bg-amber-500 text-slate-950 border-amber-600',
    pillIdle: 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100',
    dot: 'bg-amber-500',
    advisory: 'WEATHER WATCH: Moderate-to-heavy rainfall forecast. Monitor local water levels.',
  },
  GREEN: {
    bg: 'bg-emerald-600',
    text: 'text-white',
    badge: 'bg-emerald-950 text-emerald-100 border-emerald-800',
    card: 'bg-emerald-50 border-emerald-200 text-emerald-950',
    pill: 'bg-emerald-600 text-white border-emerald-700',
    pillIdle: 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100',
    dot: 'bg-emerald-500',
    advisory: 'NORMAL CONDITIONS: Predicted rainfall within safe drainage capacity.',
  },
};

const COLOR_WEIGHT = { RED: 4, ORANGE: 3, YELLOW: 2, GREEN: 1 };
const ZONE_TIERS = ['RED', 'ORANGE', 'YELLOW', 'GREEN'];

const GEOLOCATION_OPTIONS = {
  enableHighAccuracy: true,
  timeout: 10000,
  maximumAge: 0,
};

function formatGeoError(err) {
  if (!err) return 'Unable to determine your live GPS location.';
  if (err.code === 1) {
    return 'Location permission denied. Allow browser location access and click "Locate Me" to center on your position.';
  }
  if (err.code === 2) {
    return 'GPS position unavailable right now. Click "Locate Me" to retry.';
  }
  if (err.code === 3) {
    return 'GPS lock timed out after 10s. Click "Locate Me" to retry.';
  }
  return err.message || 'Unable to determine live GPS coordinates.';
}

function describeWeatherCode(code) {
  if (code == null) return 'Live Monsoon Monitoring';
  if (code === 0) return 'Clear Sky';
  if (code <= 3) return 'Partly Cloudy';
  if (code <= 48) return 'Fog / Mist';
  if (code <= 57) return 'Light Drizzle';
  if (code <= 67) return 'Moderate to Heavy Rain';
  if (code <= 77) return 'Precipitation';
  if (code <= 82) return 'Rain Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Active Rainfall';
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistance(meters) {
  if (meters == null || Number.isNaN(meters)) return '--';
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

function formatDuration(seconds) {
  if (seconds == null || Number.isNaN(seconds)) return '--';
  const mins = Math.max(1, Math.round(seconds / 60));
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
  }
  return `${mins} min`;
}

function formatManeuver(step) {
  const type = step?.maneuver?.type || 'continue';
  const mod = step?.maneuver?.modifier ? ` ${step.maneuver.modifier}` : '';
  const road = step?.name ? ` onto ${step.name}` : '';
  if (type === 'depart') return `Head${mod}${road}`;
  if (type === 'arrive') return 'Arrive at relief shelter';
  if (type === 'turn' || type === 'end of road' || type === 'fork') {
    return `Turn${mod}${road}`;
  }
  if (type === 'roundabout' || type === 'rotary') {
    return `Enter roundabout${road}`;
  }
  return `${type.charAt(0).toUpperCase() + type.slice(1)}${mod}${road}`;
}

export default function CitizenDashboard() {
  const { user, token, isCitizen, logout, exitPublicPortal } = useAuth();
  const { isConnected, subscribe } = useLiveSocket();

  // 'overview' (Current Weather + Admin-Approved AI Predictions) | 'map' (Nearby Shelter + Navigation + Zone Highlights)
  const [activeView, setActiveView] = useState('overview');
  const [showIncidentReport, setShowIncidentReport] = useState(false);

  const [mapState, setMapState] = useState({ flood_zones: [], shelters: [], recent_alerts: [] });
  const [nearestShelters, setNearestShelters] = useState([]);

  // Live user GPS location state + map viewport
  const [userLocation, setUserLocation] = useState(() => {
    if (user?.home_lat != null && user?.home_lng != null) {
      return { lat: Number(user.home_lat), lng: Number(user.home_lng) };
    }
    return null;
  });
  const [mapCenter, setMapCenter] = useState(() => {
    if (user?.home_lat != null && user?.home_lng != null) {
      return [Number(user.home_lat), Number(user.home_lng)];
    }
    return [12.9716, 77.5946];
  });
  const [mapZoom, setMapZoom] = useState(() =>
    user?.home_lat != null && user?.home_lng != null ? 14 : 12
  );
  const [locating, setLocating] = useState(false);
  const [geoStatus, setGeoStatus] = useState({ type: '', message: '' });
  const [refreshing, setRefreshing] = useState(false);

  // Live Current Weather (Open-Meteo + zone fallback)
  const [currentWeather, setCurrentWeather] = useState(null);

  // Active Admin-Approved AI Prediction Summary (null until at least one zone is approved by Admin)
  const [aiForecast, setAiForecast] = useState(null);

  // Live Admin Zone Alert Broadcast Banner
  const [liveDispatchAlert, setLiveDispatchAlert] = useState(null);

  // Map view state: highlighted zone tier & shelter navigation route
  const [highlightedZoneColor, setHighlightedZoneColor] = useState(null);
  const [selectedShelterId, setSelectedShelterId] = useState(null);
  const [routeInfo, setRouteInfo] = useState(null);
  const [routingLoading, setRoutingLoading] = useState(false);

  // SOS emergency dispatch state
  const [sosSending, setSosSending] = useState(false);
  const [sosStatus, setSosStatus] = useState(null);

  const fetchNearestShelters = useCallback(async (lat, lng) => {
    try {
      const res = await fetch(`/api/v1/shelters/nearest?lat=${lat}&lng=${lng}&limit=6`);
      if (res.ok) {
        const data = await res.json();
        setNearestShelters(data);
      }
    } catch (err) {
      console.warn('Failed to fetch nearest shelters:', err);
    }
  }, []);

  const fetchCurrentWeather = useCallback(async (lat, lng) => {
    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
        `&current=temperature_2m,relative_humidity_2m,precipitation,rain,wind_speed_10m,weather_code`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        if (data?.current) {
          setCurrentWeather({
            temperature_c: data.current.temperature_2m,
            humidity_pct: data.current.relative_humidity_2m,
            precipitation_mm: data.current.precipitation ?? data.current.rain ?? 0,
            wind_kmh: data.current.wind_speed_10m,
            condition: describeWeatherCode(data.current.weather_code),
            updated_at: data.current.time,
          });
        }
      }
    } catch (err) {
      console.warn('Open-Meteo live weather unavailable, using sensor telemetry:', err);
    }
  }, []);

  // Request real live browser GPS location
  const locateMe = useCallback(() => {
    if (!navigator.geolocation) {
      setGeoStatus({
        type: 'error',
        message: 'Geolocation is not supported by your browser.',
      });
      return;
    }

    setLocating(true);
    setGeoStatus({ type: 'info', message: 'Acquiring high-accuracy live GPS position...' });

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLocation(coords);
        setMapCenter([coords.lat, coords.lng]);
        setMapZoom(14);
        setGeoStatus({ type: '', message: '' });
        setLocating(false);
        fetchNearestShelters(coords.lat, coords.lng);
        fetchCurrentWeather(coords.lat, coords.lng);
      },
      (err) => {
        setLocating(false);
        setGeoStatus({
          type: 'error',
          message: formatGeoError(err),
        });
      },
      GEOLOCATION_OPTIONS
    );
  }, [fetchNearestShelters, fetchCurrentWeather]);

  // Immediately locate user when opening CitizenDashboard
  useEffect(() => {
    locateMe();
  }, [locateMe]);

  const refreshMapData = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch('/api/v1/map/state');
      if (res.ok) {
        const data = await res.json();
        setMapState(data);

        const approvedIds = new Set(
          (data.recent_alerts || []).map((a) => String(a.zone_id))
        );
        const approvedList = (data.flood_zones || []).filter(
          (z) => Boolean(z.alert_sent_at) || approvedIds.has(String(z.id))
        );

        if (approvedList.length > 0) {
          const sorted = [...approvedList].sort(
            (a, b) => (COLOR_WEIGHT[b.zone_color] || 0) - (COLOR_WEIGHT[a.zone_color] || 0)
          );
          const topZone = sorted[0];
          setAiForecast({
            zone_color: topZone.zone_color || 'GREEN',
            zone_name: topZone.name,
            predicted_rainfall_mmh: topZone.predicted_rainfall_mmh ?? topZone.rainfall_mmh ?? 0,
            flood_probability: topZone.flood_probability ?? 0,
            prediction_horizon_mins: topZone.prediction_horizon_mins ?? 60,
          });
        } else {
          setAiForecast(null);
        }

        if (data.recent_alerts && data.recent_alerts.length > 0) {
          setLiveDispatchAlert((prev) => prev || data.recent_alerts[0]);
        }
      }
    } catch (err) {
      console.warn('Map state load failed:', err);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    refreshMapData();
    const lookupLat = userLocation?.lat ?? 12.9716;
    const lookupLng = userLocation?.lng ?? 77.5946;
    fetchNearestShelters(lookupLat, lookupLng);
    fetchCurrentWeather(lookupLat, lookupLng);
  }, [refreshMapData, fetchNearestShelters, fetchCurrentWeather, userLocation?.lat, userLocation?.lng]);

  // Real-time WebSocket Subscriptions
  useEffect(() => {
    const unsubPrediction = subscribe('WEATHER_PREDICTION_UPDATED', () => {
      // Re-sync so only admin-approved zones are surfaced to citizens
      refreshMapData();
    });

    const unsubDispatch = subscribe('ZONE_ALERT_DISPATCHED', (data) => {
      setLiveDispatchAlert(data);
      refreshMapData();
    });

    return () => {
      unsubPrediction();
      unsubDispatch();
    };
  }, [subscribe, refreshMapData]);

  // Merge OPEN nearest shelters with any FULL shelters from mapState for complete visibility
  const combinedShelters = useMemo(() => {
    const openIds = new Set(nearestShelters.map((s) => s.id));
    const fullShelters = (mapState.shelters || []).filter((s) => !openIds.has(s.id));
    return [...nearestShelters, ...fullShelters];
  }, [nearestShelters, mapState.shelters]);

  const nearestOpenShelter = useMemo(() => {
    return (
      combinedShelters.find((s) => s.status === 'OPEN' && s.capacity_available > 0) ||
      combinedShelters[0] ||
      null
    );
  }, [combinedShelters]);

  const activeShelter = useMemo(() => {
    if (!combinedShelters.length) return null;
    if (selectedShelterId) {
      const found = combinedShelters.find((s) => s.id === selectedShelterId);
      if (found) return found;
    }
    return nearestOpenShelter;
  }, [combinedShelters, selectedShelterId, nearestOpenShelter]);

  // Compute navigation route to activeShelter whenever map view is open
  const computeRouteToShelter = useCallback(
    async (shelter) => {
      if (!shelter || shelter.lat == null || shelter.lng == null) {
        setRouteInfo(null);
        return;
      }
      const origin = userLocation || { lat: 12.9716, lng: 77.5946 };
      setRoutingLoading(true);

      try {
        const osrmUrl =
          `https://router.project-osrm.org/route/v1/driving/` +
          `${origin.lng},${origin.lat};${shelter.lng},${shelter.lat}` +
          `?overview=full&geometries=geojson&steps=true`;
        const res = await fetch(osrmUrl);
        if (res.ok) {
          const data = await res.json();
          const route = data?.routes?.[0];
          if (route?.geometry?.coordinates?.length >= 2) {
            const latLngCoords = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
            const steps = (route.legs?.[0]?.steps || []).map((step) => ({
              instruction: formatManeuver(step),
              distance_meters: step.distance,
            }));
            setRouteInfo({
              coordinates: latLngCoords,
              distance_meters: route.distance,
              duration_seconds: route.duration,
              steps,
              isFallback: false,
              destinationName: shelter.name,
              origin,
              destination: { lat: shelter.lat, lng: shelter.lng },
            });
            setRoutingLoading(false);
            return;
          }
        }
      } catch (err) {
        console.warn('OSRM routing failed, using direct geodesic path:', err);
      }

      const directMeters =
        shelter.distance_meters ??
        haversineMeters(origin.lat, origin.lng, shelter.lat, shelter.lng);
      setRouteInfo({
        coordinates: [
          [origin.lat, origin.lng],
          [shelter.lat, shelter.lng],
        ],
        distance_meters: directMeters,
        duration_seconds: (directMeters / 1000 / 25) * 3600,
        steps: [
          {
            instruction: `Proceed directly toward ${shelter.name}`,
            distance_meters: directMeters,
          },
          {
            instruction: 'Arrive at relief shelter',
            distance_meters: 0,
          },
        ],
        isFallback: true,
        destinationName: shelter.name,
        origin,
        destination: { lat: shelter.lat, lng: shelter.lng },
      });
      setRoutingLoading(false);
    },
    [userLocation]
  );

  useEffect(() => {
    if (activeView === 'map' && activeShelter) {
      computeRouteToShelter(activeShelter);
    }
  }, [activeView, activeShelter, computeRouteToShelter]);

  const handleOpenNearbyShelter = () => {
    if (nearestOpenShelter) {
      setSelectedShelterId(nearestOpenShelter.id);
    }
    setHighlightedZoneColor(null);
    setActiveView('map');
  };

  const handleToggleZoneColor = (color) => {
    setHighlightedZoneColor((prev) => (prev === color ? null : color));
  };

  const handleTriggerSos = useCallback(async () => {
    if (sosSending) return;
    setSosSending(true);
    setSosStatus(null);

    let coords = userLocation;
    if (!coords && user?.home_lat != null && user?.home_lng != null) {
      coords = { lat: Number(user.home_lat), lng: Number(user.home_lng) };
    }
    if (!coords && navigator.geolocation) {
      coords = await new Promise((resolve) => {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const c = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            setUserLocation(c);
            resolve(c);
          },
          () => resolve(null),
          { enableHighAccuracy: true, timeout: 4000, maximumAge: 10000 }
        );
      });
    }

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;

      const res = await fetch('/api/v1/sos', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
          contact: user?.contact || 'Public Visitor',
          nearest_shelter_name: nearestOpenShelter?.name || null,
          nearest_zone_name: aiForecast?.zone_name || null,
          nearest_zone_color: aiForecast?.zone_color || null,
          note: 'Emergency SOS triggered from Citizen Portal first page',
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || 'Failed to send SOS alert.');
      }

      const locText =
        data.lat != null && data.lng != null
          ? `(${data.lat.toFixed(4)}, ${data.lng.toFixed(4)})`
          : '(location unavailable)';
      setSosStatus({
        type: 'success',
        message: `SOS sent to Admin Command Center! Location ${locText} and your details have been dispatched.`,
      });
    } catch (err) {
      setSosStatus({
        type: 'error',
        message: err.message || 'Unable to send SOS right now. Call 1070 or 112 immediately.',
      });
    } finally {
      setSosSending(false);
    }
  }, [sosSending, userLocation, user, token, nearestOpenShelter, aiForecast]);

  // Only Admin-Approved SOS / Alerted Zones are shown to Citizens
  const approvedZones = useMemo(() => {
    const approvedIds = new Set(
      (mapState.recent_alerts || []).map((a) => String(a.zone_id))
    );
    if (liveDispatchAlert?.zone_id) {
      approvedIds.add(String(liveDispatchAlert.zone_id));
    }
    return (mapState.flood_zones || []).filter(
      (z) => Boolean(z.alert_sent_at) || approvedIds.has(String(z.id))
    );
  }, [mapState.flood_zones, mapState.recent_alerts, liveDispatchAlert]);

  // Weather & Approved Zone summary metrics for the Overview page
  const weatherSummary = useMemo(() => {
    const allZones = mapState.flood_zones || [];
    const counts = { RED: 0, ORANGE: 0, YELLOW: 0, GREEN: 0 };
    let peakRain = 0;
    let totalRain = 0;

    allZones.forEach((z) => {
      const obs = Number(z.rainfall_mmh ?? 0);
      if (obs > peakRain) peakRain = obs;
      totalRain += obs;
    });

    approvedZones.forEach((z) => {
      const c = z.zone_color || 'GREEN';
      if (counts[c] !== undefined) counts[c] += 1;
    });

    const avgRain = allZones.length > 0 ? totalRain / allZones.length : 0;
    return { counts, peakRain, avgRain, totalZones: approvedZones.length };
  }, [mapState.flood_zones, approvedZones]);

  const currentBanner = ZONE_BANNER_STYLES[aiForecast?.zone_color || 'GREEN'] || ZONE_BANNER_STYLES.GREEN;
  const probPct = Math.round((aiForecast?.flood_probability || 0) * 100);
  const recentAlerts = mapState.recent_alerts || [];

  const googleMapsDirUrl = routeInfo
    ? `https://www.google.com/maps/dir/?api=1&origin=${routeInfo.origin.lat},${routeInfo.origin.lng}&destination=${routeInfo.destination.lat},${routeInfo.destination.lng}&travelmode=driving`
    : activeShelter
    ? `https://www.google.com/maps/dir/?api=1&destination=${activeShelter.lat},${activeShelter.lng}&travelmode=driving`
    : '#';

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-slate-50 text-foreground">
      {/* ==================================================================== */}
      {/* 1. REAL-TIME ADMIN ZONE ALERT DISPATCH BANNER (WHEN ACTIVE)          */}
      {/* ==================================================================== */}
      {liveDispatchAlert && (
        <section
          className={`px-4 py-2 border-b flex items-center justify-between gap-3 text-xs z-30 ${
            (ZONE_BANNER_STYLES[liveDispatchAlert.zone_color] || ZONE_BANNER_STYLES.YELLOW).card
          }`}
        >
          <div className="flex items-center gap-2.5 overflow-hidden">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 animate-bounce" />
            <div className="truncate sm:whitespace-normal">
              <span className="font-black uppercase tracking-wider mr-2">
                [{liveDispatchAlert.zone_color} ADMIN DISPATCH]
              </span>
              <span className="font-semibold">{liveDispatchAlert.message_template}</span>
              {liveDispatchAlert.dispatched_at && (
                <span className="ml-2 text-[10px] opacity-75 font-mono inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {new Date(liveDispatchAlert.dispatched_at).toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setLiveDispatchAlert(null)}
            className="p-1 rounded-lg hover:bg-black/10 transition-colors flex-shrink-0"
            aria-label="Dismiss alert banner"
          >
            <X className="w-4 h-4" />
          </button>
        </section>
      )}

      {/* ==================================================================== */}
      {/* 2. CITIZEN HEADER + LOCATE ME + HELPLINES + VIEW NAVIGATION          */}
      {/* ==================================================================== */}
      <header className="bg-white border-b border-slate-200 px-4 py-2.5 flex items-center justify-between gap-2 z-20 shadow-sm">
        <div className="flex items-center gap-3">
          {activeView === 'map' && (
            <button
              type="button"
              onClick={() => setActiveView('overview')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Weather &amp; AI</span>
            </button>
          )}
          <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white font-black text-base shadow-sm">
            R
          </div>
          <div>
            <h1 className="text-sm font-black text-slate-900 leading-none">RESILIO Citizen Portal</h1>
            <p className="text-[10px] font-semibold text-slate-600 mt-0.5">
              {isCitizen ? (
                <span className="text-emerald-700 font-bold">OTP Verified: {user?.contact}</span>
              ) : (
                <span className="text-blue-700 font-bold">Public Live Weather &amp; Shelters</span>
              )}
            </p>
          </div>
        </div>

        {/* Live Status + Locate Me + Persistent Helpline Actions + Auth Controls */}
        <div className="flex items-center gap-2">
          <div className="hidden md:flex items-center gap-1.5 bg-slate-100 text-slate-700 px-2.5 py-1 rounded-full text-[11px] font-semibold">
            {isConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-600" />
                <span>Live</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-600" />
                <span>Reconnecting</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowIncidentReport(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors"
          >
            <Camera className="w-3.5 h-3.5" />
            <span>Report Incident</span>
          </button>

          <button
            type="button"
            onClick={locateMe}
            disabled={locating}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-xs font-bold shadow-sm transition-colors disabled:opacity-60"
          >
            <LocateFixed className={`w-3.5 h-3.5 ${locating ? 'animate-spin' : ''}`} />
            <span>{locating ? 'Locating...' : 'Locate Me'}</span>
          </button>

          <a
            href="tel:1070"
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-black shadow-sm transition-colors"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span>Helpline (1070)</span>
          </a>

          <a
            href="tel:112"
            className="hidden lg:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm transition-colors"
          >
            <PhoneCall className="w-3.5 h-3.5 text-red-400" />
            <span>Emergency (112)</span>
          </a>

          <button
            type="button"
            onClick={() => {
              refreshMapData();
              const lat = userLocation?.lat ?? 12.9716;
              const lng = userLocation?.lng ?? 77.5946;
              fetchNearestShelters(lat, lng);
              fetchCurrentWeather(lat, lng);
            }}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors"
            title="Refresh telemetry"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>

          {isCitizen ? (
            <button
              type="button"
              onClick={logout}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={exitPublicPortal}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">OTP Alert Sign-In</span>
            </button>
          )}
        </div>
      </header>

      {showIncidentReport && (
        <IncidentReportCapture onClose={() => setShowIncidentReport(false)} />
      )}

      {/* Geolocation Status / Error Banner */}
      {geoStatus.message && (
        <div
          className={`px-4 py-2 border-b text-xs flex items-center justify-between gap-2 z-20 ${
            geoStatus.type === 'error'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
        >
          <div className="flex items-center gap-2 font-medium">
            {geoStatus.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
            ) : (
              <LocateFixed className="w-4 h-4 text-blue-600 animate-spin flex-shrink-0" />
            )}
            <span>{geoStatus.message}</span>
          </div>
          {geoStatus.type === 'error' && (
            <button
              type="button"
              onClick={() => setGeoStatus({ type: '', message: '' })}
              className="p-1 rounded hover:bg-black/10"
              aria-label="Dismiss location message"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* 3A. OVERVIEW PAGE: CURRENT WEATHER & ADMIN AI PREDICTIONS SIDE BY SIDE */}
      {/* ==================================================================== */}
      {activeView === 'overview' ? (
        <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8">
          <div className="max-w-6xl mx-auto space-y-6">
            {/* Side-by-Side Cards: Current Weather | AI Predictions Approved by Admin */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
              {/* LEFT CARD: CURRENT WEATHER */}
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
                        <CloudRain className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-black text-slate-900">Current Weather</h2>
                        <p className="text-xs text-slate-500 font-medium">
                          {currentWeather?.condition || 'Live Hydrological & Rain Telemetry'}
                        </p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-[11px] font-bold">
                      {userLocation
                        ? `${userLocation.lat.toFixed(3)}, ${userLocation.lng.toFixed(3)}`
                        : 'Bengaluru Basin'}
                    </span>
                  </div>

                  {/* Primary Weather Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                        <Thermometer className="w-3.5 h-3.5 text-orange-500" />
                        <span>Temperature</span>
                      </div>
                      <p className="text-xl font-black text-slate-900 mt-1">
                        {currentWeather?.temperature_c != null
                          ? `${Math.round(currentWeather.temperature_c)}°C`
                          : '--'}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                        <Droplets className="w-3.5 h-3.5 text-blue-600" />
                        <span>Humidity</span>
                      </div>
                      <p className="text-xl font-black text-slate-900 mt-1">
                        {currentWeather?.humidity_pct != null
                          ? `${Math.round(currentWeather.humidity_pct)}%`
                          : '--'}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                        <Wind className="w-3.5 h-3.5 text-teal-600" />
                        <span>Wind</span>
                      </div>
                      <p className="text-xl font-black text-slate-900 mt-1">
                        {currentWeather?.wind_kmh != null
                          ? `${Math.round(currentWeather.wind_kmh)} km/h`
                          : '--'}
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                        <CloudRain className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Peak Rain</span>
                      </div>
                      <p className="text-xl font-black text-slate-900 mt-1">
                        {weatherSummary.peakRain.toFixed(1)}{' '}
                        <span className="text-xs font-bold text-slate-500">mm/h</span>
                      </p>
                    </div>
                  </div>

                  {/* Basin Sensor Breakdown */}
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-700">
                        Monitored Catchments ({weatherSummary.totalZones})
                      </span>
                      <span className="font-mono text-slate-600">
                        Avg Rainfall: {weatherSummary.avgRain.toFixed(1)} mm/h
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {ZONE_TIERS.map((tier) => (
                        <div
                          key={tier}
                          className={`py-1.5 px-2 rounded-lg border text-[11px] font-bold ${ZONE_BANNER_STYLES[tier].card}`}
                        >
                          <div>{tier}</div>
                          <div className="text-sm font-black">{weatherSummary.counts[tier]}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* OTP Subscription Status Strip */}
                {isCitizen ? (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-emerald-900 font-bold">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                      <span>Subscribed to SMS &amp; Email Zone Alerts ({user?.contact})</span>
                    </div>
                  </div>
                ) : (
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 text-blue-900 font-semibold">
                      <BellRing className="w-4 h-4 text-blue-600 flex-shrink-0" />
                      <span>Sign in with OTP to receive instant 2km zone alerts.</span>
                    </div>
                    <button
                      type="button"
                      onClick={exitPublicPortal}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold flex-shrink-0 transition-colors"
                    >
                      Verify OTP
                    </button>
                  </div>
                )}
              </section>

              {/* RIGHT CARD: AI PREDICTIONS APPROVED BY ADMIN */}
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${currentBanner.bg} ${currentBanner.text}`}>
                        <AlertTriangle className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="text-base font-black text-slate-900">
                          Admin-Approved Advisories
                        </h2>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full font-black uppercase text-[10px] border ${currentBanner.bg} ${currentBanner.text}`}
                    >
                      {aiForecast ? aiForecast.zone_color : 'SAFE'}
                    </span>
                  </div>

                  {/* Active Top Admin-Approved AI Forecast Banner Content */}
                  {aiForecast ? (
                    <div className={`p-4 rounded-xl border space-y-2 ${currentBanner.card}`}>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="font-black text-sm">{aiForecast.zone_name}</span>
                        <span className="font-mono text-xs font-bold">
                          {aiForecast.predicted_rainfall_mmh} mm/h &bull; {probPct}% risk in{' '}
                          {aiForecast.prediction_horizon_mins}m
                        </span>
                      </div>
                      <p className="text-xs font-medium leading-relaxed">{currentBanner.advisory}</p>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600 font-medium">
                      No admin-approved flood zones or SOS alerts are active right now.
                    </div>
                  )}

                  {/* Admin-Approved Dispatched Alerts List */}
                  <div className="space-y-2">
                    {recentAlerts.length > 0 ? (
                      <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                        {recentAlerts.map((alert) => {
                          const style = ZONE_BANNER_STYLES[alert.zone_color] || ZONE_BANNER_STYLES.YELLOW;
                          return (
                            <div
                              key={alert.id}
                              className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${style.bg} ${style.text}`}
                                >
                                  {alert.zone_color} &bull; {alert.zone_name || 'Flood Zone'}
                                </span>
                                {alert.dispatched_at && (
                                  <span className="text-[10px] font-mono text-slate-500">
                                    {new Date(alert.dispatched_at).toLocaleTimeString()}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-slate-700 font-medium">
                                {alert.message_template}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                        No manual alert dispatches recorded yet. Live AI monitoring is active across{' '}
                        {weatherSummary.totalZones} flood zones.
                      </div>
                    )}
                  </div>
                </div>
              </section>
            </div>

            {/* BELOW: NEARBY SHELTER PRIMARY ACTION BUTTON */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-600/20 flex-shrink-0">
                  <Building2 className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    Evacuation &amp; Relief Shelter Navigation
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {nearestOpenShelter ? (
                      <>
                        Nearest open shelter:{' '}
                        <strong className="text-slate-900">{nearestOpenShelter.name}</strong>
                        {nearestOpenShelter.distance_meters != null && (
                          <span className="ml-1.5 font-mono font-bold text-blue-700">
                            ({formatDistance(nearestOpenShelter.distance_meters)})
                          </span>
                        )}
                      </>
                    ) : (
                      'View live flood zones, nearest open relief shelters, and turn-by-turn evacuation route.'
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleOpenNearbyShelter}
                className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-black shadow-lg shadow-blue-600/25 flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <Navigation className="w-4 h-4" />
                <span>Near By Shelter</span>
              </button>
            </div>

            {sosStatus && (
              <div
                className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs font-semibold shadow-sm ${
                  sosStatus.type === 'success'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                    : 'bg-red-50 border-red-300 text-red-950'
                }`}
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className={`w-4 h-4 flex-shrink-0 ${
                      sosStatus.type === 'success' ? 'text-emerald-600' : 'text-red-600'
                    }`}
                  />
                  <span>{sosStatus.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSosStatus(null)}
                  className="p-1 rounded hover:bg-black/10"
                  aria-label="Dismiss SOS status"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* FLOATING BLINKING RED ROUND SOS BUTTON ON FIRST PAGE */}
          <div className="fixed bottom-6 right-6 z-40 flex flex-col items-center gap-1.5">
            <div className="relative flex items-center justify-center">
              <span className="absolute inline-flex h-24 w-24 rounded-full bg-red-500 opacity-60 animate-ping" />
              <button
                type="button"
                onClick={handleTriggerSos}
                disabled={sosSending}
                aria-label="Send Emergency SOS to Admin"
                title="Send Emergency SOS with your live location to Admin"
                className="relative w-20 h-20 rounded-full bg-red-600 hover:bg-red-700 active:scale-95 text-white font-black text-xl tracking-wider border-4 border-white shadow-2xl shadow-red-600/50 flex items-center justify-center animate-pulse transition-transform cursor-pointer disabled:opacity-70"
              >
                {sosSending ? '...' : 'SOS'}
              </button>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-slate-900/85 text-white text-[10px] font-bold shadow">
              Emergency SOS
            </span>
          </div>
        </main>
      ) : (
        /* ==================================================================== */
        /* 3B. MAP & SHELTERS PAGE: ROUTE NAVIGATION + ZONE HIGHLIGHT BUTTONS   */
        /* ==================================================================== */
        <main className="relative flex-1 overflow-hidden flex flex-col md:flex-row">
          {/* Left: Interactive Map + Bottom Zone Highlight Buttons */}
          <div className="relative flex-1 flex flex-col h-[52vh] md:h-full">
            <div className="relative flex-1">
              <FloodMap
                floodZones={approvedZones}
                shelters={mapState.shelters}
                userLocation={userLocation}
                center={mapCenter}
                zoom={mapZoom}
                interactive={true}
                highlightedZoneColor={highlightedZoneColor}
                routePath={routeInfo}
                selectedShelterId={activeShelter?.id}
                onSelectShelter={(shelter) => {
                  setSelectedShelterId(shelter.id);
                  setMapCenter([shelter.lat, shelter.lng]);
                  setMapZoom(15);
                }}
              />

              {/* Floating Locate Me Button on Map */}
              <button
                type="button"
                onClick={locateMe}
                disabled={locating}
                className="absolute top-3 right-3 z-20 bg-white/95 hover:bg-white backdrop-blur-md px-3 py-2 rounded-xl shadow-lg border border-slate-200 text-xs font-bold text-blue-700 flex items-center gap-1.5 transition-all disabled:opacity-60"
              >
                <LocateFixed className={`w-4 h-4 ${locating ? 'animate-spin' : ''}`} />
                <span>Locate Me</span>
              </button>
            </div>

            {/* Bottom Zone Highlight Controls (RED / ORANGE / YELLOW / GREEN) */}
            <div className="bg-white border-t border-slate-200 px-3 py-2.5 flex items-center justify-between gap-2 flex-wrap z-20">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold text-slate-600 mr-1">Highlight Zones:</span>
                {ZONE_TIERS.map((tier) => {
                  const isActive = highlightedZoneColor === tier;
                  const style = ZONE_BANNER_STYLES[tier];
                  return (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => handleToggleZoneColor(tier)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                        isActive ? `${style.pill} shadow-sm scale-[1.02]` : style.pillIdle
                      }`}
                    >
                      <span
                        className={`w-2.5 h-2.5 rounded-full ${
                          isActive ? 'bg-white' : style.dot
                        }`}
                      />
                      <span>
                        {tier} ({weatherSummary.counts[tier]})
                      </span>
                    </button>
                  );
                })}
              </div>

              {highlightedZoneColor && (
                <button
                  type="button"
                  onClick={() => setHighlightedZoneColor(null)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors"
                >
                  Show All Zones
                </button>
              )}
            </div>
          </div>

          {/* Right Sidebar: Nearest Shelter Navigation + Shelters List + Helpline */}
          <aside className="w-full md:w-[420px] bg-white border-t md:border-t-0 md:border-l border-slate-200 p-4 md:p-5 overflow-y-auto flex flex-col justify-between gap-4 z-10 shadow-lg">
            <div className="space-y-4">
              {/* A. ACTIVE SHELTER NAVIGATION CARD */}
              {activeShelter && (
                <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Navigation className="w-4 h-4 text-blue-700 flex-shrink-0" />
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-wider text-blue-700">
                          Navigation to Nearest Shelter
                        </p>
                        <h3 className="text-xs font-black text-slate-900">{activeShelter.name}</h3>
                      </div>
                    </div>
                    {routeInfo && (
                      <div className="text-right flex-shrink-0">
                        <span className="block text-xs font-black text-blue-800">
                          {formatDistance(routeInfo.distance_meters)}
                        </span>
                        <span className="block text-[10px] font-semibold text-blue-700">
                          ~{formatDuration(routeInfo.duration_seconds)}
                        </span>
                      </div>
                    )}
                  </div>

                  {routingLoading ? (
                    <div className="text-[11px] text-blue-800 font-medium flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5 animate-spin" />
                      <span>Calculating evacuation route...</span>
                    </div>
                  ) : routeInfo?.steps?.length > 0 ? (
                    <div className="bg-white/90 rounded-xl border border-blue-100 p-2.5 max-h-32 overflow-y-auto space-y-1.5">
                      {routeInfo.steps.map((step, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between gap-2 text-[11px] text-slate-700"
                        >
                          <span className="font-medium">
                            <span className="font-bold text-blue-700 mr-1">{idx + 1}.</span>
                            {step.instruction}
                          </span>
                          {step.distance_meters > 0 && (
                            <span className="font-mono text-[10px] text-slate-500 flex-shrink-0">
                              {formatDistance(step.distance_meters)}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <a
                    href={googleMapsDirUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-colors flex items-center justify-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Turn-by-Turn in Google Maps</span>
                  </a>
                </div>
              )}

              {/* B. NEARBY OPEN & REGIONAL SHELTERS LIST */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-blue-600" />
                    <h3 className="font-bold text-sm text-slate-900">Nearby Relief Shelters</h3>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500">Click to Route</span>
                </div>

                <div className="space-y-2.5">
                  {combinedShelters.map((shelter) => {
                    const isOpen = shelter.status === 'OPEN' && shelter.capacity_available > 0;
                    const isSelected = activeShelter?.id === shelter.id;
                    const occupancyPct =
                      shelter.capacity_total > 0
                        ? Math.round((shelter.capacity_used / shelter.capacity_total) * 100)
                        : 0;

                    return (
                      <div
                        key={shelter.id}
                        onClick={() => {
                          setSelectedShelterId(shelter.id);
                          setMapCenter([shelter.lat, shelter.lng]);
                          setMapZoom(15);
                        }}
                        className={`p-3 rounded-xl border transition-all cursor-pointer space-y-1.5 ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50/70 ring-1 ring-blue-300'
                            : 'border-slate-200 hover:border-blue-400 bg-slate-50/70 hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-bold text-xs text-slate-900 line-clamp-1">
                            {shelter.name}
                          </h4>
                          <span
                            className={`text-[10px] font-black uppercase px-2 py-0.5 rounded flex-shrink-0 ${
                              isOpen
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {shelter.status}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-slate-600">
                          <span>
                            Beds Available:{' '}
                            <strong className={isOpen ? 'text-emerald-600' : 'text-slate-500'}>
                              {shelter.capacity_available} / {shelter.capacity_total}
                            </strong>
                          </span>

                          {shelter.distance_meters != null && (
                            <span className="text-[10px] font-mono font-bold bg-blue-50 text-blue-700 px-2 py-0.5 rounded">
                              {formatDistance(shelter.distance_meters)}
                            </span>
                          )}
                        </div>

                        <div className="w-full bg-slate-200 rounded-full h-1.5">
                          <div
                            className={`${isOpen ? 'bg-blue-600' : 'bg-slate-400'} h-1.5 rounded-full`}
                            style={{ width: `${occupancyPct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}

                  {combinedShelters.length === 0 && (
                    <div className="p-4 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                      Loading designated evacuation shelters...
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* C. PERSISTENT BOTTOM EMERGENCY HELPLINE BAR */}
            <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-2">
              <a
                href="tel:1070"
                className="py-2.5 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-black flex items-center justify-center gap-1.5 shadow-md shadow-red-600/20 transition-colors"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Helpline 1070</span>
              </a>
              <a
                href="tel:112"
                className="py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-md transition-colors"
              >
                <PhoneCall className="w-3.5 h-3.5 text-red-400" />
                <span>Emergency 112</span>
              </a>
            </div>
          </aside>
        </main>
      )}
    </div>
  );
}
