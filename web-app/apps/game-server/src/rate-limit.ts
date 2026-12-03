// Request limits kept in memory (documentation/architecture/realtime-protocol.md, section 6). One process serves every
// spectator, so memory is enough; the limits reset when the server restarts, which is harmless.

export interface Limit {
  readonly count: number;
  readonly perMs: number;
}

export interface RateLimiter {
  /** Records one request. Returns 0 when it is allowed, otherwise how many milliseconds until the next one would be. */
  take(key: string, limit: Limit, now?: number): number;
  /** Forgets keys with nothing recent. Call now and then so the table does not grow for ever. */
  sweep(now?: number): void;
  readonly size: number;
}

export function createRateLimiter(): RateLimiter {
  // key -> the times of its recent requests, oldest first
  const recent = new Map<string, number[]>();
  let longestWindow = 0;
  return {
    take(key, limit, now = Date.now()) {
      longestWindow = Math.max(longestWindow, limit.perMs);
      let times = recent.get(key);
      if (!times) {
        times = [];
        recent.set(key, times);
      }
      const from = now - limit.perMs;
      while (times.length > 0 && (times[0] ?? 0) <= from) times.shift();
      if (times.length >= limit.count) return Math.max(1, (times[0] ?? now) + limit.perMs - now);
      times.push(now);
      return 0;
    },
    sweep(now = Date.now()) {
      for (const [key, times] of recent) {
        const last = times[times.length - 1];
        if (last === undefined || last <= now - longestWindow) recent.delete(key);
      }
    },
    get size() {
      return recent.size;
    },
  };
}
