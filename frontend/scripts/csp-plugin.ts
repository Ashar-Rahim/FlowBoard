import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/**
 * Production builds get a Content-Security-Policy <meta> tag, so the policy ships with
 * the page on any static host (Vercel, Netlify, S3…). connect-src is computed from the
 * API and WebSocket origins the build points at; the inline theme script is allowed by
 * its hash. frame-ancestors can't be set from a meta tag: the host config sends
 * X-Frame-Options / CSP headers for that (vercel.json, netlify.toml).
 */
export function cspPlugin(env: Record<string, string>): Plugin {
  const origin = (url: string | undefined) => {
    if (!url || url.startsWith('/')) return null;
    try {
      return new URL(url).origin;
    } catch {
      return null;
    }
  };
  const api = origin(env.VITE_API_URL);
  const ws = origin(env.VITE_WS_URL) ?? (api ? api.replace(/^http/, 'ws') : null);
  const geocoder = origin(env.VITE_GEOCODER_URL || 'https://photon.komoot.io/api/');

  return {
    name: 'flowboard-csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        if (env.VITE_ENABLE_MOCKS === 'true') return html; // the MSW demo build needs its worker
        const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
          (m) => `'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`,
        );
        const connect = ["'self'", api, ws, geocoder].filter(Boolean);
        const policy = [
          "default-src 'self'",
          `script-src 'self' ${hashes.join(' ')}`.trim(),
          // Radix positions popovers with inline styles; Tailwind needs none at runtime.
          "style-src 'self' 'unsafe-inline'",
          // Avatars, attachments and covers come from object storage; map tiles from the tile server.
          "img-src 'self' data: blob: https:",
          "font-src 'self' data:",
          `connect-src ${connect.join(' ')}`,
          "worker-src 'self' blob:",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ');
        return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
      },
    },
  };
}
