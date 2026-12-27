// Builds the web app and runs its development server.
// In development the page comes from Vite on port 5173, while the API and the WebSocket run on
// port 3000. The proxy below passes those requests on, so the app can always use its own
// address, exactly as in production where Express serves everything from one port.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const API_SERVER = 'http://localhost:3000';
const DIST = fileURLToPath(new URL('./dist', import.meta.url));

/**
 * Writes a fingerprint of the finished build into the service worker. The browser only installs
 * a new service worker if the file itself has changed. So with this, any change to the app also
 * updates what is stored for offline use, and an unchanged build updates nothing.
 */
function stampServiceWorker(): Plugin {
  return {
    name: 'stamp-service-worker',
    apply: 'build',
    closeBundle() {
      const hash = createHash('sha256');
      const files = readdirSync(DIST, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .sort();
      for (const file of files) hash.update(readFileSync(file));

      const serviceWorker = join(DIST, 'sw.js');
      const source = readFileSync(serviceWorker, 'utf8');
      writeFileSync(serviceWorker, source.replace('__BUILD_ID__', hash.digest('hex').slice(0, 12)));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), stampServiceWorker()],
  server: {
    port: 5173,
    proxy: {
      '/api': API_SERVER,
      '/ws': { target: API_SERVER, ws: true },
    },
  },
});
