# Simulation rules (`packages/sim`)

The simulation is a pure function of its seed and its inputs: the same seed and the same commands always produce the same world. Four things depend on that:

- **Predictions are fair.** A market settles on what the simulation did, and a replay proves it.
- **The harness means something.** A balance run on seed 7 can be repeated after a change and compared.
- **Crash recovery works.** A restored snapshot continues exactly as the lost process would have.
- **Bugs can be reproduced.** A seed and a tick number are a complete bug report.

Full design: `documentation/architecture/simulation.md`.

## No hidden inputs

Inside `packages/sim` (tests excepted), do not use:

- `Math.random`, `crypto.randomUUID`, `crypto.getRandomValues`: use the seeded generator from the world context.
- `Date.now`, `new Date`, `performance.now`: the tick counter is the only clock. Convert ticks to in-game time with the constants from canon.
- `setTimeout`, `setInterval`, promises, `async`: a tick is synchronous.
- `process.env`, the file system, the network, the database, logging in the tick path.

A hook (`sim-determinism-guard`) rejects edits that add the first group of calls. If a line truly needs one (a benchmark helper, for example), end it with `// determinism-ok: <reason>`.

## Randomness

- One seed per season. Each subsystem (world generation, fauna decisions, flora growth, weather, drop scatter) gets its own generator derived from that seed, so adding a random call in one subsystem does not shift the results of another.
- Never create a generator from anything but the seed and a fixed label.

## Order and numbers

- Iterate entities in a fixed order (by numeric id). When sorting, break ties by id.
- Do not let results depend on the iteration order of an object's keys or of a `Set` that has had deletions and re-insertions.
- Movement and placement are free, not tile by tile: creatures, plants and drops have continuous positions and creatures steer smoothly in any direction. Tiles only describe the ground. Store positions as fixed-point integers (fractions of a tile) so they stay reproducible.
- Keep other state that feeds decisions in integers where practical (needs 0–100, tick counts). Avoid `Math.sin`, `Math.cos`, `Math.pow`, `Math.exp` and `Math.log` in code that changes state: their last digits can differ between engine versions. Use a lookup table or integer math.

## State

- World state is plain serialisable data: numbers, strings, arrays and plain objects. No class instances with methods, no closures, no `Map` or `Set` at the top level of a snapshot.
- Snapshots carry a `schemaVersion`. A change to the state shape bumps it and adds a migration from the previous version.
- Tuning numbers come from the config objects that mirror canon. No unexplained literals in rule logic.

## Inputs and outputs

- Outside influence enters only as **commands** (a drop lands, a director event starts), each stamped with the tick it applies on, and applied at the start of that tick in a fixed order.
- The simulation emits **typed events** (`creature-died`, `drop-claimed`, …) with ids and numbers. It never formats text; the narrator and the UI do that.

## Performance

- The budget is 20 ms per tick at canon population sizes (10 ticks per second with headroom).
- Neighbor queries go through the spatial grid. No loops over all creatures for each creature.
- Avoid allocating in the per-creature path: reuse scratch arrays and objects.

## Ecology sanity

- Food energy enters the world only through declared sources: plant growth and drops. It leaves through metabolism and decay. If a change makes energy appear from nowhere, populations will explode a few in-game days later; check for it.
- Every death has a recorded cause (`starved`, `dehydrated`, `killed`, `poisoned`, `drowned`, `old-age`). Spectators and the narrator rely on it.

## Testing a change

1. Unit tests with fixed seeds for the rule you touched.
2. The determinism test: the same seed run twice ends with the same state hash.
3. The harness (`pnpm -C web-app sim:harness`) across the standard seed set. Report extinctions, population ranges and tick time before and after your change.
