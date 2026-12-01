# tools/sim-harness (`@ecofight/sim-harness`)

The headless command-line tool that fast-forwards the simulation across seeds and checks the ecosystem's health. Imports only `@ecofight/sim` and `@ecofight/shared`; it needs no database, network or environment variables.

Specification: `documentation/claude/harness/sim-harness-spec.md`. Keep the spec and the tool in step, including check names and thresholds.

The harness itself may read the real clock to measure tick time. The simulation it runs may not.

@../../../documentation/claude/rules/simulation.md
