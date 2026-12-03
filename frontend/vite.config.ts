/// <reference types="vitest" />
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // BACKEND_URL (not VITE_-prefixed: it never reaches the browser) picks the proxy target.
  const env = loadEnv(mode, __dirname, '');
  const backend = (env.BACKEND_URL || 'http://localhost:8000').replace(/\/$/, '');

  return {
    plugins: [react()],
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
      // Node's fetch needs absolute URLs; MSW handlers match any origin.
      env: { VITE_ENABLE_MOCKS: 'false', VITE_API_URL: 'http://localhost:3000/api/v1' },
    },
  };
});
