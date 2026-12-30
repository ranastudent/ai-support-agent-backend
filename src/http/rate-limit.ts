import { HttpError } from './errors.js';

type Entry = { count: number; resetAt: number };

const MAX_KEYS = 10_000;

/**
 * Counts events per key in a fixed time window, in memory. That is enough for one
 * server instance. A restart clears the counters.
 */
export function createRateLimiter({ limit, windowMs }: { limit: number; windowMs: number }) {
  const entries = new Map<string, Entry>();

  function current(key: string): Entry | undefined {
    const entry = entries.get(key);
    if (entry && entry.resetAt <= Date.now()) {
      entries.delete(key);
      return undefined;
    }
    return entry;
  }

  function makeRoom() {
    for (const key of entries.keys()) current(key);
    // Still full of live entries: drop the oldest instead of growing without limit.
    const oldest = entries.keys().next();
    if (entries.size >= MAX_KEYS && !oldest.done) entries.delete(oldest.value);
  }

  return {
    /** Counts one event. Returns the seconds to wait when the key is over its limit. */
    hit(key: string): number | null {
      let entry = current(key);
      if (!entry) {
        if (entries.size >= MAX_KEYS) makeRoom();
        entry = { count: 0, resetAt: Date.now() + windowMs };
        entries.set(key, entry);
      }
      entry.count += 1;
      return entry.count > limit ? Math.ceil((entry.resetAt - Date.now()) / 1000) : null;
    },
    reset(key: string) {
      entries.delete(key);
    },
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;

/** Counts one event and refuses the request when the key is over its limit. */
export function enforceLimit(limiter: RateLimiter, key: string) {
  const retryAfterSeconds = limiter.hit(key);
  if (retryAfterSeconds !== null) {
    throw new HttpError(429, 'too_many_attempts', 'Too many attempts. Please try again later.', {
      retryAfterSeconds,
    });
  }
}
