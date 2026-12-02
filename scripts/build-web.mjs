// Web build for hosting (e.g. Vercel): landing page at "/", the app at "/app/".
// The Windows build (`npm run build`) is unchanged and keeps the app at dist/index.html.
import { build } from 'vite';
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
await build({ base: '/app/', build: { outDir: 'dist/app', emptyOutDir: true } });
mkdirSync('dist', { recursive: true });
for (const f of readdirSync('landing')) cpSync(`landing/${f}`, `dist/${f}`, { recursive: true });
console.log('Web build ready: dist/ (landing) and dist/app/ (app)');
