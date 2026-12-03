import { create } from 'zustand';
import type { User } from '@/api/types';

/**
 * Who is signed in. The access token lives only in memory (never localStorage);
 * the refresh token is an httpOnly cookie the browser sends to /auth/refresh/.
 *
 * status:
 *   unknown        – app just loaded; we haven't tried the refresh cookie yet
 *   authenticated  – user + accessToken are set
 *   anonymous      – no valid session
 */
export type AuthStatus = 'unknown' | 'authenticated' | 'anonymous';

interface AuthState {
  status: AuthStatus;
  user: User | null;
  accessToken: string | null;
  setSession: (accessToken: string, user: User) => void;
  setAccessToken: (accessToken: string) => void;
  setUser: (user: User) => void;
  clear: () => void;
}

export const useAuthStore = create<AuthState>()((set) => ({
  status: 'unknown',
  user: null,
  accessToken: null,
  setSession: (accessToken, user) => set({ status: 'authenticated', accessToken, user }),
  setAccessToken: (accessToken) => set({ accessToken }),
  setUser: (user) => set({ user }),
  clear: () => set({ status: 'anonymous', user: null, accessToken: null }),
}));

export const getAccessToken = () => useAuthStore.getState().accessToken;
