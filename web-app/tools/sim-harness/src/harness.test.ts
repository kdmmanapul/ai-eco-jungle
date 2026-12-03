import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEATH_CAUSES, SPECIES_IDS, TIME } from "@ecofight/shared";
import { createWorld, hashWorld, step } from "@ecofight/sim";
import { afterAll, describe, expect, it } from "vitest";
import { parseArgs, parseSeeds, UsageError } from "./args";
import { checkRun, checkSeed, THRESHOLDS } from "./checks";
import { diffReports } from "./diff";
import { ledgerBalance, storedEnergy } from "./energy";
import { loadCommands, loadTuning } from "./files";
import { dumpWorld, replayTo } from "./replay";
import { renderReport, writeReport } from "./report";
import { runSeed } from "./seed-run";
import type { SeedJob, SeedResult, Summary } from "./types";

const scratch = mkdtempSync(join(tmpdir(), "ecofight-harness-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const DAY = TIME.ticksPerDay;
const job: SeedJob = {
  seed: 5,
  mode: "main",
  ticks: DAY,
  size: 72,
  seasonTicks: null,
  commands: [],
  tuning: null,
  outDir: join(scratch, "run"),
  quick: false,
};
const facts = { season: false, quick: false, hasCommands: false };

describe("arguments", () => {
  it("reads seed ranges and lists", () => {
    expect(parseSeeds("1..5")).toEqual([1, 2, 3, 4, 5]);
    expect(parseSeeds("3,7,42")).toEqual([3, 7, 42]);
    expect(() => parseSeeds("5..1")).toThrow(UsageError);
    expect(() => parseSeeds("1,1")).toThrow(UsageError);
    expect(() => parseSeeds("abc")).toThrow(UsageError);
  });

  it("gives `run` the defaults in the specification", () => {
    const args = parseArgs(["run"]);
    expect(args).toMatchObject({
      command: "run",
      days: 30,
      season: false,
      failFast: false,
      json: false,
      quick: false,
      outDir: null,
      commandsFile: null,
      configFile: null,
    });
    if (args.command === "run") expect(args.seeds.length).toBe(20);
  });

  it("reads every option of `run`, `diff` and `replay`", () => {
    expect(
      parseArgs(["run", "--seeds", "1..3", "--days=2", "--season", "--out", "x", "--fail-fast", "--json", "--quick"]),
    ).toMatchObject({ seeds: [1, 2, 3], days: 2, season: true, outDir: "x", failFast: true, json: true, quick: true });
    expect(parseArgs(["diff", "a", "b"])).toEqual({ command: "diff", a: "a", b: "b" });
    expect(parseArgs(["replay", "--seed", "7", "--to-tick", "1200", "--dump", "s.json"])).toMatchObject({
      command: "replay",
      seed: 7,
      toTick: 1200,
      dumpFile: "s.json",
    });
  });

  it("refuses what it does not understand", () => {
    expect(() => parseArgs([])).toThrow(UsageError);
    expect(() => parseArgs(["dance"])).toThrow(UsageError);
    expect(() => parseArgs(["run", "--speed", "9"])).toThrow(/Unknown option/);
    expect(() => parseArgs(["run", "--days", "0"])).toThrow(UsageError);
    expect(() => parseArgs(["run", "--seeds"])).toThrow(UsageError);
    expect(() => parseArgs(["diff", "only-one"])).toThrow(UsageError);
    expect(() => parseArgs(["replay", "--seed", "1"])).toThrow(UsageError);
  });
});

describe("input files", () => {
  it("loads commands and checks them against the shared schema", () => {
    const good = join(scratch, "commands.json");
    writeFileSync(good, JSON.stringify([{ seq: 1, applyAtTick: 10, type: "director-event", eventId: "storm" }]));
    expect(loadCommands(good)).toEqual([{ seq: 1, applyAtTick: 10, type: "director-event", eventId: "storm" }]);
    const bad = join(scratch, "bad.json");
    writeFileSync(bad, JSON.stringify([{ seq: 1, applyAtTick: 10, type: "director-event", eventId: "meteor" }]));
    expect(() => loadCommands(bad)).toThrow(UsageError);
    expect(() => loadCommands(join(scratch, "missing.json"))).toThrow(UsageError);
  });

  it("loads tuning overrides and refuses names the tuning does not have", () => {
    const good = join(scratch, "tuning.json");
    writeFileSync(good, JSON.stringify({ hunt: { killPermille: 500 } }));
    expect(loadTuning(good)).toEqual({ hunt: { killPermille: 500 } });
    const typo = join(scratch, "typo.json");
    writeFileSync(typo, JSON.stringify({ hunt: { killPermile: 500 } }));
    expect(() => loadTuning(typo)).toThrow(/Unknown tuning/);
  });
});

describe("a seed run", () => {
  const main = runSeed(job);
  const verify = runSeed({ ...job, mode: "verify", outDir: null });

  it("measures the run and writes the per-seed files", () => {
    expect(main.ticks).toBe(DAY);
    expect(main.hashes.length).toBe(2);
    expect(main.finalHash).toBe(main.hashes[1]);
    expect(main.start.length).toBe(SPECIES_IDS.length);
    expect(main.tickTimes?.avgMs ?? 0).toBeGreaterThan(0);
    expect(Object.keys(main.tickTimes?.stagesMs ?? {})).toContain("decisions");
    expect(main.floraStart.length).toBe(6);
    expect(main.contenders.length).toBe(12);
    const csv = readFileSync(join(scratch, "run", "seed-5.csv"), "utf8")
      .trim()
      .split("\n");
    // A header and one row per in-game hour.
    expect(csv.length).toBe(1 + 24);
    expect(csv[0]?.split(",").length).toBe(csv[1]?.split(",").length);
    expect(csv[0]).toContain("jaguar");
    expect(csv[0]).toContain("deaths_starved");
    const log = readFileSync(join(scratch, "run", "seed-5.events.jsonl"), "utf8").trim();
    for (const line of log === "" ? [] : log.split("\n")) expect(typeof JSON.parse(line).type).toBe("string");
  });

  it("counts every death under a cause", () => {
    let deaths = 0;
    for (const cause of DEATH_CAUSES) for (const n of main.deaths[cause]) deaths += n;
    expect(deaths).toBe(main.eventCounts["creature-died"] ?? 0);
  });

  it("is deterministic, survives a snapshot round trip, and balances its energy books", () => {
    expect(verify.hashes).toEqual(main.hashes);
    expect(main.snapshotHash).toBe(main.finalHash);
    expect(main.energyAudits).toBe(2);
    expect(main.energyMaxGap).toBe(0);
    const checks = checkSeed(main, verify, facts);
    expect(checks.outcomes.determinism).toBe("pass");
    expect(checks.outcomes["snapshot-roundtrip"]).toBe("pass");
    expect(checks.outcomes["energy-conservation"]).toBe("pass");
    expect(checks.outcomes["tick-time"]).toBe("pass");
    // One day is too short for the ratio check, and this is not a season.
    expect(checks.outcomes["predator-prey-ratio"]).toBe("skipped");
    expect(checks.outcomes["finale-has-contenders"]).toBe("skipped");
  });

  it("skips the snapshot round trip on a quick run", () => {
    const quick = runSeed({ ...job, quick: true, outDir: null, ticks: 600 });
    expect(quick.snapshotHash).toBeNull();
    const checks = checkSeed(quick, null, { ...facts, quick: true });
    expect(checks.outcomes.determinism).toBe("skipped");
    expect(checks.outcomes["snapshot-roundtrip"]).toBe("skipped");
  });

  it("fails each check when its rule is broken", () => {
    const broken = (change: (r: SeedResult) => void): string[] => {
      // safe: a JSON round trip of plain result data gives a copy of the same shape
      const copy = JSON.parse(JSON.stringify(main)) as SeedResult;
      change(copy);
      const checks = checkSeed(copy, verify, { season: true, quick: false, hasCommands: false });
      return Object.entries(checks.outcomes)
        .filter(([, outcome]) => outcome === "fail")
        .map(([name]) => name);
    };
    const season = (r: SeedResult): void => {
      r.aliveAtFlood = 5;
      r.seasonEnded = true;
      r.winner = 3;
    };
    expect(broken(season)).toEqual([]);
    expect(broken((r) => (r.hashes[0] = 1))).toContain("determinism");
    expect(broken((r) => (r.snapshotHash = 1))).toContain("snapshot-roundtrip");
    expect(broken((r) => r.extinctions.push({ speciesId: "tapir", day: 12 }))).toContain("no-early-extinction");
    expect(broken((r) => r.rescues.push({ speciesId: "tapir", day: 12, count: 4 }))).toContain("no-early-extinction");
    expect(broken((r) => (r.totalMinShare = 0.3))).toContain("population-bounds");
    expect(broken((r) => (r.totalMaxShare = 2.6))).toContain("population-bounds");
    expect(
      broken((r) => {
        r.ratioMin = 0.1;
        r.ratioMax = 0.3;
      }),
    ).toContain("predator-prey-ratio");
    expect(broken((r) => r.floraFailed.push("berry-bush"))).toContain("flora-recovers");
    expect(broken((r) => (r.energyMaxGap = 7))).toContain("energy-conservation");
    expect(
      broken((r) => {
        if (r.tickTimes !== null) r.tickTimes.p95Ms = THRESHOLDS.tickP95Ms + 1;
      }),
    ).toContain("tick-time");
    expect(
      broken((r) => {
        season(r);
        r.aliveAtFlood = 1;
      }),
    ).toContain("finale-has-contenders");
    // An extinction after day 30 is not an early one.
    expect(
      broken((r) => {
        season(r);
        r.extinctions.push({ speciesId: "tapir", day: 31 });
      }),
    ).toEqual([]);
  });

  it("judges the share-of-seeds checks across the whole set", () => {
    const ok = checkSeed(main, verify, facts);
    const failed = { ...ok, outcomes: { ...ok.outcomes, "no-early-extinction": "fail" as const } };
    const nine = checkRun([...Array.from({ length: 9 }, () => ok), failed], []);
    expect(nine.checks["no-early-extinction"]).toBe("pass");
    const eight = checkRun([...Array.from({ length: 8 }, () => ok), failed, failed], []);
    expect(eight.checks["no-early-extinction"]).toBe("fail");
    // Any other check must pass on every seed.
    const oneBad = { ...ok, outcomes: { ...ok.outcomes, "energy-conservation": "fail" as const } };
    expect(checkRun([ok, ok, oneBad], []).checks["energy-conservation"]).toBe("fail");
  });

  it("writes a report that can be read back and compared", () => {
    const checks = checkSeed(main, verify, facts);
    const overall = checkRun([checks], [main]);
    const summary: Summary = {
      generatedAt: "2026-12-02T00:00:00.000Z",
      simVersion: "test",
      schemaVersion: 1,
      options: {
        seeds: [5],
        days: 1,
        season: false,
        seasonHours: null,
        size: 72,
        quick: false,
        commandsFile: null,
        configFile: null,
      },
      tuningOverrides: null,
      checks: overall.checks,
      passed: true,
      notes: overall.notes,
      wallMs: 1000,
      seeds: [{ ...main, checks }],
    };
    const a = join(scratch, "report-a");
    const b = join(scratch, "report-b");
    writeReport(a, summary);
    writeReport(b, summary);
    const markdown = renderReport(summary);
    expect(markdown).toContain("### Seed 5");
    expect(markdown).toContain("determinism");
    expect(readFileSync(join(a, "report.md"), "utf8")).toBe(markdown);
    expect(JSON.parse(readFileSync(join(a, "summary.json"), "utf8")).seeds[0].seed).toBe(5);
    const diff = diffReports(a, b);
    expect(diff).toContain("Checks");
    expect(diff).toContain("Seeds in both runs with the same final hash: 5.");
    expect(() => diffReports(a, join(scratch, "nowhere"))).toThrow(UsageError);
  });
});

describe("replay and the energy audit", () => {
  it("reaches the same state as stepping the engine directly", () => {
    const world = createWorld({ seed: 9, size: 64 });
    for (let tick = 0; tick < 300; tick++) step(world, []);
    const replayed = replayTo({
      command: "replay",
      seed: 9,
      toTick: 300,
      dumpFile: null,
      commandsFile: null,
      configFile: null,
      size: 64,
    });
    expect(hashWorld(replayed)).toBe(hashWorld(world));
    const dump = JSON.parse(dumpWorld(replayed));
    expect(dump.meta.tick).toBe(300);
    expect(Array.isArray(dump.tiles.terrain)).toBe(true);
    expect(dump.tiles.terrain.length).toBe(64 * 64);
  });

  it("finds the same energy in the world as the ledger says should be there", () => {
    const world = createWorld({ seed: 2, size: 64 });
    const start = storedEnergy(world) - ledgerBalance(world);
    for (let tick = 0; tick < 2000; tick++) step(world, []);
    expect(storedEnergy(world) - ledgerBalance(world)).toBe(start);
    // And notices when a rule cheats: food that appears without being entered.
    const c = world.creatures[0];
    if (c !== undefined) c.hunger = Math.max(0, c.hunger - 500);
    expect(storedEnergy(world) - ledgerBalance(world)).not.toBe(start);
  });
});
