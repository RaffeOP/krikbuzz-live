// Counts how often somebody did something lately, and says when it was too often.
// routes/auth.ts uses it against guessing passwords, and middleware/limitPerIp.ts against scripts
// that would use up our Gemini quota or fill the database. The chat has its own limit in
// chatRateLimit.ts, because that one is part of the API contract and shared through Redis.
// Critical rule: this list lives in memory, so it must not grow forever. Expired entries are
// thrown away once a minute, and a restart simply starts from zero.
const CLEAN_UP_MS = 60_000;

interface Attempts {
  count: number;
  resetsAt: number;
}

/** Allows `max` attempts per key within `windowMs`. The window begins with the first attempt. */
export function createAttemptLimit(max: number, windowMs: number) {
  const attemptsByKey = new Map<string, Attempts>();
  let nextCleanUpAt = 0;

  function findCurrent(key: string): Attempts | undefined {
    const now = Date.now();
    if (now >= nextCleanUpAt) {
      for (const [oldKey, { resetsAt }] of attemptsByKey) {
        if (resetsAt <= now) attemptsByKey.delete(oldKey);
      }
      nextCleanUpAt = now + CLEAN_UP_MS;
    }
    const attempts = attemptsByKey.get(key);
    return attempts && attempts.resetsAt > now ? attempts : undefined;
  }

  return {
    /** Milliseconds until this key may try again. 0 means it may try now. */
    getWaitMs(key: string): number {
      const attempts = findCurrent(key);
      return attempts && attempts.count >= max ? attempts.resetsAt - Date.now() : 0;
    },
    add(key: string): void {
      const attempts = findCurrent(key) ?? { count: 0, resetsAt: Date.now() + windowMs };
      attempts.count += 1;
      attemptsByKey.set(key, attempts);
    },
    clear(key: string): void {
      attemptsByKey.delete(key);
    },
  };
}
