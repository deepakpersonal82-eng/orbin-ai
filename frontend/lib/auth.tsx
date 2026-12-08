'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, decodeToken, onTokensChange, tokens, type TokenPair } from './api';
import { PLATFORM_ROLES, type Me } from './types';

type AuthContextValue = {
  /** True once tokens have been read from storage on the client. */
  ready: boolean;
  signedIn: boolean;
  user: Me | undefined;
  userLoading: boolean;
  role: string | undefined;
  permissions: string[];
  isPlatform: boolean;
  can: (...required: string[]) => boolean;
  signIn: (pair: TokenPair) => void;
  signOut: (opts?: { everywhere?: boolean }) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function subscribe(fn: () => void) {
  return onTokensChange(fn);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const accessToken = useSyncExternalStore(subscribe, tokens.access, () => null);
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const claims = useMemo(() => decodeToken(accessToken), [accessToken]);
  const signedIn = Boolean(accessToken);

  const me = useQuery({
    queryKey: ['auth', 'me', claims?.sub, claims?.tenantId],
    queryFn: () => api<Me>('/auth/me'),
    enabled: signedIn,
    staleTime: 60_000,
    retry: false,
  });

  // The access token carries permissions; /auth/me is authoritative once loaded.
  const permissions = useMemo(() => me.data?.permissions ?? claims?.permissions ?? [], [me.data, claims]);
  const role = me.data?.role ?? claims?.role;

  const isPlatform = Boolean(role && PLATFORM_ROLES.includes(role));

  // Permissions gate tenant endpoints. A platform operator's token has the platform-api audience, so the
  // backend rejects it on every tenant endpoint with 401 — and a 401 makes the client refresh, which drops
  // the MFA claim and locks the platform console again. So platform operators never "can" a tenant action.
  const can = useCallback(
    (...required: string[]) => required.length === 0 || (!isPlatform && required.every((p) => permissions.includes(p))),
    [permissions, isPlatform],
  );

  const signIn = useCallback(
    (pair: TokenPair) => {
      queryClient.clear();
      tokens.save(pair);
    },
    [queryClient],
  );

  const signOut = useCallback(
    async (opts?: { everywhere?: boolean }) => {
      const refreshToken = tokens.refresh();
      try {
        if (opts?.everywhere) await api('/auth/logout-all', { method: 'POST' });
        else if (refreshToken) await api('/auth/logout', { method: 'POST', body: { refreshToken }, auth: false });
      } catch {
        // Signing out locally must always succeed even if the API is unreachable.
      }
      tokens.clear();
      queryClient.clear();
    },
    [queryClient],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      ready,
      signedIn,
      user: me.data,
      userLoading: me.isLoading,
      role,
      permissions,
      isPlatform,
      can,
      signIn,
      signOut,
    }),
    [ready, signedIn, me.data, me.isLoading, role, permissions, isPlatform, can, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Renders children only when the current user holds every listed permission. */
export function Can({ perm, children, fallback = null }: { perm: string | string[]; children: React.ReactNode; fallback?: React.ReactNode }) {
  const { can } = useAuth();
  const list = Array.isArray(perm) ? perm : [perm];
  return <>{can(...list) ? children : fallback}</>;
}
