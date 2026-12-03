import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { SeedJob, SeedResult } from "./types";

// Runs seed jobs in worker threads, a few at a time.

type Reply = { ok: true; result: SeedResult } | { ok: false; error: string };

/** How many seeds to run at once when the user does not say: most of the machine, leaving a little for everything else. */
export function defaultWorkers(): number {
  return Math.max(1, Math.floor(availableParallelism() * 0.75));
}

/**
 * Runs every job and resolves with their results in the order the jobs were given.
 * `onResult` sees each result as it arrives; if it returns false, no further jobs are started and running ones are stopped (fail-fast).
 */
export function runJobs(
  jobs: readonly SeedJob[],
  workers: number,
  onResult: (result: SeedResult) => boolean,
): Promise<(SeedResult | null)[]> {
  return new Promise((resolve, reject) => {
    const results: (SeedResult | null)[] = jobs.map(() => null);
    const running = new Set<Worker>();
    let next = 0;
    let stopped = false;
    let failed = false;

    const finish = (): void => {
      if (running.size === 0 && (stopped || next >= jobs.length) && !failed) resolve(results);
    };
    const stopAll = (): void => {
      stopped = true;
      for (const worker of running) void worker.terminate();
      running.clear();
    };
    const launch = (): void => {
      while (!stopped && running.size < workers && next < jobs.length) {
        const index = next++;
        const worker = new Worker(new URL("./worker-boot.mjs", import.meta.url), { workerData: jobs[index] });
        running.add(worker);
        worker.on("message", (reply: Reply) => {
          running.delete(worker);
          if (!reply.ok) {
            failed = true;
            stopAll();
            reject(new Error(reply.error));
            return;
          }
          results[index] = reply.result;
          if (!onResult(reply.result)) stopAll();
          launch();
          finish();
        });
        worker.on("error", (error) => {
          running.delete(worker);
          if (failed) return;
          failed = true;
          stopAll();
          reject(error);
        });
      }
    };
    launch();
    finish();
  });
}
