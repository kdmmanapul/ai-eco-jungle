// Command-line parsing for the harness (documentation/claude/harness/sim-harness-spec.md, "Commands").

/** Bad arguments: reported to the user and exit code 2. */
export class UsageError extends Error {
  readonly code = "usage";
}

export interface RunArgs {
  command: "run";
  seeds: number[];
  days: number;
  season: boolean;
  /** Real hours a season lasts, for short full-season runs while iterating; null for the canon length. */
  seasonHours: number | null;
  commandsFile: string | null;
  configFile: string | null;
  outDir: string | null;
  failFast: boolean;
  json: boolean;
  /** Skip the second run of each seed and the snapshot round trip. For tuning, not for sign-off. */
  quick: boolean;
  workers: number | null;
  size: number | null;
}

export interface DiffArgs {
  command: "diff";
  a: string;
  b: string;
}

export interface ReplayArgs {
  command: "replay";
  seed: number;
  toTick: number;
  dumpFile: string | null;
  commandsFile: string | null;
  configFile: string | null;
  size: number | null;
}

export type Args = RunArgs | DiffArgs | ReplayArgs;

export const USAGE = `Usage:
  sim:harness run   [--seeds 1..20 | 3,7,42] [--days 30] [--season] [--season-hours n] [--commands file]
                    [--config file] [--out dir] [--fail-fast] [--json] [--quick] [--workers n] [--size n]
  sim:harness diff  <reportA> <reportB>
  sim:harness replay --seed n --to-tick t [--dump state.json] [--commands file] [--config file] [--size n]`;

function wholeNumber(text: string | undefined, name: string, min: number): number {
  const n = Number(text);
  if (text === undefined || text === "" || !Number.isInteger(n) || n < min) {
    throw new UsageError(`${name} needs a whole number of at least ${min} (got "${text ?? ""}")`);
  }
  return n;
}

/** "1..20" or "3,7,42". */
export function parseSeeds(text: string | undefined): number[] {
  if (text === undefined || text === "") throw new UsageError("--seeds needs a range (1..20) or a list (3,7,42)");
  const range = /^(\d+)\.\.(\d+)$/.exec(text);
  if (range !== null) {
    const from = Number(range[1]);
    const to = Number(range[2]);
    if (to < from || to - from > 9999) throw new UsageError(`--seeds range "${text}" is not valid`);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  }
  const seeds = text.split(",").map((part) => wholeNumber(part.trim(), "--seeds", 0));
  if (new Set(seeds).size !== seeds.length) throw new UsageError(`--seeds lists a seed twice: "${text}"`);
  return seeds;
}

/** Splits the arguments after the command into flags (with their values) and bare words. */
function split(argv: readonly string[], valued: ReadonlySet<string>, bare: ReadonlySet<string>) {
  const flags = new Map<string, string>();
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (!arg.startsWith("--")) {
      words.push(arg);
      continue;
    }
    const eq = arg.indexOf("=");
    const name = eq >= 0 ? arg.slice(0, eq) : arg;
    if (bare.has(name)) {
      flags.set(name, "true");
    } else if (valued.has(name)) {
      const value = eq >= 0 ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined) throw new UsageError(`${name} needs a value`);
      flags.set(name, value);
    } else throw new UsageError(`Unknown option ${name}`);
  }
  return { flags, words };
}

export function parseArgs(argv: readonly string[]): Args {
  const [command, ...rest] = argv;
  if (command === "run") {
    const { flags, words } = split(
      rest,
      new Set(["--seeds", "--days", "--season-hours", "--commands", "--config", "--out", "--workers", "--size"]),
      new Set(["--season", "--fail-fast", "--json", "--quick"]),
    );
    if (words.length > 0) throw new UsageError(`Unexpected argument "${words[0]}"`);
    return {
      command,
      seeds: parseSeeds(flags.get("--seeds") ?? "1..20"),
      days: wholeNumber(flags.get("--days") ?? "30", "--days", 1),
      season: flags.has("--season"),
      seasonHours: flags.has("--season-hours") ? wholeNumber(flags.get("--season-hours"), "--season-hours", 1) : null,
      commandsFile: flags.get("--commands") ?? null,
      configFile: flags.get("--config") ?? null,
      outDir: flags.get("--out") ?? null,
      failFast: flags.has("--fail-fast"),
      json: flags.has("--json"),
      quick: flags.has("--quick"),
      workers: flags.has("--workers") ? wholeNumber(flags.get("--workers"), "--workers", 1) : null,
      size: flags.has("--size") ? wholeNumber(flags.get("--size"), "--size", 24) : null,
    };
  }
  if (command === "diff") {
    const { words } = split(rest, new Set(), new Set());
    const [a, b] = words;
    if (a === undefined || b === undefined || words.length !== 2) throw new UsageError("diff needs two report folders");
    return { command, a, b };
  }
  if (command === "replay") {
    const { flags, words } = split(
      rest,
      new Set(["--seed", "--to-tick", "--dump", "--commands", "--config", "--size"]),
      new Set(),
    );
    if (words.length > 0) throw new UsageError(`Unexpected argument "${words[0]}"`);
    return {
      command,
      seed: wholeNumber(flags.get("--seed"), "--seed", 0),
      toTick: wholeNumber(flags.get("--to-tick"), "--to-tick", 0),
      dumpFile: flags.get("--dump") ?? null,
      commandsFile: flags.get("--commands") ?? null,
      configFile: flags.get("--config") ?? null,
      size: flags.has("--size") ? wholeNumber(flags.get("--size"), "--size", 24) : null,
    };
  }
  throw new UsageError(command === undefined ? "No command given" : `Unknown command "${command}"`);
}
