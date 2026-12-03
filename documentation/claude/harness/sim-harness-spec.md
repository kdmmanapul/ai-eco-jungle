# Simulation harness specification

The harness is a headless command-line tool at `web-app/tools/sim-harness` (package `@ecofight/sim-harness`). It runs the simulation from `packages/sim` with no server, database or browser, as fast as the machine allows, across several seeds, and checks that the ecosystem stays healthy.

**Status:** built (Phase 1). The thresholds below are the ones the tool applies (`tools/sim-harness/src/checks.ts`); when one changes, change it in both places.

## Why it exists

- To answer "is the jungle balanced?" with numbers instead of by watching.
- To show what a rule or tuning change did, by comparing two runs on the same seeds.
- To prove the simulation is deterministic and that snapshots restore exactly.
- To reproduce a bug from a seed and a tick number.

## Commands

Run from the repo root.

```
pnpm -C web-app sim:harness run   [options]    # run seeds, write a report, apply the checks
pnpm -C web-app sim:harness diff  <reportA> <reportB>   # compare two report folders
pnpm -C web-app sim:harness replay --seed <n> --to-tick <t> [--dump state.json]   # reproduce a moment
```

Options for `run`:

| Option | Default | Meaning |
|---|---|---|
| `--seeds` | `1..20` | Seeds to run: a range (`1..20`) or a list (`3,7,42`). |
| `--days` | `30` | In-game days to simulate per seed. |
| `--season` | off | Run a full season including The Flood, ignoring `--days`. |
| `--commands <file>` | none | A JSON file of timestamped commands (drops, director events) to apply, for testing items and events. |
| `--config <file>` | none | Overrides for tuning numbers, for trying a change without editing code. |
| `--out <dir>` | `reports/<timestamp>` | Where to write the report. `reports/` is not committed. |
| `--fail-fast` | off | Stop at the first failing seed. |
| `--json` | off | Print the summary as JSON on stdout (for scripts and CI). |
| `--season-hours <n>` | canon (120) | With `--season`: the length of the season in real hours, for short full-season runs while iterating. The Flood is its last 6 hours, or its second half if it is shorter than 12. |
| `--quick` | off | Skip the second run of each seed and the snapshot round trip, so `determinism` and `snapshot-roundtrip` are reported as skipped. For tuning, not for sign-off. |
| `--workers <n>` | three quarters of the processors | Seeds to run at once, each in its own worker thread. |
| `--size <n>` | canon (500) | Tiles per side, for smoke runs on a small world. Starting counts scale with the area. |

`replay` also takes `--commands`, `--config` and `--size`, so a moment from a run that used them can be reproduced.

Exit codes: `0` all checks passed, `1` at least one check failed, `2` the run crashed or the arguments were invalid.

## Output

In the report folder:

| File | Contents |
|---|---|
| `summary.json` | Per seed: pass or fail for each check, and the headline numbers. Also the config used and the code version. |
| `report.md` | The same in readable form, with the failing seeds first. |
| `seed-<n>.csv` | One row per in-game hour: population of each species, plants and fungi bearing food per species, average soil fertility, deaths by cause, births, weather (one letter per region, in canon order). |
| `seed-<n>.events.jsonl` | The notable events the simulation emitted, one JSON object per line: everything about the season, the weather, drops, colonies and the safety net, plus hunts, births and deaths that involve a Contender. |

`summary.json` and `report.md` also carry, per seed and per species: start, lowest, highest and final counts, births, deaths by cause, deaths before adulthood, kills made, hunt outcomes, each Contender's fate, and tick time by stage.

## Checks

A run passes when every check passes. Checks that say "in at least N% of seeds" are judged across the whole seed set; the others are judged per seed.

In a `--season` run the four balance checks (`no-early-extinction`, `population-bounds`, `predator-prey-ratio`, `flora-recovers`) are judged up to the tick The Flood begins. The finale is meant to empty the jungle; what it must leave is covered by `finale-has-contenders`.

| Check | Passes when | What a failure means |
|---|---|---|
| `determinism` | Running a seed twice (the second time in another worker thread) gives the same state hash at every checkpoint (every in-game day) and at the end. | A hidden input or unstable ordering in the code. A bug, not a tuning problem. |
| `snapshot-roundtrip` | Saving a snapshot mid-run, restoring it and continuing gives the same final hash as the uninterrupted run. | State is missing from the snapshot. A bug. |
| `no-early-extinction` | With no commands, no species is extinct before in-game day 30, in at least 90% of seeds. A species that the safety net had to send newcomers to (canon section 4) counts as extinct on that day. Skipped when `--commands` is given. | The food web is unbalanced. |
| `population-bounds` | Total fauna (the nine animal species; colonies are not counted) stays between 0.4× and 2.5× its starting count for the whole run, sampled every in-game hour. | Collapse or explosion: a missing limit or too little food. |
| `predator-prey-ratio` | The number of predators (jaguar, python, crocodile, harpy eagle) divided by the number of other animals stays between 0.02 and 0.25 after day 5. Skipped on runs of 5 days or less. | Predators are too efficient, or cannot find food. |
| `flora-recovers` | For each plant and fungus species, the number bearing food stays above 30% of what it was at the start, or returns above it within 5 in-game days of dipping below. (Which plant stands where is fixed for a season, so the count that grazing changes is the plants with food on them.) | Grazing outpaces regrowth. |
| `finale-has-contenders` | With `--season`: at least 2 Contenders are alive when The Flood begins, in at least 80% of seeds, and every season ends with exactly one winner. | Contenders die too early for the finale to matter, or the winner rule has a gap. |
| `tick-time` | 95% of ticks take under 20 ms and 99% under 50 ms, at canon population sizes on the reference machine. | A slow path, usually a loop over all creatures inside a per-creature step. |
| `energy-conservation` | Food energy entering the world (plant and grass growth, what insect colonies gather, drops, animals arriving from outside) minus energy leaving (metabolism, waste, decay) equals the change in energy stored in plants, grass, bodies, carcasses, landed drops and colonies. The harness adds up the stored energy itself from the state every in-game day and compares it with the engine's ledger; all of it is whole numbers, so the match is exact. | A rule creates or destroys food from nothing. |

## How it is used

- **By a person or Claude after a simulation change:** run the standard seeds before and after, then `diff` the two reports. The routine is in the `run-sim-harness` skill.
- **By the `sim-balancer` subagent:** as its only source of truth for tuning.
- **In continuous integration (later):** `run --seeds 1..8 --days 15 --json` on every change to `packages/sim` or the shared catalogs, and the full set nightly.

## Design constraints

- The harness imports only `@ecofight/sim` and `@ecofight/shared`. It must not need a database, network or environment variables.
- It measures tick time itself (it is outside the simulation, so it may use the real clock). The simulation never reads the clock.
- Seeds run independently, so they run in parallel worker threads. Tick times measured while several seeds share the machine are a little higher than a seed run alone.
- The engine is loaded from TypeScript by `tsx`; a worker thread does not inherit that loader, so `worker-boot.mjs` registers it before loading the worker.
