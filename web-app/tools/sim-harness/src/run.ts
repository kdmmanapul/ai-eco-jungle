import { join, resolve } from "node:path";
import { SEASON, TIME } from "@ecofight/shared";
import { SCHEMA_VERSION, SIM_VERSION } from "@ecofight/sim";
import type { RunArgs } from "./args";
import { checkRun, checkSeed, type RunFacts } from "./checks";
import { loadCommands, loadTuning } from "./files";
import { defaultWorkers, runJobs } from "./pool";
import { writeReport } from "./report";
import type { SeedJob, SeedResult, Summary } from "./types";

// The `run` command: run the seeds, apply the checks, write the report.

const TICKS_PER_REAL_HOUR = 60 * 60 * TIME.ticksPerSecond;

function stamp(): string {
  return new Date().toISOString().slice(0, 19).replace(/:/g, "-");
}

/** Runs the seeds and returns the summary and where it was written. */
export async function runCommand(args: RunArgs): Promise<{ summary: Summary; dir: string }> {
  const started = performance.now();
  const commands = args.commandsFile !== null ? loadCommands(args.commandsFile) : [];
  const tuning = args.configFile !== null ? loadTuning(args.configFile) : null;
  const seasonTicks = args.seasonHours !== null ? args.seasonHours * TICKS_PER_REAL_HOUR : null;
  const ticks = args.season ? (seasonTicks ?? SEASON.ticks) : args.days * TIME.ticksPerDay;
  const dir = resolve(args.outDir ?? join("reports", stamp()));
  const facts: RunFacts = { season: args.season, quick: args.quick, hasCommands: commands.length > 0 };

  const jobs: SeedJob[] = [];
  for (const seed of args.seeds) {
    const job: SeedJob = {
      seed,
      mode: "main",
      ticks,
      size: args.size,
      seasonTicks,
      commands,
      tuning,
      outDir: dir,
      quick: args.quick,
    };
    jobs.push(job);
    // The determinism check: the same seed again, in another thread, compared hash for hash.
    if (!args.quick) jobs.push({ ...job, mode: "verify", outDir: null });
  }

  const results = await runJobs(jobs, args.workers ?? defaultWorkers(), (result) => {
    if (!args.json) {
      const what = result.mode === "main" ? "done" : "second run done";
      process.stderr.write(`  seed ${result.seed} ${what} in ${(result.wallMs / 1000).toFixed(1)} s\n`);
    }
    if (!args.failFast || result.mode !== "main") return true;
    return checkSeed(result, null, facts).notes.length === 0;
  });

  const mains = new Map<number, SeedResult>();
  const verifies = new Map<number, SeedResult>();
  for (const result of results) {
    if (result === null) continue;
    (result.mode === "main" ? mains : verifies).set(result.seed, result);
  }
  const seeds = [...mains.values()]
    .sort((a, b) => a.seed - b.seed)
    .map((main) => ({ ...main, checks: checkSeed(main, verifies.get(main.seed) ?? null, facts) }));
  const overall = checkRun(
    seeds.map((s) => s.checks),
    seeds,
  );
  const notes = [...overall.notes];
  if (args.quick) notes.push("quick run: determinism and snapshot-roundtrip were not checked");
  if (seeds.length < args.seeds.length)
    notes.push(`stopped early: ${seeds.length} of ${args.seeds.length} seeds finished`);
  const passed = Object.values(overall.checks).every((outcome) => outcome !== "fail") && seeds.length > 0;

  const summary: Summary = {
    generatedAt: new Date().toISOString(),
    simVersion: SIM_VERSION,
    schemaVersion: SCHEMA_VERSION,
    options: {
      seeds: args.seeds,
      days: ticks / TIME.ticksPerDay,
      season: args.season,
      seasonHours: args.seasonHours,
      size: args.size,
      quick: args.quick,
      commandsFile: args.commandsFile,
      configFile: args.configFile,
    },
    tuningOverrides: tuning,
    checks: overall.checks,
    passed,
    notes,
    wallMs: performance.now() - started,
    seeds,
  };
  writeReport(dir, summary);
  return { summary, dir };
}
