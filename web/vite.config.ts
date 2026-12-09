import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// `npm run dev` talks to a running gateway (ITC_DEV_GATEWAY, e.g. https://server.tail193139.ts.net:8443)
const gateway = process.env.ITC_DEV_GATEWAY;

/**
 * The "classic" pages (admin tools, terminal, DB console, domain wizard) still ship their own stylesheet.
 * Scope it under `.lg` so it can live next to the new console CSS (which is scoped under `.cx`)
 * without either one leaking into the other.
 */
const LEGACY = /[\\/]src[\\/](styles|project|panels)\.css$/;
const scopeLegacy: Plugin = {
  name: 'itc-scope-legacy-css',
  enforce: 'pre',
  config: () => ({
    css: {
      postcss: {
        plugins: [{
          postcssPlugin: 'itc-scope-legacy',
          Once(root: any) {
            const file: string = root.source?.input?.file ?? '';
            if (!LEGACY.test(file)) return;
            root.walkRules((r: any) => {
              if (r.parent?.type === 'atrule' && /keyframes$/.test(r.parent.name)) return;
              r.selectors = r.selectors.map((raw: string) => {
                const s = raw.trim();
                if (s === ':root') return '.lg';
                if (/^(html\s*,\s*body\s*,\s*#root|html\s*,\s*body|html|body|#root)$/.test(s)) return '.lg';
                if (s === '*') return '.lg *';
                if (/^\[data-theme/.test(s)) return '.lg' + s;
                if (/^html\b/.test(s)) return '.lg' + s.slice(4);
                if (/^body\b/.test(s)) return '.lg' + s.slice(4);
                return '.lg ' + s;
              });
            });
          },
        }],
      },
    },
  }),
};

export default defineConfig({
  plugins: [react(), scopeLegacy],
  build: { outDir: 'dist', assetsDir: 'assets', sourcemap: false, chunkSizeWarningLimit: 900 },
  server: gateway
    ? { proxy: { '/api': { target: gateway, changeOrigin: true, secure: false, ws: true }, '/auth': { target: gateway, changeOrigin: true, secure: false } } }
    : undefined,
});
