// Stops one address from calling an open route again and again.
// Routes that cost us something and need no login put it first: "Ask the match" (Gemini calls),
// sign-up (password hashing) and push subscriptions (rows in the database).
// Critical rule: many real fans can share one address, for example in an office or a stadium.
// So the limits are far above what a person does and only stop scripts.
import type { RequestHandler } from 'express';

import { createAttemptLimit } from '../lib/attemptLimit.js';
import { sendTooMany } from '../lib/errors.js';

const ONE_MINUTE_MS = 60_000;

/** Lets `maxPerMinute` requests per address through and answers 429 to the rest. */
export function limitPerIp(maxPerMinute: number): RequestHandler {
  const limit = createAttemptLimit(maxPerMinute, ONE_MINUTE_MS);
  return (req, res, next) => {
    const address = req.ip ?? 'unknown';
    const waitMs = limit.getWaitMs(address);
    if (waitMs > 0) {
      sendTooMany(res, 'Too many requests. Please wait a moment and try again.', waitMs);
      return;
    }
    limit.add(address);
    next();
  };
}
