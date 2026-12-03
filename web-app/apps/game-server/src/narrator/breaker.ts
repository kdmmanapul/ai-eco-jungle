// Stops calling Claude for a while after repeated failures, so a struggling API cannot stack up calls or cost
// (documentation/architecture/ai-narrator.md, section 9). Time is passed in, which keeps this testable.

export interface Breaker {
  /** Whether a call may be made now. In the half-open state exactly one trial call is let through. */
  allow(nowMs: number): boolean;
  success(): void;
  failure(nowMs: number): void;
  readonly state: "closed" | "open" | "half-open";
}

export function createBreaker(options: { failures?: number; openMs?: number; onOpen?: () => void } = {}): Breaker {
  const limit = options.failures ?? 3;
  const openMs = options.openMs ?? 5 * 60_000;
  let failed = 0;
  let openedAt = -1;
  let trial = false;
  return {
    allow(nowMs) {
      if (openedAt < 0) return true;
      if (nowMs - openedAt < openMs || trial) return false;
      trial = true; // one call tests the water
      return true;
    },
    success() {
      failed = 0;
      openedAt = -1;
      trial = false;
    },
    failure(nowMs) {
      failed++;
      if (trial || failed >= limit) {
        if (openedAt < 0) options.onOpen?.();
        openedAt = nowMs;
        trial = false;
      }
    },
    get state() {
      return openedAt < 0 ? "closed" : trial ? "half-open" : "open";
    },
  };
}
