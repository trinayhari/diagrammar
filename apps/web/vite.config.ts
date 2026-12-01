import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { ProxyOptions } from 'vite';
import { defineConfig } from 'vitest/config';

const API = process.env.DIAGRAMMAR_API ?? 'http://127.0.0.1:5178';

/** When `diagrammar serve` isn't running, answer 503 quietly; the editor then falls back to browser storage. */
const quietProxy: ProxyOptions = {
  target: API,
  changeOrigin: true,
  configure(proxy) {
    proxy.on('error', (_err, _req, res) => {
      if ('writeHead' in res && !res.headersSent) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'diagrammar serve is not running', hint: 'Start it with `npx diagrammar serve`, or keep editing in browser-only mode.' }));
      }
    });
  },
};

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Use core's sources directly so the editor never needs core built first (and picks up new exports at once).
    alias: { '@diagrammar/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': quietProxy,
      '/mcp': quietProxy,
    },
  },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
