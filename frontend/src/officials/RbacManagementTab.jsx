import React, { useState, useEffect, useCallback } from 'react';
import {
  BellOff,
  BellRing,
  MapPin,
  RefreshCw,
  Search,
  Shield,
  Users,
} from 'lucide-react';
import { useAuth } from '../shared/AuthContext';

export default function RbacManagementTab() {
  const { token, user: currentAdmin } = useAuth();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL'); // 'ALL' | 'ADMIN' | 'CITIZEN'

  const fetchUsers = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const res = await fetch('/api/v1/admin/users', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setUsers(data);
      }
    } catch (err) {
      console.warn('Failed to fetch users directory:', err);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const filteredUsers = users.filter((u) => {
    const matchesRole = roleFilter === 'ALL' || u.role === roleFilter;
    const query = searchTerm.toLowerCase();
    const matchesSearch =
      (u.official_id && u.official_id.toLowerCase().includes(query)) ||
      (u.contact && u.contact.toLowerCase().includes(query));
    return matchesRole && matchesSearch;
  });

  const adminCount = users.filter((u) => u.role === 'ADMIN').length;
  const citizenSubscribersCount = users.filter(
    (u) => u.role === 'CITIZEN' && u.subscribed_alerts
  ).length;

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto w-full space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-900 tracking-tight flex items-center gap-2">
            <Users className="w-6 h-6 text-blue-600" />
            <span>Admins &amp; Citizen Alert Subscribers</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {adminCount} Administrator{adminCount === 1 ? '' : 's'} &bull;{' '}
            {citizenSubscribersCount} OTP-verified Citizen alert subscriber
            {citizenSubscribersCount === 1 ? '' : 's'}
          </p>
        </div>

        <button
          type="button"
          onClick={fetchUsers}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-colors self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Directory</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by Admin Badge ID (e.g. ADM-1001) or Citizen phone/email..."
            className="w-full pl-9 pr-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex gap-1.5 bg-slate-100 p-1 rounded-xl text-xs font-bold self-start">
          {[
            { id: 'ALL', label: 'All Accounts' },
            { id: 'ADMIN', label: 'Admins' },
            { id: 'CITIZEN', label: 'Citizen Subscribers' },
          ].map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setRoleFilter(r.id)}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                roleFilter === r.id
                  ? 'bg-white text-blue-600 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* Directory Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-sans">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider font-bold">
              <tr>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Badge / Contact</th>
                <th className="py-3 px-4">Alert Subscription</th>
                <th className="py-3 px-4">Approx. Location (SRID 4326)</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Registered</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-800">
              {filteredUsers.map((u) => {
                const isSelf = currentAdmin && currentAdmin.id === u.id;
                const hasLocation = u.home_lat != null && u.home_lng != null;

                return (
                  <tr key={u.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3.5 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold tracking-wide uppercase ${
                          u.role === 'ADMIN'
                            ? 'bg-purple-100 text-purple-800'
                            : 'bg-blue-100 text-blue-800'
                        }`}
                      >
                        {u.role === 'ADMIN' ? (
                          <Shield className="w-3 h-3" />
                        ) : (
                          <Users className="w-3 h-3" />
                        )}
                        {u.role}
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-mono font-bold text-slate-900">
                        {u.official_id ? `${u.official_id} • ${u.contact}` : u.contact}
                        {isSelf && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px] font-sans">
                            You
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      {u.role === 'CITIZEN' ? (
                        u.subscribed_alerts ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold uppercase">
                            <BellRing className="w-3 h-3" />
                            Subscribed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-bold uppercase">
                            <BellOff className="w-3 h-3" />
                            Opted Out
                          </span>
                        )
                      ) : (
                        <span className="text-[11px] text-slate-400">Command Console</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4">
                      {hasLocation ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-mono text-[11px] font-semibold">
                          <MapPin className="w-3 h-3 text-blue-600" />
                          {Number(u.home_lat).toFixed(3)}, {Number(u.home_lng).toFixed(3)}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">No Location Pin</span>
                      )}
                    </td>

                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded font-bold text-[10px] tracking-wider uppercase ${
                          u.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {u.status}
                      </span>
                    </td>

                    <td className="py-3.5 px-4 text-slate-500 font-mono text-[11px]">
                      {new Date(u.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                );
              })}

              {filteredUsers.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-400 text-xs">
                    No matching accounts found in directory.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
