'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, loadTokens, saveTokens } from './api';

export type Role = 'policyholder' | 'agent' | 'underwriter' | 'claims_officer' | 'finance_officer' | 'administrator';
export interface Me { id: string; email: string; fullName: string; role: Role; permissions: string[] }
interface Ctx { me: Me | null; loading: boolean; login(email: string, password: string): Promise<void>; logout(): Promise<void> }
const AuthCtx = createContext<Ctx>({ me: null, loading: true, login: async () => {}, logout: async () => {} });
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    if (!loadTokens()) { setMe(null); setLoading(false); return; }
    try { setMe((await api<Me>('/auth/me')).data); } catch { saveTokens(null); setMe(null); }
    setLoading(false);
  }, []);
  useEffect(() => { void loadMe(); }, [loadMe]);

  const login = async (email: string, password: string) => {
    const r = await api<{ accessToken: string; refreshToken: string }>('/auth/login', { method: 'POST', body: { email, password }, auth: false });
    saveTokens({ accessToken: r.data.accessToken, refreshToken: r.data.refreshToken });
    await loadMe();
  };
  const logout = async () => { try { await api('/auth/logout', { method: 'POST' }); } catch { /* already invalid */ } saveTokens(null); setMe(null); };
  return <AuthCtx.Provider value={{ me, loading, login, logout }}>{children}</AuthCtx.Provider>;
}
