import { CHECK_NAMES, type CheckName, type CheckOutcome, type SeedChecks, type SeedResult } from "./types";

// The checks of the harness specification (documentation/claude/harness/sim-harness-spec.md). Thresholds live here;
// when one changes, change the specification too.

export const THRESHOLDS = {
  /** No species may die out (or need rescuing by the safety net) before this in-game day... */
  extinctionDay: 30,
  /** ...in at least this share of seeds. */
  extinctionSeedShare: 0.9,
  totalMinShare: 0.4,
  totalMaxShare: 2.5,
  ratioMin: 0.02,
  ratioMax: 0.25,
  finaleMinAlive: 2,
  finaleSeedShare: 0.8,
  tickP95Ms: 20,
  tickP99Ms: 50,
} as const;

export interface RunFacts {
  season: boolean;
  quick: boolean;
  hasCommands: boolean;
}

function blank(): Record<CheckName, CheckOutcome> {
  const out = {} as Record<CheckName, CheckOutcome>;
  for (const name of CHECK_NAMES) out[name] = "skipped";
  return out;
}

/** Judges one seed. `verify` is the second run of the same seed, when there was one. */
export function checkSeed(main: SeedResult, verify: SeedResult | null, facts: RunFacts): SeedChecks {
  const outcomes = blank();
  const notes: string[] = [];
  const fail = (name: CheckName, note: string): void => {
    outcomes[name] = "fail";
    notes.push(`${name}: ${note}`);
  };

  if (verify !== null) {
    outcomes.determinism = "pass";
    if (verify.hashes.length !== main.hashes.length)
      fail("determinism", "the two runs made different numbers of checkpoints");
    for (let i = 0; i < main.hashes.length && outcomes.determinism === "pass"; i++) {
      if (main.hashes[i] !== verify.hashes[i]) {
        const where = i === main.hashes.length - 1 ? "at the end of the run" : `at the end of day ${i + 1}`;
        fail("determinism", `hashes differ ${where} (${main.hashes[i]} and ${verify.hashes[i]})`);
      }
    }
  }
  if (main.snapshotHash !== null) {
    outcomes["snapshot-roundtrip"] = "pass";
    if (main.snapshotHash !== main.finalHash) {
      fail("snapshot-roundtrip", `restored run ended at ${main.snapshotHash}, uninterrupted run at ${main.finalHash}`);
    }
  }

  // A species kept alive only by the safety net has failed just as much as one that died out.
  outcomes["no-early-extinction"] = facts.hasCommands ? "skipped" : "pass";
  if (!facts.hasCommands) {
    const untilDay = main.floodStartDay ?? Number.POSITIVE_INFINITY;
    for (const e of main.extinctions) {
      if (e.day <= THRESHOLDS.extinctionDay && e.day < untilDay)
        fail("no-early-extinction", `${e.speciesId} extinct on day ${e.day}`);
    }
    for (const r of main.rescues) {
      if (r.day <= THRESHOLDS.extinctionDay && r.day < untilDay) {
        fail("no-early-extinction", `${r.speciesId} needed ${r.count} newcomers on day ${r.day}`);
      }
    }
  }

  outcomes["population-bounds"] = "pass";
  if (main.totalMinShare < THRESHOLDS.totalMinShare) {
    fail("population-bounds", `total fauna fell to ${main.totalMinShare.toFixed(2)}x its starting count`);
  }
  if (main.totalMaxShare > THRESHOLDS.totalMaxShare) {
    fail("population-bounds", `total fauna rose to ${main.totalMaxShare.toFixed(2)}x its starting count`);
  }

  if (main.ratioMin !== null && main.ratioMax !== null) {
    outcomes["predator-prey-ratio"] = "pass";
    if (main.ratioMin < THRESHOLDS.ratioMin || main.ratioMax > THRESHOLDS.ratioMax) {
      fail("predator-prey-ratio", `ranged from ${main.ratioMin.toFixed(3)} to ${main.ratioMax.toFixed(3)} after day 5`);
    }
  }

  outcomes["flora-recovers"] = "pass";
  if (main.floraFailed.length > 0) {
    fail("flora-recovers", `${main.floraFailed.join(", ")} stayed under 30% bearing for more than 5 days`);
  }

  if (facts.season) {
    outcomes["finale-has-contenders"] = "pass";
    if (main.aliveAtFlood === null || main.aliveAtFlood < THRESHOLDS.finaleMinAlive) {
      fail("finale-has-contenders", `${main.aliveAtFlood ?? 0} Contenders alive when The Flood began`);
    }
    if (!main.seasonEnded || main.winner === null)
      fail("finale-has-contenders", "the season did not end with a winner");
  }

  if (main.tickTimes !== null) {
    outcomes["tick-time"] = "pass";
    if (main.tickTimes.p95Ms >= THRESHOLDS.tickP95Ms || main.tickTimes.p99Ms >= THRESHOLDS.tickP99Ms) {
      fail("tick-time", `p95 ${main.tickTimes.p95Ms.toFixed(2)} ms, p99 ${main.tickTimes.p99Ms.toFixed(2)} ms`);
    }
  }

  outcomes["energy-conservation"] = "pass";
  if (main.energyMaxGap !== 0) {
    fail("energy-conservation", `ledger and stored energy differ by up to ${main.energyMaxGap} hundredths`);
  }
  return { seed: main.seed, outcomes, notes };
}

/**
 * Judges the whole run. Most checks must pass on every seed; `no-early-extinction` and the "two Contenders at The
 * Flood" half of `finale-has-contenders` are judged across the seed set, as the specification says.
 */
export function checkRun(
  seeds: readonly SeedChecks[],
  results: readonly SeedResult[],
): {
  checks: Record<CheckName, CheckOutcome>;
  notes: string[];
} {
  const checks = blank();
  const notes: string[] = [];
  for (const name of CHECK_NAMES) {
    const judged = seeds.filter((s) => s.outcomes[name] !== "skipped");
    if (judged.length === 0) continue;
    const passed = judged.filter((s) => s.outcomes[name] === "pass").length;
    if (name === "no-early-extinction") {
      checks[name] = passed >= judged.length * THRESHOLDS.extinctionSeedShare ? "pass" : "fail";
      notes.push(`${name}: ${passed} of ${judged.length} seeds (needs ${THRESHOLDS.extinctionSeedShare * 100}%)`);
    } else if (name === "finale-has-contenders") {
      const enough = results.filter((r) => (r.aliveAtFlood ?? 0) >= THRESHOLDS.finaleMinAlive).length;
      const allEnded = results.every((r) => r.seasonEnded && r.winner !== null);
      checks[name] = enough >= results.length * THRESHOLDS.finaleSeedShare && allEnded ? "pass" : "fail";
      notes.push(
        `${name}: ${enough} of ${results.length} seeds had ${THRESHOLDS.finaleMinAlive} or more Contenders at The Flood` +
          ` (needs ${THRESHOLDS.finaleSeedShare * 100}%); ${allEnded ? "every" : "not every"} season ended with one winner`,
      );
    } else {
      checks[name] = passed === judged.length ? "pass" : "fail";
      if (passed !== judged.length)
        notes.push(`${name}: failed on ${judged.length - passed} of ${judged.length} seeds`);
    }
  }
  return { checks, notes };
}
