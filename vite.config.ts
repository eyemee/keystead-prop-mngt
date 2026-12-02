import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const LANDING = resolve(__dirname, 'landing');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.css': 'text/css', '.js': 'text/javascript' };

/**
 * Dev server: the marketing landing page is served at "/" and the app at "/app/".
 * Set KEYSTEAD_APP_ONLY=1 (the Electron dev launcher does) to serve the app at "/" instead.
 */
function landingFirst(): Plugin {
  return {
    name: 'keystead-landing-first',
    apply: 'serve',
    configureServer(server) {
      if (process.env.KEYSTEAD_APP_ONLY) return;
      server.middlewares.use(async (req, res, next) => {
        const path = (req.url || '/').split('?')[0].split('#')[0];
        try {
          // the app
          if (path === '/app' ) { res.statusCode = 302; res.setHeader('Location', '/app/'); return res.end(); }
          if (path === '/app/' || path === '/app/index.html') {
            const html = await server.transformIndexHtml('/app/', readFileSync(resolve(__dirname, 'index.html'), 'utf-8'));
            res.setHeader('Content-Type', TYPES['.html']);
            return res.end(html);
          }
          // the landing page and its own files (e.g. /dashboard.png)
          if (path === '/' || path === '/index.html') {
            res.setHeader('Content-Type', TYPES['.html']);
            return res.end(readFileSync(join(LANDING, 'index.html')));
          }
          const file = normalize(join(LANDING, decodeURIComponent(path)));
          if (file.startsWith(LANDING) && existsSync(file) && statSync(file).isFile()) {
            res.setHeader('Content-Type', TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
            return res.end(readFileSync(file));
          }
        } catch (e) {
          return next(e);
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), landingFirst()],
  base: './',
  root: '.',
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 4000 },
  server: { port: 5173 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any);
