import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    // Preview runs behind a proxied host; allow the sandbox preview domains.
    allowedHosts: true,
    // Preview + direct browser use both hit n8n directly; n8n sends
    // Access-Control-Allow-Origin for every origin (verified 2026-11-01).
    proxy: {
      // Optional same-origin fallback if a deployment sits behind a restrictive proxy.
      '/api/coverage': {
        target: 'https://n8n.mytst.cloud',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api\/coverage/, '/webhook/mytst-coverage'),
      },
    },
  },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1500 },
});
