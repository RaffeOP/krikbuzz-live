// Tells browsers what our pages may and may not do. app.ts runs it before everything else, so
// the headers are on every answer: the app, the API and error messages.
// Critical rule: only our own code may run. Even if someone managed to get a <script> into a chat
// message, the browser would refuse to run it, and could not send a stolen login anywhere either.
import type { RequestHandler } from 'express';

// The Google addresses are for the fonts. They are also in connect-src because the service worker
// fetches the fonts for offline use. ws:/wss: allows Safari to connect WebSockets cleanly.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self' ws: wss: https://fonts.googleapis.com https://fonts.gstatic.com",
  "object-src 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
].join('; ');

/** Sets the headers. API answers are also marked as not to be stored: some contain a login token. */
export const securityHeaders: RequestHandler = (req, res, next) => {
  res.set({
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    // The microphone is for "Ask the match". The app needs nothing else.
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=(), payment=()',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    // Browsers only obey this on https, so it does no harm on localhost.
    'Strict-Transport-Security': 'max-age=31536000',
  });
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
};
