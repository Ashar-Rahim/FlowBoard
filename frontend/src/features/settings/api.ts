/** Personal settings: profile, account, security, notifications, connections, feeds, import. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { User, UserPreferences } from '@/api/types';
import { useAuthStore } from '@/stores/auth';

export const settingsKeys = {
  all: ['settings'] as const,
  twoFactor: () => [...settingsKeys.all, '2fa'] as const,
  sessions: () => [...settingsKeys.all, 'sessions'] as const,
  connections: () => [...settingsKeys.all, 'connections'] as const,
  notifications: () => [...settingsKeys.all, 'notifications'] as const,
  calendar: () => [...settingsKeys.all, 'calendar'] as const,
};

export interface Session {
  id: string;
  user_agent: string;
  ip: string | null;
  created_at: string;
  last_seen_at: string;
  current: boolean;
}
export interface Connection {
  provider: 'google' | 'github' | string;
  uid: string;
  email: string;
  connected_at: string;
}
export interface Preference {
  type: string;
  label: string;
  in_app: boolean;
  email: boolean;
  digest: boolean;
}
export type Channel = 'in_app' | 'email' | 'digest';
export interface CalendarFeed {
  token: string;
  board_url_template: string;
}
export type Preferences = UserPreferences;

const setUser = (user: User) => {
  const s = useAuthStore.getState();
  if (s.accessToken) s.setSession(s.accessToken, user);
};

// ---------------------------------------------------------------- profile

export function useUpdateProfile() {
  return useMutation({
    mutationFn: (patch: Partial<Pick<User, 'full_name' | 'username' | 'timezone'>> & { preferences?: Preferences }) => api.patch<User>('/auth/me/', patch),
    onSuccess: setUser,
  });
}

export function useAvatar() {
  const upload = useMutation({
    mutationFn: (file: Blob) => {
      const form = new FormData();
      form.append('avatar', file, file instanceof File ? file.name : 'avatar.jpg');
      return api.post<User>('/auth/me/avatar/', form);
    },
    onSuccess: setUser,
  });
  const remove = useMutation({ mutationFn: () => api.delete<User>('/auth/me/avatar/'), onSuccess: setUser });
  return { upload, remove };
}

// ---------------------------------------------------------------- account

export function useChangePassword() {
  return useMutation({
    mutationFn: (body: { current_password: string; new_password: string }) => api.post<{ access: string }>('/auth/password/change/', body),
    // Every other device is signed out; this one gets a fresh token.
    onSuccess: ({ access }) => {
      const user = useAuthStore.getState().user;
      if (user) useAuthStore.getState().setSession(access, user);
    },
  });
}

export function useChangeEmail() {
  return useMutation({
    mutationFn: (body: { email: string; password: string }) => api.post<User>('/auth/email/change/', body),
    onSuccess: setUser,
  });
}

// --------------------------------------------------------------- security

export function useTwoFactorStatus() {
  return useQuery({ queryKey: settingsKeys.twoFactor(), queryFn: () => api.get<{ enabled: boolean; backup_codes_left: number }>('/auth/2fa/') });
}

export function useTwoFactor() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: settingsKeys.twoFactor() });
  const setup = useMutation({ mutationFn: () => api.post<{ secret: string; otpauth_url: string }>('/auth/2fa/setup/') });
  const enable = useMutation({
    mutationFn: (code: string) => api.post<{ user: User; backup_codes: string[] }>('/auth/2fa/enable/', { code }),
    onSuccess: ({ user }) => {
      setUser(user);
      void refresh();
    },
  });
  const disable = useMutation({
    mutationFn: (body: { password: string; code: string }) => api.post<User>('/auth/2fa/disable/', body),
    onSuccess: (user) => {
      setUser(user);
      void refresh();
    },
  });
  const regenerate = useMutation({
    mutationFn: (code: string) => api.post<{ codes: string[]; remaining: number }>('/auth/2fa/backup-codes/', { code }),
    onSuccess: refresh,
  });
  return { setup, enable, disable, regenerate };
}

export function useSessions() {
  return useQuery({ queryKey: settingsKeys.sessions(), queryFn: () => api.get<Session[]>('/auth/sessions/') });
}

export function useSessionActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: settingsKeys.sessions() });
  const revoke = useMutation({ mutationFn: (id: string) => api.delete(`/auth/sessions/${id}/`), onSuccess: refresh });
  const revokeOthers = useMutation({ mutationFn: () => api.post<{ revoked: number }>('/auth/sessions/revoke-others/'), onSuccess: refresh });
  return { revoke, revokeOthers };
}

// ---------------------------------------------------------- notifications

export function useNotificationPreferences() {
  return useQuery({ queryKey: settingsKeys.notifications(), queryFn: () => api.get<Preference[]>('/notification-preferences/') });
}

export function useSetNotificationPreference() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ type, channel, value }: { type: string; channel: Channel; value: boolean }) => api.patch<Preference[]>('/notification-preferences/', { [type]: { [channel]: value } }),
    // Flip the box at once; roll back if the server says no.
    onMutate: async ({ type, channel, value }) => {
      await qc.cancelQueries({ queryKey: settingsKeys.notifications() });
      const prev = qc.getQueryData<Preference[]>(settingsKeys.notifications());
      qc.setQueryData<Preference[]>(settingsKeys.notifications(), (old) => old?.map((p) => (p.type === type ? { ...p, [channel]: value } : p)));
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(settingsKeys.notifications(), ctx.prev),
    onSuccess: (data) => Array.isArray(data) && qc.setQueryData(settingsKeys.notifications(), data),
  });
}

// ------------------------------------------------------------ connections

export function useConnections() {
  return useQuery({ queryKey: settingsKeys.connections(), queryFn: () => api.get<Connection[]>('/auth/connections/') });
}

export function useUnlink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) => api.delete(`/auth/connections/${provider}/`),
    onSuccess: () => qc.invalidateQueries({ queryKey: settingsKeys.connections() }),
  });
}

// --------------------------------------------------------------- calendar

export function useCalendarFeed() {
  return useQuery({ queryKey: settingsKeys.calendar(), queryFn: () => api.get<CalendarFeed>('/me/calendar-feed/') });
}

export function useRotateCalendarFeed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<CalendarFeed>('/me/calendar-feed/rotate/'),
    onSuccess: (feed) => qc.setQueryData(settingsKeys.calendar(), feed),
  });
}
