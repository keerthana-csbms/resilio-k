import React, { useState, useEffect, useCallback } from 'react';
import { Camera, CheckCircle2, MapPin, RefreshCw, X } from 'lucide-react';
import { useAuth } from '../shared/AuthContext';

const STATUS_STYLE = {
  PENDING: 'bg-amber-100 text-amber-800',
  VERIFIED: 'bg-emerald-100 text-emerald-800',
  REJECTED: 'bg-red-100 text-red-800',
  RESOLVED: 'bg-slate-200 text-slate-700',
};

function ReportCard({ report, token, onStatusChange }) {
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoError, setPhotoError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let objectUrl = '';
    let cancelled = false;
    fetch(report.photo_url, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error('photo'))))
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPhotoUrl(objectUrl);
      })
      .catch(() => !cancelled && setPhotoError(true));
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [report.photo_url, token]);

  const setStatus = async (status) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/reports/${report.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ status }),
      });
      if (res.ok) onStatusChange(report.id, status);
    } finally {
      setBusy(false);
    }
  };

  const mapsUrl = `https://www.openstreetmap.org/?mlat=${report.latitude}&mlon=${report.longitude}#map=17/${report.latitude}/${report.longitude}`;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="aspect-video bg-slate-100 flex items-center justify-center">
        {photoUrl ? (
          <img src={photoUrl} alt={report.category} className="w-full h-full object-cover" />
        ) : (
          <span className="text-xs text-slate-500">{photoError ? 'Photo unavailable' : 'Loading photo...'}</span>
        )}
      </div>
      <div className="p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-black text-slate-900 text-sm">{report.category}</h3>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${STATUS_STYLE[report.status] || STATUS_STYLE.PENDING}`}>
            {report.status}
          </span>
        </div>
        {report.description && <p className="text-xs text-slate-700">{report.description}</p>}
        <p className="text-[11px] text-slate-500">
          {new Date(report.created_at).toLocaleString()} · {report.reporter}
        </p>
        <a href={mapsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 hover:underline">
          <MapPin className="w-3 h-3" />
          {report.latitude.toFixed(5)}, {report.longitude.toFixed(5)} (±{Math.round(report.accuracy_m)} m)
        </a>
        <div className="flex gap-2 pt-1">
          <button type="button" disabled={busy || report.status === 'VERIFIED'} onClick={() => setStatus('VERIFIED')}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold disabled:opacity-40">
            <CheckCircle2 className="w-3.5 h-3.5" /> Verify
          </button>
          <button type="button" disabled={busy || report.status === 'REJECTED'} onClick={() => setStatus('REJECTED')}
            className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-red-600 text-white text-[11px] font-bold disabled:opacity-40">
            <X className="w-3.5 h-3.5" /> Reject
          </button>
          <button type="button" disabled={busy || report.status === 'RESOLVED'} onClick={() => setStatus('RESOLVED')}
            className="flex-1 px-2 py-1.5 rounded-lg bg-slate-700 text-white text-[11px] font-bold disabled:opacity-40">
            Resolve
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ReportsTab() {
  const { token } = useAuth();
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/v1/reports?limit=100', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) throw new Error(`Could not load reports (HTTP ${res.status}).`);
      setReports(await res.json());
    } catch (err) {
      setError(err.message || 'Could not load reports.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  const handleStatusChange = (id, status) =>
    setReports((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <Camera className="w-5 h-5 text-blue-600" />
          <h2 className="font-black text-slate-900">Citizen Incident Reports</h2>
          <span className="text-xs text-slate-500">({reports.length})</span>
        </div>
        <button type="button" onClick={load} disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 disabled:opacity-60">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>
      {error && <p className="mb-3 text-xs font-semibold text-red-700">{error}</p>}
      {!loading && !error && reports.length === 0 && (
        <p className="text-sm text-slate-500">No reports yet. Photos citizens submit will appear here.</p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {reports.map((r) => (
          <ReportCard key={r.id} report={r} token={token} onStatusChange={handleStatusChange} />
        ))}
      </div>
    </div>
  );
}
