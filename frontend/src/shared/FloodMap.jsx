import React, { useEffect, useRef } from 'react';
import L from 'leaflet';

// Fix default Leaflet icon paths in Vite
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

// Dynamic AI flood prediction polygon colors by zone_color
const ZONE_COLORS = {
  RED: { color: '#DC2626', fillColor: '#EF4444', fillOpacity: 0.45, label: 'RED ALERT' },
  ORANGE: { color: '#EA580C', fillColor: '#F97316', fillOpacity: 0.40, label: 'ORANGE WARNING' },
  YELLOW: { color: '#D97706', fillColor: '#F59E0B', fillOpacity: 0.35, label: 'YELLOW WATCH' },
  GREEN: { color: '#059669', fillColor: '#10B981', fillOpacity: 0.25, label: 'GREEN NORMAL' },
};

export default function FloodMap({
  floodZones = [],
  shelters = [],
  userLocation = null,
  center = [12.9716, 77.5946],
  zoom = 12,
  interactive = true,
  className = 'w-full h-full',
  onSelectShelter = null,
  onSelectZone = null,
  highlightedZoneColor = null,
  routePath = null,
  selectedShelterId = null,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layersRef = useRef({
    zones: null,
    route: null,
    shelters: null,
    user: null,
  });

  // Initialize Leaflet map instance
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center,
      zoom,
      zoomControl: interactive,
      dragging: interactive,
      scrollWheelZoom: interactive,
      doubleClickZoom: interactive,
      touchZoom: interactive,
      attributionControl: true,
    });

    // Standard OpenStreetMap tiles (no API key required)
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    layersRef.current.zones = L.layerGroup().addTo(map);
    layersRef.current.route = L.layerGroup().addTo(map);
    layersRef.current.shelters = L.layerGroup().addTo(map);
    layersRef.current.user = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
    };
  }, []);

  // Pan/zoom when center or zoom changes externally
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !center) return;
    map.setView(center, zoom, { animate: true });
  }, [center?.[0], center?.[1], zoom]);

  // Update AI-predicted Flood Zones GeoJSON layer
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layersRef.current.zones;
    if (!map || !group) return;

    group.clearLayers();
    const highlightedBounds = L.latLngBounds([]);

    floodZones.forEach((zone) => {
      if (!zone.geojson) return;

      const colorKey = zone.zone_color || 'GREEN';
      const styleConfig = ZONE_COLORS[colorKey] || ZONE_COLORS.GREEN;
      const probPct = Math.round((zone.flood_probability || 0) * 100);
      const isHighlighted = !highlightedZoneColor || colorKey === highlightedZoneColor;

      const geoLayer = L.geoJSON(zone.geojson, {
        style: {
          color: styleConfig.color,
          weight: highlightedZoneColor && isHighlighted ? 4 : isHighlighted ? 2 : 1,
          opacity: isHighlighted ? 0.95 : 0.28,
          fillColor: styleConfig.fillColor,
          fillOpacity:
            highlightedZoneColor && isHighlighted
              ? Math.min(0.68, styleConfig.fillOpacity + 0.22)
              : isHighlighted
              ? styleConfig.fillOpacity
              : 0.08,
        },
      });

      const popupContent = `
        <div class="p-2 min-w-[220px] font-sans">
          <div class="flex items-center justify-between gap-2 mb-1">
            <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded text-white" style="background-color: ${styleConfig.color}">
              ${colorKey}
            </span>
            <span class="text-xs font-semibold text-slate-700">${zone.predicted_rainfall_mmh ?? zone.rainfall_mmh ?? 0} mm/h</span>
          </div>
          <h4 class="font-bold text-slate-900 text-sm leading-tight">${zone.name}</h4>
          <div class="text-xs text-slate-700 mt-1.5 space-y-0.5">
            <p>Flood Probability: <strong>${probPct}%</strong></p>
            <p>Forecast Horizon: <strong>${zone.prediction_horizon_mins ?? 60} mins</strong></p>
          </div>
        </div>
      `;
      geoLayer.bindPopup(popupContent);

      if (onSelectZone) {
        geoLayer.on('click', () => onSelectZone(zone));
      }

      group.addLayer(geoLayer);

      if (highlightedZoneColor && isHighlighted) {
        const layerBounds = geoLayer.getBounds();
        if (layerBounds.isValid()) {
          highlightedBounds.extend(layerBounds);
        }
      }
    });

    if (highlightedZoneColor && highlightedBounds.isValid()) {
      map.fitBounds(highlightedBounds, { padding: [45, 45], maxZoom: 14, animate: true });
    }
  }, [floodZones, onSelectZone, highlightedZoneColor]);

  // Update Navigation Route Polyline Layer
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layersRef.current.route;
    if (!map || !group) return;

    group.clearLayers();

    if (routePath?.coordinates && routePath.coordinates.length >= 2) {
      const halo = L.polyline(routePath.coordinates, {
        color: '#ffffff',
        weight: 8,
        opacity: 0.9,
        lineJoin: 'round',
      });
      const line = L.polyline(routePath.coordinates, {
        color: '#2563EB',
        weight: 5,
        opacity: 0.95,
        dashArray: routePath.isFallback ? '8 8' : undefined,
        lineJoin: 'round',
      });

      if (routePath.destinationName) {
        line.bindPopup(`<div class="p-1 text-xs font-bold text-slate-800">Route to ${routePath.destinationName}</div>`);
      }

      group.addLayer(halo);
      group.addLayer(line);

      const bounds = line.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15, animate: true });
      }
    }
  }, [routePath]);

  // Update Shelters Layer (OPEN vs FULL)
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layersRef.current.shelters;
    if (!map || !group) return;

    group.clearLayers();

    shelters.forEach((shelter) => {
      if (shelter.lat == null || shelter.lng == null) return;

      const isOpen = shelter.status === 'OPEN' && shelter.capacity_available > 0;
      const isSelected = selectedShelterId === shelter.id;
      const markerColor = isSelected ? '#059669' : isOpen ? '#2563EB' : '#64748B';
      const pct = shelter.capacity_total > 0
        ? Math.round((shelter.capacity_used / shelter.capacity_total) * 100)
        : 0;

      const customIcon = L.divIcon({
        className: 'shelter-custom-pin',
        html: `
          <div class="relative flex items-center justify-center">
            ${isSelected ? `<div class="absolute w-11 h-11 rounded-full bg-emerald-400/40 animate-ping"></div>` : ''}
            <div class="${isSelected ? 'w-10 h-10 ring-4 ring-emerald-300' : 'w-8 h-8'} rounded-full shadow-lg flex items-center justify-center text-white border-2 border-white" style="background-color: ${markerColor}">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6"/>
              </svg>
            </div>
            ${isOpen && !isSelected ? `<span class="absolute -top-1 -right-1 flex h-3 w-3"><span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span><span class="relative inline-flex rounded-full h-3 w-3 bg-blue-500"></span></span>` : ''}
          </div>
        `,
        iconSize: isSelected ? [40, 40] : [32, 32],
        iconAnchor: isSelected ? [20, 20] : [16, 16],
      });

      const marker = L.marker([shelter.lat, shelter.lng], { icon: customIcon });

      const popupContent = `
        <div class="p-2 min-w-[220px] font-sans">
          <div class="flex items-center justify-between gap-2 mb-1">
            <span class="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded text-white ${isOpen ? 'bg-emerald-600' : 'bg-slate-500'}">
              ${shelter.status}
            </span>
            <span class="text-xs font-semibold text-slate-700">${shelter.capacity_available} spots left</span>
          </div>
          <h4 class="font-bold text-slate-900 text-sm">${shelter.name}</h4>
          <div class="w-full bg-slate-200 rounded-full h-1.5 mt-2">
            <div class="${isOpen ? 'bg-blue-600' : 'bg-slate-400'} h-1.5 rounded-full" style="width: ${pct}%"></div>
          </div>
          <p class="text-xs text-slate-700 mt-1">Occupancy: ${shelter.capacity_used} / ${shelter.capacity_total}</p>
        </div>
      `;
      marker.bindPopup(popupContent);

      if (onSelectShelter) {
        marker.on('click', () => onSelectShelter(shelter));
      }

      group.addLayer(marker);
    });
  }, [shelters, onSelectShelter, selectedShelterId]);

  // Update User Home / Current Location Marker
  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layersRef.current.user;
    if (!map || !group) return;

    group.clearLayers();

    if (userLocation && userLocation.lat != null && userLocation.lng != null) {
      const userIcon = L.divIcon({
        className: 'user-location-pin',
        html: `
          <div class="relative flex items-center justify-center">
            <div class="w-4 h-4 rounded-full bg-blue-600 border-2 border-white shadow-md"></div>
            <div class="absolute w-8 h-8 rounded-full bg-blue-400 opacity-40 animate-ping"></div>
          </div>
        `,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      });

      const marker = L.marker([userLocation.lat, userLocation.lng], { icon: userIcon });
      marker.bindPopup('<div class="p-1 text-xs font-bold text-slate-800">Your Live GPS Location</div>');
      group.addLayer(marker);
    }
  }, [userLocation]);

  return <div ref={mapContainerRef} className={className} />;
}
