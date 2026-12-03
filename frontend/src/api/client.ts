import { useAuthStore } from '@/stores/auth';
import { ApiError, toApiError } from './errors';

/** API root. Dev uses the Vite proxy (`/api/v1`); a separate API host sets VITE_API_URL. */
export const API_URL = (import.meta.env.VITE_API_URL || '/api/v1').replace(/\/$/, '');

type Query = Record<string, string | number | boolean | null | undefined | (string | number)[]>;

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Send the access token and refresh it once on 401 (default true). */
  auth?: boolean;
  /**
   * Sent as X-Client-Request-Id on mutations. The realtime event the request causes
   * echoes it, so an optimistic update can recognise its own change. Generated if omitted.
   */
  requestId?: string;
  /** Return `{blob, filename}` instead of parsing the body (file downloads). */
  blob?: boolean;
}

export interface Download {
  blob: Blob;
  filename: string | null;
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function newRequestId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Fallback for non-secure contexts (plain http on a LAN IP).
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function buildUrl(path: string, query?: Query): string {
  const url = /^https?:/.test(path) ? path : `${API_URL}${path.startsWith('/') ? '' : '/'}${path}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach((item) => params.append(k, String(item)));
    else params.append(k, String(v));
  }
  const qs = params.toString();
  return qs ? `${url}${url.includes('?') ? '&' : '?'}${qs}` : url;
}

async function parseBody(res: Response): Promise<unknown> {
  if (res.status === 204 || res.status === 205) return undefined;
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('json')) {
    try {
      return await res.json();
    } catch {
      return undefined;
    }
  }
  const text = await res.text();
  return text || undefined;
}

// --------------------------------------------------------------- token refresh

let refreshing: Promise<string | null> | null = null;

/**
 * Exchange the refresh cookie for a new access token. Single-flight: while one
 * refresh is running, every caller awaits the same promise, so a burst of 401s
 * causes exactly one POST /auth/refresh/ (the backend rotates the cookie, so a
 * second concurrent refresh would fail and sign the user out).
 */
export function refreshAccessToken(): Promise<string | null> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(buildUrl('/auth/refresh/'), {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const { access } = (await res.json()) as { access: string };
      useAuthStore.getState().setAccessToken(access);
      return access;
    } catch {
      return null;
    } finally {
      // Let the next expiry start a fresh refresh.
      setTimeout(() => (refreshing = null), 0);
    }
  })();
  return refreshing;
}

/** Endpoints where a 401 means "wrong credentials", not "token expired". */
const NO_REFRESH = /^\/auth\/(login|register|refresh|logout|password|verify-email|oauth)/;

// --------------------------------------------------------------------- request

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const { query, body, signal, auth = true } = opts;
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;

  const send = (token: string | null) => {
    const headers: Record<string, string> = { Accept: 'application/json', ...opts.headers };
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    if (auth && token) headers.Authorization = `Bearer ${token}`;
    if (MUTATING.has(method)) headers['X-Client-Request-Id'] = opts.requestId ?? newRequestId();
    return fetch(buildUrl(path, query), {
      method,
      headers,
      signal,
      // The refresh cookie is scoped to /api/v1/auth/; only those calls need it cross-origin.
      credentials: path.startsWith('/auth/') ? 'include' : 'same-origin',
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
  };

  let res: Response;
  try {
    res = await send(auth ? useAuthStore.getState().accessToken : null);
    if (res.status === 401 && auth && !NO_REFRESH.test(path)) {
      const token = await refreshAccessToken();
      if (!token) {
        useAuthStore.getState().clear();
        throw toApiError(401, await parseBody(res));
      }
      res = await send(token);
      if (res.status === 401) useAuthStore.getState().clear();
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError({
      status: 0,
      code: 'network_error',
      message: 'Can’t reach the server. Check your connection and try again.',
    });
  }

  if (opts.blob && res.ok) {
    const disposition = res.headers.get('content-disposition') ?? '';
    const filename = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1] ?? null;
    return { blob: await res.blob(), filename: filename && decodeURIComponent(filename) } satisfies Download as T;
  }
  const data = await parseBody(res);
  if (!res.ok) throw toApiError(res.status, data);
  return data as T;
}

type BodyOpts = Omit<RequestOptions, 'body'>;

export const api = {
  get: <T>(path: string, opts?: Omit<RequestOptions, 'body'>) => request<T>('GET', path, opts),
  post: <T>(path: string, body?: unknown, opts?: BodyOpts) => request<T>('POST', path, { ...opts, body }),
  patch: <T>(path: string, body?: unknown, opts?: BodyOpts) => request<T>('PATCH', path, { ...opts, body }),
  put: <T>(path: string, body?: unknown, opts?: BodyOpts) => request<T>('PUT', path, { ...opts, body }),
  delete: <T = void>(path: string, opts?: RequestOptions) => request<T>('DELETE', path, opts),
  /** GET a file with the usual auth and save it in the browser. */
  download: async (path: string, opts: Omit<RequestOptions, 'body' | 'blob'> & { fallbackName: string }) => {
    const { blob, filename } = await request<Download>('GET', path, { ...opts, blob: true });
    saveBlob(blob, filename ?? opts.fallbackName);
  },
};

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name, rel: 'noopener' });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
