/// <reference types="vitest" />
import { rmSync } from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { visualizer } from 'rollup-plugin-visualizer';
import { defineConfig, loadEnv } from 'vite';
import { cspPlugin } from './scripts/csp-plugin';

export default defineConfig(({ mode }) => {
  // BACKEND_URL (not VITE_-prefixed: it never reaches the browser) picks the proxy target.
  const env = loadEnv(mode, __dirname, '');
  const backend = (env.BACKEND_URL || 'http://localhost:8000').replace(/\/$/, '');

  return {
    // ANALYZE=1 npm run build writes dist/stats.html (treemap of every chunk, gzip sizes).
    plugins: [
      react(),
      cspPlugin(env),
      {
        // Start fetching the Latin Inter file with the HTML instead of after the CSS.
        name: 'preload-inter',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler(_html, ctx) {
            const font = Object.keys(ctx.bundle ?? {}).find((f) => /inter-latin-wght-normal-.*\.woff2$/.test(f));
            return font ? [{ tag: 'link', attrs: { rel: 'preload', href: `/${font}`, as: 'font', type: 'font/woff2', crossorigin: '' }, injectTo: 'head' }] : [];
          },
        },
      },
      // public/mockServiceWorker.js is only for mock mode; keep it out of real builds.
      {
        name: 'drop-msw-worker',
        apply: 'build',
        closeBundle() {
          if (env.VITE_ENABLE_MOCKS !== 'true') rmSync(path.resolve(__dirname, 'dist/mockServiceWorker.js'), { force: true });
        },
      },
      ...(process.env.ANALYZE ? [visualizer({ filename: 'dist/stats.html', gzipSize: true, template: 'treemap' })] : []),
    ],
    resolve: {
      alias: { '@': path.resolve(__dirname, 'src') },
    },
    // Scan every source file for dependencies at startup, not only what index.html reaches.
    // Otherwise a lazy chunk (card editor, views) discovers new deps mid-session, Vite
    // re-bundles them, and the open page fails to import the stale ones (504).
    optimizeDeps: {
      entries: ['index.html', 'src/**/*.{ts,tsx}', '!src/**/*.test.{ts,tsx}', '!src/test/**', '!src/mocks/server.ts'],
    },
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': { target: backend, changeOrigin: true },
        '/ws': { target: backend.replace(/^http/, 'ws'), ws: true, changeOrigin: true },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
      // Playwright owns e2e/.
      include: ['src/**/*.test.{ts,tsx}'],
      // Node's fetch needs absolute URLs; MSW handlers match any origin.
      env: { VITE_ENABLE_MOCKS: 'false', VITE_API_URL: 'http://localhost:3000/api/v1' },
    },
  };
});
