# Simulation harness specification

The harness is a headless command-line tool at `web-app/tools/sim-harness` (package `@ecofight/sim-harness`). It runs the simulation from `packages/sim` with no server, database or browser, as fast as the machine allows, across several seeds, and checks that the ecosystem stays healthy.

**Status:** specification only. The tool is built in Phase 1 together with the simulation. Thresholds below are starting values and get tuned then; when they change, change them here.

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

Exit codes: `0` all checks passed, `1` at least one check failed, `2` the run crashed or the arguments were invalid.

## Output

In the report folder:

| File | Contents |
|---|---|
| `summary.json` | Per seed: pass or fail for each check, and the headline numbers. Also the config used and the code version. |
| `report.md` | The same in readable form, with the failing seeds first. |
| `seed-<n>.csv` | One row per in-game hour: population of each species, plant and fungus counts, average soil fertility, deaths by cause, births, weather. |
| `seed-<n>.events.jsonl` | The notable events the simulation emitted, one JSON object per line. |

## Checks

A run passes when every check passes. Checks that say "in at least N% of seeds" are judged across the whole seed set; the others are judged per seed.

| Check | Passes when | What a failure means |
|---|---|---|
| `determinism` | Running a seed twice gives the same state hash at every checkpoint (every in-game day) and at the end. | A hidden input or unstable ordering in the code. A bug, not a tuning problem. |
| `snapshot-roundtrip` | Saving a snapshot mid-run, restoring it and continuing gives the same final hash as the uninterrupted run. | State is missing from the snapshot. A bug. |
| `no-early-extinction` | With no commands, no species is extinct before in-game day 30, in at least 90% of seeds. | The food web is unbalanced. |
| `population-bounds` | Total fauna stays between 0.4× and 2.5× its starting count for the whole run. | Collapse or explosion: a missing limit or too little food. |
| `predator-prey-ratio` | The number of predators divided by the number of prey animals stays between 0.02 and 0.25 after day 5. | Predators are too efficient, or cannot find food. |
| `flora-recovers` | Each plant and fungus species stays above 30% of its starting count, or returns above it within 5 in-game days of dipping below. | Grazing outpaces regrowth. |
| `finale-has-contenders` | With `--season`: at least 2 Contenders are alive when The Flood begins, in at least 80% of seeds, and every season ends with exactly one winner. | Contenders die too early for the finale to matter, or the winner rule has a gap. |
| `tick-time` | 95% of ticks take under 20 ms and 99% under 50 ms, at canon population sizes on the reference machine. | A slow path, usually a loop over all creatures inside a per-creature step. |
| `energy-conservation` | Food energy entering the world (plant growth, drops) minus energy leaving (metabolism, decay) matches the change in stored energy, within rounding. | A rule creates or destroys food from nothing. |

## How it is used

- **By a person or Claude after a simulation change:** run the standard seeds before and after, then `diff` the two reports. The routine is in the `run-sim-harness` skill.
- **By the `sim-balancer` subagent:** as its only source of truth for tuning.
- **In continuous integration (later):** `run --seeds 1..8 --days 15 --json` on every change to `packages/sim` or the shared catalogs, and the full set nightly.

## Design constraints

- The harness imports only `@ecofight/sim` and `@ecofight/shared`. It must not need a database, network or environment variables.
- It measures tick time itself (it is outside the simulation, so it may use the real clock). The simulation never reads the clock.
- Seeds run independently, so they can run in parallel worker threads.
