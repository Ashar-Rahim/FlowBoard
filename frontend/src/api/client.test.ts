import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { useAuthStore } from '@/stores/auth';
import { api } from './client';
import { ApiError } from './errors';

const API = 'http://localhost:3000/api/v1';

describe('api client', () => {
  it('normalises the backend error envelope into ApiError', async () => {
    server.use(
      http.post(`${API}/things/`, () =>
        HttpResponse.json(
          { error: { code: 'validation_error', message: 'Invalid input.', fields: { title: ['Required.'], meta: { color: ['Bad colour.'] } } } },
          { status: 400 },
        ),
      ),
    );
    const error = (await api.post('/things/', {}).catch((e: unknown) => e)) as ApiError;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, code: 'validation_error', message: 'Invalid input.' });
    expect(error.field('title')).toBe('Required.');
    expect(error.field('meta.color')).toBe('Bad colour.');
  });

  it('keeps the current object of a 409 version conflict', async () => {
    server.use(
      http.patch(`${API}/cards/1/`, () =>
        HttpResponse.json({ error: { code: 'version_conflict', message: 'Changed.', fields: {}, current: { id: '1', version: 7 } } }, { status: 409 }),
      ),
    );
    const error = (await api.patch('/cards/1/', { version: 6 }).catch((e: unknown) => e)) as ApiError;
    expect(error.current).toEqual({ id: '1', version: 7 });
  });

  it('sends X-Client-Request-Id on mutations only', async () => {
    const seen: Record<string, string | null> = {};
    server.use(
      http.get(`${API}/echo/`, ({ request }) => {
        seen.get = request.headers.get('x-client-request-id');
        return HttpResponse.json({});
      }),
      http.post(`${API}/echo/`, ({ request }) => {
        seen.post = request.headers.get('x-client-request-id');
        return HttpResponse.json({});
      }),
    );
    await api.get('/echo/');
    await api.post('/echo/', {}, { requestId: 'my-id' });
    expect(seen.get).toBeNull();
    expect(seen.post).toBe('my-id');

    await api.post('/echo/', {});
    expect(seen.post).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refreshes once for a burst of 401s, then retries each request', async () => {
    useAuthStore.setState({ status: 'authenticated', accessToken: 'expired', user: null });
    let refreshes = 0;
    server.use(
      http.post(`${API}/auth/refresh/`, async () => {
        refreshes += 1;
        await new Promise((r) => setTimeout(r, 20));
        return HttpResponse.json({ access: 'fresh' });
      }),
      http.get(`${API}/protected/:n/`, ({ request, params }) =>
        request.headers.get('authorization') === 'Bearer fresh'
          ? HttpResponse.json({ n: params.n })
          : HttpResponse.json({ error: { code: 'not_authenticated', message: 'Expired.', fields: {} } }, { status: 401 }),
      ),
    );

    const results = await Promise.all([1, 2, 3].map((n) => api.get<{ n: string }>(`/protected/${n}/`)));
    expect(results.map((r) => r.n)).toEqual(['1', '2', '3']);
    expect(refreshes).toBe(1);
    expect(useAuthStore.getState().accessToken).toBe('fresh');
  });

  it('signs out when the refresh fails', async () => {
    useAuthStore.setState({ status: 'authenticated', accessToken: 'expired', user: null });
    server.use(
      http.post(`${API}/auth/refresh/`, () => HttpResponse.json({ error: { code: 'not_authenticated', message: 'No.', fields: {} } }, { status: 401 })),
      http.get(`${API}/protected/`, () => HttpResponse.json({ error: { code: 'not_authenticated', message: 'Expired.', fields: {} } }, { status: 401 })),
    );
    await expect(api.get('/protected/')).rejects.toMatchObject({ status: 401 });
    expect(useAuthStore.getState().status).toBe('anonymous');
  });

  it('does not try to refresh when a login itself is rejected', async () => {
    let refreshed = false;
    server.use(
      http.post(`${API}/auth/refresh/`, () => {
        refreshed = true;
        return HttpResponse.json({ access: 'x' });
      }),
    );
    await expect(api.post('/auth/login/', { email: 'demo@flowboard.local', password: 'nope' }, { auth: false })).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
    expect(refreshed).toBe(false);
  });

  it('turns network failures into a network_error ApiError', async () => {
    server.use(http.get(`${API}/down/`, () => HttpResponse.error()));
    await expect(api.get('/down/')).rejects.toMatchObject({ status: 0, code: 'network_error' });
  });
});
