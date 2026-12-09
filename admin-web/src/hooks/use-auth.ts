import { useState, useEffect, useCallback, createContext, useContext } from 'react';
import type { AdminUser, LoginRequest, TwoFactorRequest } from '@/types';
import api from '@/lib/api';

function mapToAdminUser(data: Record<string, unknown>): AdminUser {
  const firstName = (data.first_name ?? data.firstName ?? '') as string;
  const lastName = (data.last_name ?? data.lastName ?? '') as string;
  return {
    id: data.id as string,
    email: data.email as string,
    name: data.name as string ?? `${firstName} ${lastName}`.trim(),
    role: data.role as AdminUser['role'],
    twoFactorEnabled: (data.two_factor_enabled ?? data.twoFactorEnabled ?? false) as boolean,
  };
}

interface AuthContextValue {
  user: AdminUser | null;
  isLoading: boolean;
  login: (data: LoginRequest) => Promise<{ requiresTwoFactor: boolean; tempToken?: string }>;
  verifyTwoFactor: (data: TwoFactorRequest) => Promise<void>;
  logout: () => void;
  hasRole: (...roles: AdminUser['role'][]) => boolean;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuthProvider(): AuthContextValue {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      setIsLoading(false);
      return;
    }
    api
      .get('/me')
      .then((res) => setUser(mapToAdminUser(res.data)))
      .catch(() => {
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
      })
      .finally(() => setIsLoading(false));
  }, []);

  const login = useCallback(async (data: LoginRequest) => {
    const res = await api.post('/auth/login', data);
    if (res.data.requiresTwoFactor) {
      return { requiresTwoFactor: true, tempToken: res.data.tempToken ?? res.data.temp_token as string };
    }
    localStorage.setItem('access_token', res.data.access_token ?? res.data.accessToken);
    localStorage.setItem('refresh_token', res.data.refresh_token ?? res.data.refreshToken);
    const me = await api.get('/me');
    setUser(mapToAdminUser(me.data));
    return { requiresTwoFactor: false };
  }, []);

  const verifyTwoFactor = useCallback(async (data: TwoFactorRequest) => {
    const res = await api.post('/auth/2fa/verify', data);
    localStorage.setItem('access_token', res.data.access_token ?? res.data.accessToken);
    localStorage.setItem('refresh_token', res.data.refresh_token ?? res.data.refreshToken);
    const me = await api.get('/me');
    setUser(mapToAdminUser(me.data));
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    setUser(null);
  }, []);

  const hasRole = useCallback(
    (...roles: AdminUser['role'][]) => {
      if (!user) return false;
      return roles.includes(user.role);
    },
    [user],
  );

  return { user, isLoading, login, verifyTwoFactor, logout, hasRole };
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
