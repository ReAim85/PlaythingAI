// Who is logged in. Loads the user with GET /api/auth/me when a saved token exists, and forgets them on any 401.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, onUnauthorized, setToken } from './api';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // 'loading' while the saved token is checked, 'error' when the server couldn't be reached for it.
  const [status, setStatus] = useState(() => (getToken() ? 'loading' : 'ready'));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!getToken()) return undefined;
    let cancelled = false;
    api('/api/auth/me')
      .then((data) => {
        if (cancelled) return;
        setUser(data.user);
        setStatus('ready');
      })
      .catch((err) => {
        if (!cancelled) setStatus(err.status === 401 ? 'ready' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  useEffect(
    () =>
      onUnauthorized(() => {
        setUser(null);
        setStatus('ready');
      }),
    [],
  );

  const retry = useCallback(() => {
    setStatus('loading');
    setAttempt((n) => n + 1);
  }, []);

  const startSession = useCallback((data) => {
    setToken(data.token);
    setUser(data.user);
    setStatus('ready');
    return data.user;
  }, []);

  const login = useCallback(
    (email, password) => api('/api/auth/login', { method: 'POST', body: { email, password } }).then(startSession),
    [startSession],
  );

  const signup = useCallback(
    ({ name, email, password }) =>
      api('/api/auth/signup', { method: 'POST', body: { name, email, password } }).then(startSession),
    [startSession],
  );

  // Forgets the session in this browser only (after a password reset or an account deletion).
  const clearSession = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  const logout = useCallback(async () => {
    try {
      if (getToken()) await api('/api/auth/logout', { method: 'POST' });
    } catch {
      // the local session is dropped below either way
    }
    clearSession();
  }, [clearSession]);

  const refreshUser = useCallback(async () => {
    const data = await api('/api/auth/me');
    setUser(data.user);
    return data.user;
  }, []);

  const value = useMemo(
    () => ({ user, status, login, signup, logout, refreshUser, setUser, clearSession, retry }),
    [user, status, login, signup, logout, refreshUser, clearSession, retry],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
