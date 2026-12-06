import React, { useState, useEffect, useCallback } from 'react';
import {
  BellRing,
  Clock,
  Lock,
  RefreshCw,
  ScrollText,
  Search,
  Shield,
  Users,
} from 'lucide-react';
import { useAuth } from '../shared/AuthContext';
import { useLiveSocket } from '../shared/useLiveSocket';

const COLOR_BADGE = {
  RED: 'bg-red-600 text-white',
  ORANGE: 'bg-orange-500 text-white',
  YELLOW: 'bg-amber-500 text-slate-950',
  GREEN: 'bg-emerald-600 text-white',
};

export default function AuditLogTab() {
  const { token } = useAuth();
  const { subscribe } = useLiveSocket();

  const [dispatches, setDispatches] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const [mapRes, logsRes] = await Promise.all([
        fetch('/api/v1/map/state'),
        fetch('/api/v1/admin/audit-logs?limit=100', {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      if (mapRes.ok) {
        const mapData = await mapRes.json();
        setDispatches(mapData.recent_alerts || []);
      }
      if (logsRes.ok) {
        const logsData = await logsRes.json();
        setLogs(logsData);
      }
    } catch (err) {
      console.warn('Failed to fetch dispatches and audit logs:', err);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Listen for live dispatched alerts
  useEffect(() => {
    const unsub = subscribe('ZONE_ALERT_DISPATCHED', (dispatch) => {
      setDispatches((prev) => {
        if (prev.some((d) => String(d.id) === String(dispatch.id))) return prev;
        return [dispatch, ...prev];
      });
      fetchData();
    });
    return unsub;
  }, [subscribe, fetchData]);

  const query = search.toLowerCase();

  const filteredDispatches = dispatches.filter(
    (d) =>
      (d.zone_name && d.zone_name.toLowerCase().includes(query)) ||
      (d.zone_color && d.zone_color.toLowerCase().includes(query)) ||
      (d.message_template && d.message_template.toLowerCase().includes(query))
  );

  const filteredLogs = logs.filter(
    (log) =>
      log.action.toLowerCase().includes(query) ||
      log.target_id.toLowerCase().includes(query) ||
      log.actor_role.toLowerCase().includes(query) ||
      (log.actor_id && log.actor_id.toLowerCase().includes(query))
  );

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto w-full space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <ScrollText className="w-6 h-6 text-blue-600" />
            <span>Alert Dispatch History &amp; Compliance Audit Trail</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Complete history of broadcast zone warnings and tamper-proof PostgreSQL audit records.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchData}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Records</span>
        </button>
      </div>

      {/* Global Filter Input */}
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter by zone name, color (RED/ORANGE/YELLOW), message, or audit action..."
          className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      {/* ==================================================================== */}
      {/* 1. ZONE ALERT DISPATCHES HISTORY */}
      {/* ==================================================================== */}
      <section className="space-y-3">
        <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider flex items-center gap-2">
          <BellRing className="w-4 h-4 text-red-600" />
          <span>Zone Alert Dispatches ({filteredDispatches.length})</span>
        </h3>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-sans">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-bold">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Zone Name</th>
                  <th className="py-3 px-4">Color</th>
                  <th className="py-3 px-4">Automated Message Sent</th>
                  <th className="py-3 px-4 text-right">Recipients</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {filteredDispatches.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-mono text-slate-500 text-[11px] whitespace-nowrap">
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 text-slate-400" />
                        {new Date(d.dispatched_at).toLocaleString()}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-bold text-slate-900">
                      {d.zone_name || d.zone_id}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                          COLOR_BADGE[d.zone_color] || COLOR_BADGE.GREEN
                        }`}
                      >
                        {d.zone_color}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-700 max-w-md">
                      {d.message_template}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-blue-700 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {d.recipients_count}
                      </span>
                    </td>
                  </tr>
                ))}

                {filteredDispatches.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                      No zone alert dispatches recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* ==================================================================== */}
      {/* 2. IMMUTABLE AUDIT LOGS TABLE */}
      {/* ==================================================================== */}
      <section className="space-y-3">
        <div className="p-3 bg-slate-100 rounded-2xl border border-slate-200 flex items-center justify-between text-xs text-slate-700">
          <div className="flex items-center gap-2 font-medium">
            <Lock className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>
              PostgreSQL Trigger Guard: UPDATE and DELETE operations on <code>audit_logs</code> are unconditionally rejected.
            </span>
          </div>
          <span className="text-[10px] font-mono font-bold bg-white px-2 py-0.5 rounded shadow-sm">
            SRID 4326
          </span>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-sans">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-bold">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor Role</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Target ID</th>
                  <th className="py-3 px-4">Actor ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
                {filteredLogs.map((log) => {
                  const isAlert = log.action.includes('ALERT') || log.action.includes('OVERRIDE');

                  return (
                    <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 font-mono text-slate-500 text-[11px] whitespace-nowrap">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {new Date(log.timestamp).toLocaleString()}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-purple-100 text-purple-800">
                          <Shield className="w-2.5 h-2.5" />
                          {log.actor_role}
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`font-mono font-bold text-[11px] px-2 py-0.5 rounded ${
                            isAlert ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-800'
                          }`}
                        >
                          {log.action}
                        </span>
                      </td>

                      <td className="py-3 px-4 font-mono text-slate-700 text-xs truncate max-w-xs">
                        {log.target_id}
                      </td>

                      <td className="py-3 px-4 font-mono text-slate-400 text-[10px] truncate max-w-[140px]">
                        {log.actor_id || 'System'}
                      </td>
                    </tr>
                  );
                })}

                {filteredLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400 text-xs">
                      No audit records matching filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
