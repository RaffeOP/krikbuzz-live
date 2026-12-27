// Limits how fast one fan can post in one match: 5 messages in any 10 seconds.
// routes/chat.ts asks here before doing anything expensive with a message.
//
// It is a sliding window: we remember when a fan's recent messages were sent and count
// those from the last 10 seconds. A counter that resets every 10 seconds would let a fan
// send 5 messages just before the reset and 5 more right after it.
// Critical rule: Redis keeps the list so that all servers share one count, but chat must
// also work without it. If Redis fails, this server counts in its own memory.
import { randomUUID } from 'node:crypto';

import type { Redis } from 'ioredis';

const MAX_MESSAGES = 5;
const WINDOW_MS = 10_000;

export interface RateLimitResult {
  isAllowed: boolean;
  // How long until the next message would be accepted. 0 when this one was.
  retryAfterMs: number;
}

// The list is a Redis sorted set: one entry per message, sorted by the time it was sent.
//   ZREMRANGEBYSCORE  drops the entries that are older than 10 seconds
//   ZCARD             counts what is left
//   ZADD              adds this message, but only if there was still room
// Refused messages are not added, so a fan who keeps tapping "send" is not locked out for
// longer. PEXPIRE lets Redis delete the list once the fan has been quiet for 10 seconds.
//
// The steps run as one script because Redis finishes a script before it does anything
// else. As separate commands, two messages sent together could both count 4 and both pass.
// Returns nothing if the message is allowed, otherwise the time of the oldest message.
const SLIDING_WINDOW_SCRIPT = `
  local now, window, limit = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
  redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, now - window)
  if redis.call('ZCARD', KEYS[1]) >= limit then
    return redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2]
  end
  redis.call('ZADD', KEYS[1], now, ARGV[4])
  redis.call('PEXPIRE', KEYS[1], window)
  return false
`;

function refuseUntilSlotIsFree(oldestSentAt: number, now: number): RateLimitResult {
  // A slot opens up when the oldest message slides out of the window.
  return { isAllowed: false, retryAfterMs: Math.max(1, oldestSentAt + WINDOW_MS - now) };
}

async function checkInRedis(redis: Redis, key: string, now: number): Promise<RateLimitResult> {
  // Entries in a set must be unique. The random id keeps two messages from the same
  // millisecond apart.
  const oldestSentAt = await redis.eval(
    SLIDING_WINDOW_SCRIPT,
    1,
    key,
    now,
    WINDOW_MS,
    MAX_MESSAGES,
    `${now}:${randomUUID()}`,
  );
  if (oldestSentAt === null) return { isAllowed: true, retryAfterMs: 0 };
  return refuseUntilSlotIsFree(Number(oldestSentAt), now);
}

const sentTimesInMemory = new Map<string, number[]>();

function checkInMemory(key: string, now: number): RateLimitResult {
  // Same steps as the script. Cleaning up every fan and not just this one keeps the Map
  // down to people who wrote in the last 10 seconds, so it cannot grow forever.
  for (const [fanKey, sentTimes] of sentTimesInMemory) {
    const recent = sentTimes.filter((sentAt) => sentAt > now - WINDOW_MS);
    if (recent.length > 0) sentTimesInMemory.set(fanKey, recent);
    else sentTimesInMemory.delete(fanKey);
  }

  const sentTimes = sentTimesInMemory.get(key) ?? [];
  const [oldestSentAt] = sentTimes;
  if (oldestSentAt !== undefined && sentTimes.length >= MAX_MESSAGES) {
    return refuseUntilSlotIsFree(oldestSentAt, now);
  }
  sentTimesInMemory.set(key, [...sentTimes, now]);
  return { isAllowed: true, retryAfterMs: 0 };
}

/**
 * Checks and counts one message. Call it once for every message a fan tries to send. Pass
 * `undefined` for `redis` when the server runs without it. Never throws.
 */
export async function takeChatSlot(
  redis: Redis | undefined,
  matchId: string,
  userId: string,
): Promise<RateLimitResult> {
  const key = `ratelimit:chat:${matchId}:${userId}`;
  const now = Date.now();
  if (!redis) return checkInMemory(key, now);

  try {
    return await checkInRedis(redis, key, now);
  } catch (err) {
    // Only the message: the error object of ioredis also contains the whole command.
    const problem = err instanceof Error ? err.message : String(err);
    console.warn('Redis rate limit failed, counting in memory:', problem);
    return checkInMemory(key, now);
  }
}
