import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEATH_CAUSES, FLORA_IDS, SPECIES_IDS } from "@ecofight/shared";
import { CHECK_NAMES, type SeedResult, type Summary } from "./types";

// Writes `summary.json` and `report.md` (harness specification, "Output"). The per-seed CSV and event files are
// written by the worker that ran the seed.

function seconds(ms: number): string {
  return ms >= 60_000 ? `${(ms / 60_000).toFixed(1)} min` : `${(ms / 1000).toFixed(1)} s`;
}

function table(header: string[], rows: (string | number)[][]): string {
  const lines = [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`];
  for (const row of rows) lines.push(`| ${row.join(" | ")} |`);
  return lines.join("\n");
}

function sum(list: readonly number[]): number {
  let total = 0;
  for (const v of list) total += v;
  return total;
}

/** Population, births and deaths per species for one seed. */
function speciesTable(r: SeedResult): string {
  const rows = SPECIES_IDS.map((id, sp) => [
    id,
    r.start[sp] ?? 0,
    r.min[sp] ?? 0,
    r.max[sp] ?? 0,
    r.final[sp] ?? 0,
    r.births[sp] ?? 0,
    ...DEATH_CAUSES.map((cause) => r.deaths[cause][sp] ?? 0),
    r.deathsYoung[sp] ?? 0,
    r.kills[sp] ?? 0,
  ]);
  return table(["species", "start", "min", "max", "end", "births", ...DEATH_CAUSES, "died young", "kills made"], rows);
}

function floraTable(r: SeedResult): string {
  return table(
    ["plant", "bearing at start", "lowest", "at end"],
    FLORA_IDS.map((id, f) => [id, r.floraStart[f] ?? 0, r.floraMin[f] ?? 0, r.floraFinal[f] ?? 0]),
  );
}

export function renderReport(summary: Summary): string {
  const out: string[] = [];
  const o = summary.options;
  out.push("# Simulation harness report", "");
  out.push(
    `Generated ${summary.generatedAt}. Engine ${summary.simVersion} (state schema ${summary.schemaVersion}).`,
    `Seeds ${o.seeds.join(", ")}; ${o.season ? "a full season" : `${o.days} in-game days`} each` +
      `${o.size !== null ? `; world size ${o.size}` : ""}${o.quick ? "; quick (no second run, no snapshot check)" : ""}.`,
    `Wall time ${seconds(summary.wallMs)}.`,
    "",
    `**Result: ${summary.passed ? "PASS" : "FAIL"}**`,
    "",
  );
  out.push(
    table(
      ["check", "result"],
      CHECK_NAMES.map((name) => [name, summary.checks[name]]),
    ),
    "",
  );
  for (const note of summary.notes) out.push(`- ${note}`);
  if (summary.notes.length > 0) out.push("");

  // Failing seeds first.
  const ordered = [...summary.seeds].sort((a, b) => {
    const af = a.checks.notes.length > 0 ? 0 : 1;
    const bf = b.checks.notes.length > 0 ? 0 : 1;
    return af - bf || a.seed - b.seed;
  });
  out.push("## Seeds", "");
  out.push(
    table(
      [
        "seed",
        "result",
        "fauna (share of start)",
        "predators / prey",
        "tick avg ms",
        "tick p95 ms",
        "wall",
        "final hash",
      ],
      ordered.map((r) => [
        r.seed,
        r.checks.notes.length > 0 ? "FAIL" : "pass",
        `${r.totalMinShare.toFixed(2)} to ${r.totalMaxShare.toFixed(2)}`,
        r.ratioMin !== null && r.ratioMax !== null ? `${r.ratioMin.toFixed(3)} to ${r.ratioMax.toFixed(3)}` : "n/a",
        r.tickTimes?.avgMs.toFixed(3) ?? "n/a",
        r.tickTimes?.p95Ms.toFixed(2) ?? "n/a",
        seconds(r.wallMs),
        r.finalHash,
      ]),
    ),
    "",
  );
  for (const r of ordered) {
    out.push(`### Seed ${r.seed}`, "");
    for (const note of r.checks.notes) out.push(`- FAILED ${note}`);
    if (r.checks.notes.length > 0) out.push("");
    out.push(speciesTable(r), "");
    out.push(floraTable(r), "");
    const h = r.hunts;
    out.push(
      `Hunts: ${h.started} started, ${h.success} kills, ${h.wounded} wounds, ${h.missed} misses, ${h.repelled} repelled.` +
        ` Deaths ${sum(DEATH_CAUSES.map((c) => sum(r.deaths[c])))}, births ${sum(r.births)}.` +
        ` Energy audit: ${r.energyAudits} checks, largest gap ${r.energyMaxGap}.`,
    );
    if (r.rescues.length > 0) {
      out.push(`Safety net used: ${r.rescues.map((x) => `${x.count} ${x.speciesId} on day ${x.day}`).join("; ")}.`);
    }
    if (r.tickTimes !== null) {
      const stages = Object.entries(r.tickTimes.stagesMs)
        .map(([name, ms]) => `${name} ${ms.toFixed(3)}`)
        .join(", ");
      out.push(
        `Tick time: average ${r.tickTimes.avgMs.toFixed(3)} ms, median ${r.tickTimes.p50Ms.toFixed(2)}, 95% under ${r.tickTimes.p95Ms.toFixed(2)},` +
          ` 99% under ${r.tickTimes.p99Ms.toFixed(2)}, slowest ${r.tickTimes.maxMs.toFixed(1)}. By stage (ms): ${stages}.`,
      );
    }
    if (r.contenders.length > 0) {
      const cast = r.contenders
        .map((k) =>
          k.alive
            ? `${k.name} (${k.speciesId}) alive, ${k.legacyPoints} pts`
            : `${k.name} (${k.speciesId}) ${k.cause} day ${k.fellOnDay}`,
        )
        .join("; ");
      out.push(`Contenders: ${cast}.`);
      if (r.aliveAtFlood !== null)
        out.push(`Alive when The Flood began: ${r.aliveAtFlood}. Winner: ${r.winner ?? "none"}.`);
    }
    out.push("");
  }
  return `${out.join("\n")}\n`;
}

