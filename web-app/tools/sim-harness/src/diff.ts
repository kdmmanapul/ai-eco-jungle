import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEATH_CAUSES, SPECIES_IDS } from "@ecofight/shared";
import { UsageError } from "./args";
import { CHECK_NAMES, type SeedResult, type Summary } from "./types";

// The `diff` command: what changed between two runs, usually the same seeds before and after a rule or tuning change.

function load(dir: string): Summary {
  const path = join(dir, "summary.json");
  try {
    // safe: the file is one this tool wrote; a hand-edited one that no longer fits fails loudly below when a field is read
    return JSON.parse(readFileSync(path, "utf8")) as Summary;
  } catch {
    throw new UsageError(`Cannot read a report at "${path}"`);
  }
}

function mean(seeds: readonly SeedResult[], pick: (r: SeedResult) => number): number {
  if (seeds.length === 0) return 0;
  let total = 0;
  for (const r of seeds) total += pick(r);
  return total / seeds.length;
}

function signed(n: number, digits = 0): string {
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)}`;
}

function row(cells: (string | number)[], widths: number[]): string {
  return cells
    .map((cell, i) => (i === 0 ? String(cell).padEnd(widths[i] ?? 0) : String(cell).padStart(widths[i] ?? 0)))
    .join("  ");
}

/** A plain-text comparison of two report folders. */
export function diffReports(dirA: string, dirB: string): string {
  const a = load(dirA);
  const b = load(dirB);
  const out: string[] = [];
  out.push(`A: ${dirA} (${a.seeds.length} seeds, ${a.options.days} days, engine ${a.simVersion})`);
  out.push(`B: ${dirB} (${b.seeds.length} seeds, ${b.options.days} days, engine ${b.simVersion})`, "");

  out.push("Checks");
  for (const name of CHECK_NAMES) {
    const mark = a.checks[name] === b.checks[name] ? " " : "*";
    out.push(`${mark} ${name.padEnd(24)} ${a.checks[name].padEnd(8)} -> ${b.checks[name]}`);
  }

  const widths = [12, 9, 9, 8, 9, 9, 8, 9, 9, 8];
  out.push("", "Populations and births (averages per seed)");
  out.push(
    row(["species", "end A", "end B", "change", "low A", "low B", "change", "births A", "births B", "change"], widths),
  );
  for (let sp = 0; sp < SPECIES_IDS.length; sp++) {
    const endA = mean(a.seeds, (r) => r.final[sp] ?? 0);
    const endB = mean(b.seeds, (r) => r.final[sp] ?? 0);
    const lowA = mean(a.seeds, (r) => r.min[sp] ?? 0);
    const lowB = mean(b.seeds, (r) => r.min[sp] ?? 0);
    const bornA = mean(a.seeds, (r) => r.births[sp] ?? 0);
    const bornB = mean(b.seeds, (r) => r.births[sp] ?? 0);
    out.push(
      row(
        [
          SPECIES_IDS[sp] ?? "",
          endA.toFixed(0),
          endB.toFixed(0),
          signed(endB - endA),
          lowA.toFixed(0),
          lowB.toFixed(0),
          signed(lowB - lowA),
          bornA.toFixed(0),
          bornB.toFixed(0),
          signed(bornB - bornA),
        ],
        widths,
      ),
    );
  }

  out.push("", "Deaths by cause (averages per seed)");
  for (const cause of DEATH_CAUSES) {
    const total = (r: SeedResult): number => r.deaths[cause].reduce((sum, n) => sum + n, 0);
    const da = mean(a.seeds, total);
    const db = mean(b.seeds, total);
    out.push(row([cause, da.toFixed(0), db.toFixed(0), signed(db - da)], [12, 9, 9, 8]));
  }

  const tickA = mean(a.seeds, (r) => r.tickTimes?.avgMs ?? 0);
  const tickB = mean(b.seeds, (r) => r.tickTimes?.avgMs ?? 0);
  out.push("", `Tick time: ${tickA.toFixed(3)} ms -> ${tickB.toFixed(3)} ms (${signed(tickB - tickA, 3)})`);
  out.push(
    `Fauna share of start: ${mean(a.seeds, (r) => r.totalMinShare).toFixed(2)} to ${mean(a.seeds, (r) => r.totalMaxShare).toFixed(2)}` +
      ` -> ${mean(b.seeds, (r) => r.totalMinShare).toFixed(2)} to ${mean(b.seeds, (r) => r.totalMaxShare).toFixed(2)}`,
  );

  const same: number[] = [];
  const changed: number[] = [];
  for (const ra of a.seeds) {
    const rb = b.seeds.find((r) => r.seed === ra.seed);
    if (rb === undefined || rb.ticks !== ra.ticks) continue;
    (rb.finalHash === ra.finalHash ? same : changed).push(ra.seed);
  }
  out.push(
    "",
    `Seeds in both runs with the same final hash: ${same.length > 0 ? same.join(", ") : "none"}.`,
    `Seeds whose final hash changed: ${changed.length > 0 ? changed.join(", ") : "none"}.`,
  );
  return out.join("\n");
}
