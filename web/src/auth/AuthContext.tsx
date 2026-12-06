import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, refreshSession, setAccessToken, setSessionListener } from '../lib/api';
import type { PublicConfig, Role, User } from '../lib/types';

interface AuthState {
  user: User | null;
  ready: boolean;
  config: PublicConfig;
  login: (email: string, password: string) => Promise<User>;
  register: (body: { displayName: string; email: string; password: string; acceptPrivacyNotice: boolean; captchaToken?: string }) => Promise<User>;
  logout: () => Promise<void>;
  setUser: (u: User) => void;
}

const DEFAULT_CONFIG: PublicConfig = {
  captchaSiteKey: null,
  captchaProvider: null,
  disclaimerText:
    "This result is an automated assessment based on the URL's structure only. It is not a guarantee that a website is safe or legitimate.",
  privacyNoticeUrl: '/privacy',
  maxUrlLength: 2048,
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [config, setConfig] = useState<PublicConfig>(DEFAULT_CONFIG);

  useEffect(() => {
    setSessionListener((u) => setUserState(u));
    // App boot (§16): public config + silent refresh. A 401 means "guest", not an error.
    api
      .get<{ data: PublicConfig }>('/config/public')
      .then((r) => setConfig({ ...DEFAULT_CONFIG, ...r.data }))
      .catch(() => {});
    refreshSession().finally(() => setReady(true));
    return () => setSessionListener(null);
  }, []);

  const signedIn = useCallback((d: { user: User; accessToken: string }) => {
    setAccessToken(d.accessToken);
    setUserState(d.user);
    return d.user;
  }, []);

  const login = useCallback(
    async (email: string, password: string) => signedIn((await api.post<{ data: { user: User; accessToken: string } }>('/auth/login', { email, password })).data),
    [signedIn],
  );
  const register = useCallback(
    async (body: Parameters<AuthState['register']>[0]) =>
      signedIn((await api.post<{ data: { user: User; accessToken: string } }>('/auth/register', body)).data),
    [signedIn],
  );
  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setAccessToken(null);
      setUserState(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, ready, config, login, register, logout, setUser: setUserState }),
    [user, ready, config, login, register, logout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}

export const ADMIN_ROLES: Role[] = ['CONTENT_ADMIN', 'SECURITY_ADMIN', 'SUPER_ADMIN'];

/** Capabilities from the permission matrix (§3). The backend enforces these too. */
export function can(user: User | null) {
  const r = user?.role;
  const sup = r === 'SUPER_ADMIN';
  return {
    admin: !!r && ADMIN_ROLES.includes(r),
    content: r === 'CONTENT_ADMIN' || sup,
    security: r === 'SECURITY_ADMIN' || sup,
    stats: !!r && ADMIN_ROLES.includes(r),
    audit: r === 'SECURITY_ADMIN' || sup,
    users: sup,
    settings: sup,
  };
}
