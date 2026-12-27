// Serves the built web app from the same address as the API.
// app.ts calls it after the API routes. In development nothing has been built, so it does
// nothing and Vite serves the app instead.
// Critical rule: index.html and sw.js must never be cached by the browser. They name the
// current files, and a stale copy would keep a fan on an old version after a deploy.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express, { type Express } from 'express';

// The same relative path works from server/src/lib and from server/dist/lib.
const CLIENT_DIST = fileURLToPath(new URL('../../../client/dist', import.meta.url));
const INDEX_HTML = path.join(CLIENT_DIST, 'index.html');

/**
 * Adds the files of the web app and a fallback that opens the app for any page address. Does
 * nothing if there is no build.
 */
export function serveClient(app: Express): void {
  if (!existsSync(INDEX_HTML)) return;

  app.use(
    express.static(CLIENT_DIST, {
      setHeaders(res, filePath) {
        // Vite puts a fingerprint of the content into each file name under assets/. A changed
        // file gets a new name, so these can be kept for a year.
        const isFingerprinted = filePath.includes(`${path.sep}assets${path.sep}`);
        res.set(
          'Cache-Control',
          isFingerprinted ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    }),
  );

  // Any other page address opens the app. A missing file such as /assets/old.js has an
  // extension and should stay a 404, not turn into a page of HTML.
  app.get(/^[^.]*$/, (_req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(INDEX_HTML);
  });
}
