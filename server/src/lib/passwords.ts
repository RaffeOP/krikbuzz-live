// Turns passwords into hashes and checks them at login.
// The signup and login routes use it, and so does the database seed, so every
// account is hashed the same way.
// Critical rule: a plain password is never stored, logged or sent back. Only the
// bcrypt hash reaches the database, and a hash cannot be turned back.
import { randomUUID } from 'node:crypto';

import bcrypt from 'bcryptjs';

import { createTurnQueue } from './turnQueue.js';

// Each step up doubles the work per guess. 10 still makes guessing through a stolen
// database slow, while a rush of fans logging in before the first ball gets through
// about four times faster than at 12. The cost is saved inside every hash, so
// accounts hashed with a different cost keep working.
const BCRYPT_COST = 10;

// bcryptjs runs on the same thread that delivers live balls. It pauses about every
// 100 ms to let other work through, but fifty hashes started together would take
// their turns back to back and freeze the live feed for seconds. So we run one at a
// time: in a login rush some fans wait longer to get in, but nobody's score stops.
const MAX_WAITING_LOGINS = 200;
const runInTurn = createTurnQueue(MAX_WAITING_LOGINS);

/** Returns the hash to store. Rejects with QueueFullError if 200 others are already waiting. */
export function hashPassword(password: string): Promise<string> {
  return runInTurn(() => bcrypt.hash(password, BCRYPT_COST));
}

// A hash of a random value nobody knows, made once at startup. It stands in when
// the email does not exist (see verifyPassword).
const hashForUnknownUser = hashPassword(randomUUID());

/**
 * Checks a login password. Pass `undefined` as the hash when no account matched
 * the email.
 *
 * Returning early for an unknown email would answer much faster than a wrong
 * password does, and that difference would tell an attacker which emails have
 * accounts. Comparing against a stand-in hash makes both take the same time, and
 * the final check guarantees an unknown email can never log in.
 */
export async function verifyPassword(
  password: string,
  storedHash: string | undefined,
): Promise<boolean> {
  const hash = storedHash ?? (await hashForUnknownUser);
  const isMatch = await runInTurn(() => bcrypt.compare(password, hash));
  return isMatch && storedHash !== undefined;
}
