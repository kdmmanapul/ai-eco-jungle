---
name: run-sim-harness
description: Run the headless EcoFight simulation harness and read its balance report. Use after changing simulation rules or tuning numbers, when asked whether the ecosystem is balanced or stable, or to reproduce a simulation bug from a seed.
---

# Run the simulation harness

The harness fast-forwards the jungle without a server or a browser, across several seeds, and checks that the ecosystem stays alive. Its full specification (commands, flags, output files, checks and thresholds) is in `documentation/claude/harness/sim-harness-spec.md`. Read that file first; it is the source of truth and this page is only the routine.

If `web-app/tools/sim-harness` has no code yet, the harness has not been built (it is a Phase 1 deliverable). Say so. Do not substitute an ad-hoc script and present its output as a harness result.

## Routine

1. **Baseline.** Before changing anything, run the standard seed set and keep the report folder.
2. **Change.** Make your change.
3. **Compare.** Run the same seeds again and compare with the baseline.
4. **Widen.** If it passes, run a second seed set so the result is not fitted to the first.

## Reading the report

Start with the summary, then open the population curves for any seed that failed.

- Look for the **first** thing that went wrong in a failing seed. Later failures are usually consequences.
- An extinction of prey shortly followed by a predator crash means the predator is too efficient or the prey breeds too slowly.
- Plants that never recover mean grazing pressure is too high or regrowth too slow.
- A population that only ever grows means a missing limit (food, space, predators).
- A failed determinism or snapshot check is a bug in the code, not a tuning problem. Fix it before looking at anything else.
- Slow ticks: check for a loop over all creatures inside a per-creature step.

## Reproducing a bug

A seed and a tick number identify a moment exactly. Run that seed to that tick, dump the state, and step forward one tick at a time.

## Reporting

Say which seeds and how many in-game days you ran, which checks passed and failed, and the before and after numbers for anything that moved. If you could not run the harness, say that and why.
