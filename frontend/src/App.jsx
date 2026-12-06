import React from 'react';
import { AuthProvider, useAuth } from './shared/AuthContext';
import SlidingAuthPortal from './shared/SlidingAuthPortal';
import CitizenDashboard from './citizen/CitizenDashboard';
import AdminDashboard from './officials/AdminDashboard';

function AppContent() {
  const { isAuthenticated, isCitizen, isAdmin, logout } = useAuth();

  // Unauthenticated users land on SlidingAuthPortal (or public CitizenDashboard mode inside it)
  if (!isAuthenticated) {
    return <SlidingAuthPortal />;
  }

  // OTP-Verified Citizens route to CitizenDashboard
  if (isCitizen) {
    return <CitizenDashboard />;
  }

  // Authorized Administrators (ADM-*) route directly to AdminDashboard
  if (isAdmin) {
    return <AdminDashboard />;
  }

  return (
    <div className="flex items-center justify-center h-screen bg-slate-900 text-white">
      <div className="p-6 text-center space-y-3">
        <p className="text-sm">Unrecognized session role.</p>
        <button
          type="button"
          onClick={logout}
          className="px-4 py-2 bg-blue-600 rounded-xl text-xs font-bold"
        >
          Sign Out
        </button>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
