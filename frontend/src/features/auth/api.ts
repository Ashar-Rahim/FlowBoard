import { useMutation } from '@tanstack/react-query';
import { api, refreshAccessToken } from '@/api/client';
import type { LoginResponse, OAuthStart, User } from '@/api/types';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

export type OAuthProvider = 'google' | 'github';

/** Store the session from any response that signed the user in. */
function signedIn(res: LoginResponse) {
  if ('access' in res && res.access) useAuthStore.getState().setSession(res.access, res.user);
  return res;
}

export const authApi = {
  login: (body: { email: string; password: string }) =>
    api.post<LoginResponse>('/auth/login/', body, { auth: false }).then(signedIn),
  login2fa: (body: { challenge_token: string; code: string }) =>
    api.post<LoginResponse>('/auth/login/2fa/', body, { auth: false }).then(signedIn),
  demo: () => api.post<LoginResponse>('/auth/login/demo/', undefined, { auth: false }).then(signedIn),
  register: (body: { full_name: string; email: string; password: string; timezone?: string }) =>
    api.post<LoginResponse>('/auth/register/', body, { auth: false }).then(signedIn),
  forgotPassword: (email: string) => api.post<{ detail: string }>('/auth/password/forgot/', { email }, { auth: false }),
  resetPassword: (body: { uid: string; token: string; new_password: string }) =>
    api.post<{ detail: string }>('/auth/password/reset/', body, { auth: false }),
  verifyEmail: (token: string) => api.post<User>('/auth/verify-email/', { token }, { auth: false }),
  resendVerification: () => api.post<{ detail: string }>('/auth/verify-email/resend/'),
  oauthStart: (provider: OAuthProvider) => api.get<OAuthStart>(`/auth/oauth/${provider}/`, { auth: false }),
  oauthComplete: (provider: OAuthProvider, code: string) =>
    api.post<LoginResponse>(`/auth/oauth/${provider}/`, { code }, { auth: false }).then(signedIn),
  me: () => api.get<User>('/auth/me/'),
  logout: () => api.post<void>('/auth/logout/', undefined, { auth: false }),
};

// ------------------------------------------------------------------ bootstrap

let bootstrapping: Promise<void> | null = null;

/**
 * On page load the access token is gone (it was only in memory), so try the
 * refresh cookie once. Resolves when the auth status is known. Idempotent.
 */
export function bootstrapSession(): Promise<void> {
  const store = useAuthStore.getState();
  if (store.status !== 'unknown') return Promise.resolve();
  bootstrapping ??= (async () => {
    const token = await refreshAccessToken();
    if (!token) {
      useAuthStore.getState().clear();
      return;
    }
    try {
      const user = await authApi.me();
      useAuthStore.getState().setSession(token, user);
    } catch {
      useAuthStore.getState().clear();
    }
  })().finally(() => {
    bootstrapping = null;
  });
  return bootstrapping;
}

// ---------------------------------------------------------------------- OAuth

const OAUTH_STATE_KEY = 'flowboard-oauth';

export type OAuthIntent = 'login' | 'link';

/**
 * Redirect to the provider. The state, the page to return to and the intent survive the
 * round trip: `login` signs in, `link` connects the account to the signed-in user.
 */
export async function startOAuth(provider: OAuthProvider, next: string, intent: OAuthIntent = 'login') {
  const { authorization_url, state } = await authApi.oauthStart(provider);
  sessionStorage.setItem(OAUTH_STATE_KEY, JSON.stringify({ provider, state, next, intent }));
  window.location.assign(authorization_url);
}

/** Read and forget the saved OAuth round-trip state. */
export function takeOAuthState(): { provider: OAuthProvider; state: string; next: string; intent?: OAuthIntent } | null {
  const raw = sessionStorage.getItem(OAUTH_STATE_KEY);
  sessionStorage.removeItem(OAUTH_STATE_KEY);
  try {
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function useLogout() {
  return useMutation({
    mutationFn: authApi.logout,
    meta: { silent: true },
    // Sign out locally even if the server call fails (offline, already expired).
    onSettled: () => {
      useAuthStore.getState().clear();
      // Recent boards and the last workspace belong to this user, not the next one on this browser.
      useUiStore.setState({ recent: [], currentWorkspaceId: null, expandedCollections: {} });
      window.location.assign('/login');
    },
  });
}
