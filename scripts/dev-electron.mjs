// Cross-platform dev launcher: starts the Vite dev server (unless one is already
// given via KEYSTEAD_DEV_URL), then runs Electron pointed at it.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
const electronPath = require('electron'); // resolves to the Electron binary path

let server = null;
let url = process.env.KEYSTEAD_DEV_URL;
if (!url) {
  process.env.KEYSTEAD_APP_ONLY = '1'; // Electron shows the app, not the landing page
  server = await createServer();
  await server.listen();
  server.printUrls();
  url = server.resolvedUrls?.local?.[0] ?? `http://localhost:${server.config.server.port}`;
}

const child = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, KEYSTEAD_DEV_URL: url },
});

const stop = async (code) => {
  if (server) await server.close();
  process.exit(code ?? 0);
};
child.on('exit', (code) => stop(code));
process.on('SIGINT', () => child.kill());
process.on('SIGTERM', () => child.kill());
