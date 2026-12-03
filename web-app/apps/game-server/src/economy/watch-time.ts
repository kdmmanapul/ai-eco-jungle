/**
 * Watch time for the drip (canon section 6: 5 Seeds per 5 active minutes). The server checks who is active about once a
 * minute. A spectator active at a check and at the one before it is counted as watching for the time between them; time
 * on either side of a check they missed does not count. Each full block of watching earns one grant and the count
 * starts again from zero, so two grants to one spectator are always at least a block of real time apart (and so never
 * share the database's five-minute key).
 */
export interface WatchClock {
  /** Records a check at `now` (ms) of who is active; returns those who have just finished a block. */
  check(now: number, active: Iterable<string>): string[];
}

export interface WatchClockOptions {
  /** Watching needed for one grant, in ms. */
  readonly blockMs: number;
  /** The most one gap between checks can count, so a stalled timer or a clock jump cannot bank time in one go. */
  readonly maxGapMs: number;
  /** A count left unfinished is forgotten after this long without being active, which bounds the memory it takes. */
  readonly forgetAfterMs: number;
}

export function watchClock({ blockMs, maxGapMs, forgetAfterMs }: WatchClockOptions): WatchClock {
  const counts = new Map<string, { watchedMs: number; seenAt: number }>();
  let before = new Set<string>();
  let beforeAt: number | null = null;

  return {
    check(now, active) {
      const current = new Set(active);
      const gap = beforeAt === null ? 0 : Math.min(Math.max(now - beforeAt, 0), maxGapMs);
      const finished: string[] = [];
      for (const user of current) {
        const count = counts.get(user) ?? { watchedMs: 0, seenAt: now };
        count.seenAt = now;
        if (before.has(user)) count.watchedMs += gap;
        if (count.watchedMs >= blockMs) {
          finished.push(user);
          count.watchedMs = 0; // no carry-over: the next grant needs a whole block more
        }
        counts.set(user, count);
      }
      for (const [user, count] of counts) if (now - count.seenAt > forgetAfterMs) counts.delete(user);
      before = current;
      beforeAt = now;
      return finished;
    },
  };
}