/** A short plain-text summary for the terminal. */
export function renderConsole(summary: Summary, dir: string): string {
  const out: string[] = [];
  out.push(
    `sim-harness: ${summary.passed ? "PASS" : "FAIL"} (${summary.seeds.length} seeds, ${seconds(summary.wallMs)})`,
  );
  for (const name of CHECK_NAMES) out.push(`  ${summary.checks[name].padEnd(8)} ${name}`);
  for (const note of summary.notes) out.push(`  note: ${note}`);
  for (const r of summary.seeds) {
    for (const note of r.checks.notes) out.push(`  seed ${r.seed}: ${note}`);
  }
  const header = [
    "species",
    "start",
    "min",
    "max",
    "end(avg)",
    "births",
    "starved",
    "thirst",
    "killed",
    "poison",
    "drowned",
    "old-age",
    "young",
  ];
  out.push("", `  ${header.map((h, i) => (i === 0 ? h.padEnd(12) : h.padStart(8))).join(" ")}`);
  const n = summary.seeds.length;
  for (let sp = 0; sp < SPECIES_IDS.length; sp++) {
    let min = Number.POSITIVE_INFINITY;
    let max = 0;
    let end = 0;
    let births = 0;
    let young = 0;
    const causes = DEATH_CAUSES.map(() => 0);
    for (const r of summary.seeds) {
      min = Math.min(min, r.min[sp] ?? 0);
      max = Math.max(max, r.max[sp] ?? 0);
      end += r.final[sp] ?? 0;
      births += r.births[sp] ?? 0;
      young += r.deathsYoung[sp] ?? 0;
      DEATH_CAUSES.forEach((cause, i) => {
        causes[i] = (causes[i] ?? 0) + (r.deaths[cause][sp] ?? 0);
      });
    }
    const per = (v: number): string => (n > 0 ? Math.round(v / n) : 0).toString().padStart(8);
    const first = summary.seeds[0];
    out.push(
      `  ${(SPECIES_IDS[sp] ?? "").padEnd(12)} ${(first?.start[sp] ?? 0).toString().padStart(8)} ${(n > 0 ? min : 0).toString().padStart(8)} ${max.toString().padStart(8)} ${per(end)} ${per(births)} ${causes.map(per).join(" ")} ${per(young)}`,
    );
  }
  const times = summary.seeds.map((r) => r.tickTimes).filter((t) => t !== null);
  if (times.length > 0) {
    const avg = times.reduce((a, t) => a + t.avgMs, 0) / times.length;
    const p95 = Math.max(...times.map((t) => t.p95Ms));
    const p99 = Math.max(...times.map((t) => t.p99Ms));
    const worst = Math.max(...times.map((t) => t.maxMs));
    out.push(
      "",
      `  tick time: average ${avg.toFixed(3)} ms; worst seed 95% under ${p95.toFixed(2)} ms, 99% under ${p99.toFixed(2)} ms, slowest tick ${worst.toFixed(1)} ms`,
    );
  }
  for (const r of summary.seeds) {
    const fallen = r.contenders.filter((k) => !k.alive);
    const list = fallen.map((k) => `${k.name} (${k.speciesId}) ${k.cause} d${k.fellOnDay}`).join(", ");
    const net =
      r.rescues.length > 0
        ? `; safety net: ${r.rescues.map((x) => `${x.count} ${x.speciesId} d${x.day}`).join(", ")}`
        : "";
    out.push(
      `  seed ${r.seed}: fauna ${r.totalMinShare.toFixed(2)}-${r.totalMaxShare.toFixed(2)}x, pred/prey ${r.ratioMin?.toFixed(3) ?? "n/a"}-${r.ratioMax?.toFixed(3) ?? "n/a"}, ` +
        `contenders ${r.contenders.length - fallen.length}/${r.contenders.length} alive${list === "" ? "" : ` (fell: ${list})`}${net}`,
    );
  }
  out.push(`  (births and deaths are per-seed averages)  report: ${dir}`);
  return out.join("\n");
}

export function writeReport(dir: string, summary: Summary): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(join(dir, "report.md"), renderReport(summary));
}
