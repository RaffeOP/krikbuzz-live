// Signing up for wicket alerts. app.ts mounts this router at /api/push.
// push/wicketAlerts.ts sends the alerts to the devices stored here.
// Critical rule: an endpoint is an address our server will later send requests to. We only
// accept addresses of the real push services. Otherwise anyone could register an internal
// address and use our server to reach it.
import { Router } from 'express';
import { z } from 'zod';

import { config } from '../config.js';
import { pool } from '../db/pool.js';
import { sendError, sendValidationError } from '../lib/errors.js';
import { limitPerIp } from '../middleware/limitPerIp.js';

// Chrome and Edge on Android, Firefox, Safari, and Edge on Windows.
const PUSH_SERVICES = [
  'fcm.googleapis.com',
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
];

function isPushServiceUrl(endpoint: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const { protocol, hostname } = new URL(endpoint);
  // The dot matters: "evil-push.apple.com.example.org" must not pass.
  return (
    protocol === 'https:' &&
    PUSH_SERVICES.some((service) => hostname === service || hostname.endsWith(`.${service}`))
  );
}

// The shape a browser produces with JSON.stringify(subscription).
const subscriptionSchema = z.object({
  endpoint: z.string().max(2048).refine(isPushServiceUrl, 'Not a known push service'),
  keys: z.object({
    p256dh: z.string().min(1).max(256),
    auth: z.string().min(1).max(256),
  }),
});

// The app does this once an hour. Without a limit, a script could fill the table with addresses.
const MAX_SUBSCRIPTIONS_PER_MINUTE = 30;

export const pushRouter = Router();

/**
 * GET /api/push/vapid-key -> 200 { publicKey }
 * The browser needs our public key to subscribe. 404 means this server has no push keys, and
 * the app then shows its own notifications while it is open.
 */
pushRouter.get('/vapid-key', (_req, res) => {
  if (!config.vapidPublicKey) {
    return sendError(res, 404, 'PUSH_NOT_AVAILABLE', 'Push alerts are not set up on this server.');
  }
  res.json({ publicKey: config.vapidPublicKey });
});

/**
 * POST /api/push/subscribe { endpoint, keys } -> 201 { subscribed: true }
 * Works without a login, because alerts belong to a device and not to an account. The app
 * calls it again each time it is opened, which restarts the hours during which this device
 * gets alerts. 400 if the subscription is malformed.
 */
pushRouter.post('/subscribe', limitPerIp(MAX_SUBSCRIPTIONS_PER_MINUTE), async (req, res) => {
  const body = subscriptionSchema.safeParse(req.body);
  if (!body.success) return sendValidationError(res, body.error);

  const { endpoint, keys } = body.data;
  await pool.query(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth)
     VALUES ($1, $2, $3)
     ON CONFLICT (endpoint)
     DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, created_at = now()`,
    [endpoint, keys.p256dh, keys.auth],
  );
  res.status(201).json({ subscribed: true });
});
