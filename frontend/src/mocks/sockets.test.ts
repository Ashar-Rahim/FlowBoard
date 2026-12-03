import { describe, expect, it } from 'vitest';
import { browserHandlers } from './handlers';

// The mocked sockets must match in a real browser. Chrome turns a `*` host into `%2A`
// (try `new URL('ws://*/x')`), so host-wildcard patterns work under Node but never in `dev:mock`.
describe('mock socket handlers', () => {
  const sockets = browserHandlers.filter((h) => (h as { kind?: string }).kind === 'websocket') as unknown as {
    url: string;
    test: (url: URL, ctx: { baseUrl?: string }) => boolean;
  }[];

  it('has the board and user sockets', () => {
    expect(sockets.length).toBe(2);
  });

  it.each(['ws://localhost:5173/ws/me/', 'wss://app.example.com/ws/boards/b0ard-1/'])('matches %s', (url) => {
    expect(sockets.some((h) => h.test(new URL(url), { baseUrl: 'http://localhost:5173/b/x' }))).toBe(true);
  });

  it('uses no host wildcard a browser would encode', () => {
    for (const h of sockets) expect(String(h.url)).not.toMatch(/:\/\/\*/);
  });
});
