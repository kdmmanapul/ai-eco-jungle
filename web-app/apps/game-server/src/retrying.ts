export interface RetryOptions {
  /** Told about each failure, with the attempt it was (1 for the first). */
  onError(error: unknown, attempt: number): void;
  /** Checked before each new attempt: true gives up (shutdown, or the work no longer matters). */
  stopped?: () => boolean;
  /** A wait before the first attempt, for work that has just failed once already. */
  startAfterMs?: number;
  /** The first wait after a failure; it doubles each time up to `maxDelayMs`. */
  firstDelayMs?: number;
  maxDelayMs?: number;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms).unref());

/**
 * Runs `job` until it succeeds, waiting longer after each failure. Only for work that is safe to repeat (it is keyed, so
 * a second success changes nothing). Resolves with the result, or with null if it was stopped first.
 */
export async function retrying<T>(job: () => Promise<T>, options: RetryOptions): Promise<T | null> {
  let delay = options.firstDelayMs ?? 1000;
  const maxDelay = options.maxDelayMs ?? 60_000;
  if (options.startAfterMs) await wait(options.startAfterMs);
  for (let attempt = 1; ; attempt++) {
    if (options.stopped?.()) return null;
    try {
      return await job();
    } catch (error) {
      options.onError(error, attempt);
    }
    await wait(delay);
    delay = Math.min(delay * 2, maxDelay);
  }
}
