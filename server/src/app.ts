// Builds the Express app: shared middleware, routes and error handling.
// index.ts puts it on a port; the tests hand it straight to Supertest, which is
// why createApp() only builds the app and never starts listening or connects to
// anything itself.
// Critical rule: order matters. Express tries handlers from top to bottom, so body
// parsing comes before the routes and the error handler comes last.
import cors from 'cors';
import express, { type ErrorRequestHandler, type Express } from 'express';

import { config } from './config.js';
import { isInvalidValue, isMissingUser, sendError } from './lib/errors.js';
import { serveClient } from './lib/serveClient.js';
import { QueueFullError } from './lib/turnQueue.js';
import { securityHeaders } from './middleware/securityHeaders.js';
import { askRouter } from './routes/ask.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { matchesRouter } from './routes/matches.js';
import { predictionsRouter } from './routes/predictions.js';
import { pushRouter } from './routes/push.js';

// Our largest real request is a chat message or a question, so 16 KB is generous
// and stops anyone tying up the server with a huge body.
const MAX_BODY_SIZE = '16kb';

const BUSY_RETRY_SECONDS = 5;

// Where Vite serves the client during development.
const DEV_CLIENT_ORIGIN = 'http://localhost:5173';

// The JSON parser marks its own errors with a 4xx status: 400 for broken JSON, 413
// for a body over the limit. Those are the sender's mistake, not a server fault.
function getClientErrorStatus(err: unknown): number | undefined {
  if (!(err instanceof Error) || !('status' in err)) return undefined;
  if (typeof err.status !== 'number') return undefined;
  return err.status >= 400 && err.status < 500 ? err.status : undefined;
}

// Express recognises an error handler by its four parameters, so `_next` has to be
// listed even though we do not call it.
const handleError: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  const clientErrorStatus = isInvalidValue(err) ? 400 : getClientErrorStatus(err);
  if (clientErrorStatus) {
    sendError(res, clientErrorStatus, 'BAD_REQUEST', 'The request could not be read.');
    return;
  }
  // 401 makes the app forget the old login and ask for a new one.
  if (isMissingUser(err)) {
    sendError(res, 401, 'ACCOUNT_GONE', 'This account no longer exists. Please log in again.');
    return;
  }
  if (err instanceof QueueFullError) {
    res.set('Retry-After', String(BUSY_RETRY_SECONDS));
    sendError(res, 503, 'TOO_BUSY', 'Too many people at once. Please try again in a moment.');
    return;
  }

  // The full error goes to our logs; the fan only sees a safe sentence. The request
  // body is left out of the log because it can contain a password.
  console.error(`${req.method} ${req.path} failed:`, err);
  sendError(res, 500, 'INTERNAL_ERROR', 'Something went wrong on our side. Please try again.');
};

/** Returns the finished app. It has no port and no background work of its own. */
export function createApp(): Express {
  const app = express();

  // Do not advertise which framework we run.
  app.disable('x-powered-by');

  // Hosts put one proxy in front of us, which writes the address of the fan into a header. In
  // production we read it from there, or all fans would seem to come from the same address. We
  // trust exactly one proxy: whatever a client adds to that header itself is ignored.
  if (config.isProduction) app.set('trust proxy', 1);

  app.use(securityHeaders);

  // In production the client and the API share one address, so no other site needs
  // access and cross-origin headers stay off. In development the client runs on
  // Vite's port, which the browser treats as a different site.
  app.use(cors({ origin: config.isProduction ? false : DEV_CLIENT_ORIGIN }));
  app.use(express.json({ limit: MAX_BODY_SIZE }));

  // Hosting platforms call this to see whether the process is up. It does not touch
  // the database, so a slow query cannot get a healthy server restarted.
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/matches', predictionsRouter);
  app.use('/api/matches', chatRouter);
  app.use('/api/matches', askRouter);
  app.use('/api/push', pushRouter);

  // Any other /api address gets a JSON 404 instead of Express's default HTML page.
  app.use('/api', (_req, res) => {
    sendError(res, 404, 'NOT_FOUND', 'This API route does not exist.');
  });

  // Everything that is not /api is the web app.
  serveClient(app);

  app.use(handleError);
  return app;
}
