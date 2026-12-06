import React, { createContext, useContext, useState, useCallback } from 'react';

const AuthContext = createContext(null);

const STORAGE_KEYS = {
  TOKEN: 'resilio_token',
  USER: 'resilio_user',
  ROLE: 'resilio_role',
};

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() =>
    localStorage.getItem(STORAGE_KEYS.TOKEN)
  );

  const [user, setUser] = useState(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.USER);
      return stored ? JSON.parse(stored) : null;
    } catch {
      return null;
    }
  });

  const [role, setRole] = useState(() =>
    localStorage.getItem(STORAGE_KEYS.ROLE)
  );

  const [isPublicPortal, setIsPublicPortal] = useState(false);

  // ==========================================================================
  // CITIZEN AUTHENTICATION
  // Called only after the backend has successfully verified the citizen OTP.
  // ==========================================================================

  const loginAsCitizen = useCallback((accessToken, userData) => {
    if (!accessToken || !userData) {
      console.error('Invalid citizen authentication response.');
      return;
    }

    setToken(accessToken);
    setUser(userData);
    setRole('CITIZEN');
    setIsPublicPortal(false);

    localStorage.setItem(STORAGE_KEYS.TOKEN, accessToken);
    localStorage.setItem(
      STORAGE_KEYS.USER,
      JSON.stringify(userData)
    );
    localStorage.setItem(STORAGE_KEYS.ROLE, 'CITIZEN');
  }, []);

  // ==========================================================================
  // ADMIN AUTHENTICATION
  // Called only after the backend has successfully verified the admin OTP.
  // ==========================================================================

  const loginAsOfficial = useCallback(
    (accessToken, userRole, userData) => {
      if (!accessToken || !userData) {
        console.error('Invalid administrator authentication response.');
        return;
      }

      if (userRole !== 'ADMIN') {
        console.error(
          'Administrator authentication rejected: invalid role.'
        );
        return;
      }

      setToken(accessToken);
      setUser(userData);
      setRole('ADMIN');
      setIsPublicPortal(false);

      localStorage.setItem(STORAGE_KEYS.TOKEN, accessToken);
      localStorage.setItem(
        STORAGE_KEYS.USER,
        JSON.stringify(userData)
      );
      localStorage.setItem(STORAGE_KEYS.ROLE, 'ADMIN');
    },
    []
  );

  // ==========================================================================
  // PUBLIC READ-ONLY PORTAL
  // ==========================================================================

  const enterPublicPortal = useCallback(() => {
    setIsPublicPortal(true);
  }, []);

  const exitPublicPortal = useCallback(() => {
    setIsPublicPortal(false);
  }, []);

  // ==========================================================================
  // SIGN OUT
  // ==========================================================================

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setRole(null);
    setIsPublicPortal(false);

    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    localStorage.removeItem(STORAGE_KEYS.USER);
    localStorage.removeItem(STORAGE_KEYS.ROLE);
  }, []);

  const value = {
    token,
    user,
    role,

    isAuthenticated: Boolean(token),
    isAdmin: role === 'ADMIN',
    isCitizen: role === 'CITIZEN',

    isPublicPortal,

    enterPublicPortal,
    exitPublicPortal,

    loginAsCitizen,
    loginAsOfficial,

    logout,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }

  return context;
}
