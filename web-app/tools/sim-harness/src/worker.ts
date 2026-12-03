import { parentPort, workerData } from "node:worker_threads";
import { runSeed } from "./seed-run";
import type { SeedJob } from "./types";

// One worker thread runs one seed. Worlds are independent objects, so seeds run side by side.

// safe: the pool only ever starts this worker with a SeedJob as its data
const job = workerData as SeedJob;
try {
  parentPort?.postMessage({ ok: true, result: runSeed(job) });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    error: error instanceof Error ? (error.stack ?? error.message) : String(error),
  });
}
