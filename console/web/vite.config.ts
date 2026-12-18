import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

// Vite safety rule (phase-3 plan §17): the dev server never binds beyond localhost — no `server.host` here and no
// `--host` in any script; production never runs Vite (the Console serves dist/ through Fastify, P13), and Playwright
// runs against that built app, not this dev server.
export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    // `pnpm dev` next to a local Console (`steward-console serve`, default 127.0.0.1:7430)
    proxy: { '/api': 'http://127.0.0.1:7430', '/v1': 'http://127.0.0.1:7430' },
  },
  build: {
    outDir: 'dist',
    // CSP `default-src 'self'` (P12): no data: URLs for assets
    assetsInlineLimit: 0,
  },
});
