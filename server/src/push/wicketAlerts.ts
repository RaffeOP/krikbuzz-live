// Sends a push notification to phones and browsers when a wicket falls.
// announce.ts starts it in the background after a wicket; routes/push.ts stores the
// devices that asked for alerts.
//
// We never talk to a phone directly. Each browser vendor runs a push service and gives every
// device its own address (the "endpoint"). We post an encrypted message to that address, and
// the vendor delivers it, even when our page is closed.
// Critical rule: alerts must not become a nuisance. The demo match never ends and loses a
// wicket about every minute, so a device only gets alerts for a few hours after the fan last
// opened the app.
import { sendNotification, WebPushError } from 'web-push';

import { config } from '../config.js';
import type { BallRow } from '../cricket/matchStore.js';
import type { Scorecard } from '../cricket/scorecard.js';
import { pool } from '../db/pool.js';

const ALERT_HOURS = 3;

// If a phone is offline, the push service keeps the message this long and then drops it.
// News of a wicket is worth nothing ten minutes later.
const TIME_TO_LIVE_SECONDS = 60;
const SEND_TIMEOUT_MS = 5000;

// The push service answers with these when a device has unsubscribed or no longer exists.
const GONE_STATUS_CODES = [404, 410];

interface PushSubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

// VAPID is a key pair that proves the messages come from us. The browser gets the public key
// when it subscribes, and we sign every message with the private one.
const vapidDetails =
  config.vapidPublicKey && config.vapidPrivateKey
    ? {
        subject: config.vapidSubject,
        publicKey: config.vapidPublicKey,
        privateKey: config.vapidPrivateKey,
      }
    : undefined;

async function sendToDevice(device: PushSubscriptionRow, payload: string): Promise<void> {
  const { endpoint, p256dh, auth } = device;
  try {
    await sendNotification({ endpoint, keys: { p256dh, auth } }, payload, {
      ...(vapidDetails ? { vapidDetails } : {}),
      TTL: TIME_TO_LIVE_SECONDS,
      timeout: SEND_TIMEOUT_MS,
      urgency: 'high',
      // An alert that is still waiting to be delivered is replaced by the next one.
      topic: 'wicket',
    });
  } catch (err) {
    if (err instanceof WebPushError && GONE_STATUS_CODES.includes(err.statusCode)) {
      await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
      return;
    }
    // One phone that cannot be reached must not keep the others from getting their alert.
    console.warn('Wicket alert not delivered:', err instanceof Error ? err.message : err);
  }
}

/**
 * Tells every subscribed device about a wicket. Does nothing when no VAPID keys are set.
 * Takes as long as the slowest push service, so it must run in the background.
 */
export async function sendWicketAlerts(ball: BallRow, scorecard: Scorecard): Promise<void> {
  if (!vapidDetails) return;

  const { rows: devices } = await pool.query<PushSubscriptionRow>(
    `SELECT endpoint, p256dh, auth FROM push_subscriptions
     WHERE created_at > now() - $1 * interval '1 hour'`,
    [ALERT_HOURS],
  );
  const payload = JSON.stringify({
    title: `Wicket! ${ball.batsman} is out`,
    body: `${scorecard.runs}/${scorecard.wickets} after ${scorecard.overs} overs. Bowler: ${ball.bowler}.`,
  });
  await Promise.all(devices.map((device) => sendToDevice(device, payload)));
}
