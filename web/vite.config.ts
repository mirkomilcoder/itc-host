import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` talks to a running gateway (ITC_DEV_GATEWAY, e.g. https://server.tail193139.ts.net:8443)
const gateway = process.env.ITC_DEV_GATEWAY;

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', assetsDir: 'assets', sourcemap: false, chunkSizeWarningLimit: 900 },
  server: gateway
    ? { proxy: { '/api': { target: gateway, changeOrigin: true, secure: false, ws: true }, '/auth': { target: gateway, changeOrigin: true, secure: false } } }
    : undefined,
});
