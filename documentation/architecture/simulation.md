# Simulation engine (`@ecofight/sim`)

`web-app/packages/sim` is the rule-based engine that makes the jungle live. It is a **pure, deterministic library**: it does no I/O, never calls `Math.random`, and never reads the wall clock. Given the same seed and the same inputs it produces the same world, tick for tick. The game server drives it in real time; the harness drives it as fast as the CPU allows.

All sizes, counts and rates here come from [canon.md](../canon.md). Game rules (what a jaguar eats, what an item does) are in [game-design.md](../product/game-design.md); this document is about how the engine is built.

## 1. Vocabulary

| Term | Meaning |
|---|---|
| **Tick** | One simulation step. 10 ticks = 1 real second when run live. The tick counter is the only clock the engine has. |
| **Simulation clock** | Time derived from the tick counter: 600 ticks = 1 in-game hour, 14,400 ticks = 1 in-game day, 36,000 ticks = 1 real hour of live play. A 120-hour season is 4,320,000 ticks. |
| **Command** | An external input (a drop, a director event) stamped with the tick at which it must be applied. |
| **Sim event** | A fact the engine reports about what happened in a tick (`creature-died`, `drop-claimed`). Output only; events never feed back into the engine. |
| **Seeded PRNG** | A pseudo-random number generator whose whole state is a few integers stored in the world. Same state, same numbers. |

## 2. Public surface

The engine exposes a handful of functions (exact names are settled in Phase 1):

| Function | Purpose |
|---|---|
| `createWorld(config)` | Generates terrain, regions, flora and the starting populations from `config.seed`. Picks the 12 Contenders. |
| `step(world, commands)` | Advances exactly one tick, mutating `world` in place, and returns that tick's sim events. |
| `serialize(world)` / `deserialize(data)` | Snapshot and restore (section 9). |
| `hashWorld(world)` | A checksum of the whole state, used by determinism tests and stored with each snapshot. |

`step` mutates in place for speed. Callers must not hold references into the world across ticks or modify it; the game server reads it only to build network messages.

## 3. World state layout

One plain object holds everything. Nothing lives in module-level variables, so several worlds can exist in one process (the harness relies on this).

| Part | Contents | Storage |
|---|---|---|
| `meta` | `schemaVersion`, `simVersion`, `seed`, `tick`, `nextEntityId`, season length in ticks | plain fields |
| `rng` | One PRNG state per stream (section 7) | small integer arrays |
| `env` | In-game day and hour (derived from `tick`), day phase, weather per region, flood level, active director events with end ticks | plain fields |
| `tiles` | 64 × 64 = 4,096 tiles: terrain id, elevation 0–3, region id, soil fertility, water depth, leaf litter | one typed array per field (`Uint8Array`, `Uint16Array`), indexed `y * 64 + x` |
| `creatures` | Fauna: species, position, needs, traits, current action and target, age, sex, parent ids, status effects, Contender flag and legacy points | array of plain objects, ascending id |
| `colonies` | `ant-colony` and `bee-swarm`: one entity each with a population number | array of plain objects, ascending id |
| `flora` | Trees, plants and fungi: species, tile, growth stage, fruit/berry stock | array of plain objects, ascending id |
| `items` | Incoming and landed drops, carcasses, temporary water sources | array of plain objects, ascending id |
| `pendingCommands` | Commands accepted but not yet due | array sorted by `(applyAtTick, seq)` |

### Entity storage: plain objects in id-ordered arrays (recommended)

Two options were considered:

- **Struct-of-arrays** (one typed array per field, e.g. `hunger: Float32Array`): the fastest layout and the cheapest to serialize, but every rule reads as index arithmetic, adding a field means touching allocation, growth and snapshot code, and mistakes are silent.
- **Plain entity objects** in dense arrays kept in ascending id order, with a `Map<id, entity>` used only for lookup by id.

**Use plain objects for entities, typed arrays for the tile grid.** The canon starting population is 189 creatures, 20 colonies and 790 plants and fungi, about 1,000 entities. At that size the object layout is well inside the performance budget (section 10), and it is far easier for people and coding agents to read, change and test. The tile grid is the opposite case: dense, fixed-size and numeric, so typed arrays are the natural fit there.

Revisit this only if the harness shows the average tick above the target in section 10, or if a later design multiplies the population by ten. Keeping all entity access behind small helper functions (`spawnCreature`, `removeCreature`, `forEachCreature`) keeps that change contained.

Rules that follow from the choice:

- Ids are integers from `meta.nextEntityId`, never reused within a season.
- Arrays stay in ascending id order: new entities are appended; removal compacts the array at the end of the tick, preserving order.
- Game logic iterates the arrays, never the lookup `Map` and never object keys.

## 4. The tick pipeline

`step` runs these stages in this fixed order. Changing the order changes the world, so it is part of the engine's contract.

| # | Stage | What it does |
|---|---|---|
| 0 | **Apply commands** | Takes every command with `applyAtTick == tick`, in `seq` order, and applies it (section 8). |
| 1 | **Environment** | Advances the clock; updates day phase, weather per region, active director events, and the flood level during The Flood. |
| 2 | **Needs decay** | Every creature: hunger and thirst rise, energy falls with activity, fear decays, `mateUrge` rises in adults, health changes from starvation, dehydration, poison and resting. |
| 3 | **Perception** | For creatures due a decision this tick: collect what they can sense (food, water, threats, mates, herd members, items) using the spatial index, limited by `perception`, the target's `stealth`, darkness and fog. |
| 4 | **Decision** | The same creatures score their actions with the utility AI (section 6) and set an action and target. |
| 5 | **Movement** | Every creature moves toward its target by its speed, subject to terrain cost and elevation; flyers ignore terrain cost. |
| 6 | **Interactions** | Resolves contact: attacks and kills, eating and drinking, item claims, mating, stings, poisoning. |
| 7 | **Births and deaths** | Spawns offspring (traits inherited with small mutation), removes the dead and leaves carcasses, updates Contender status and legacy points. |
| 8 | **Flora, fungi and soil** | Growth, fruiting cycles, seed spread, fungal spread on carcasses and litter, colony population changes, soil fertility. Runs for a rotating slice of tiles and plants each tick (section 10). |
| 9 | **Event emission** | Returns the tick's sim events and compacts entity arrays. |

Creatures decide 2 times per second, not 10. Each creature is due a decision when `(tick + id) % 5 == 0`, which spreads the work evenly across ticks. A creature that is attacked or startled is flagged and decides on the very next tick regardless.

## 5. Spatial partitioning

Neighbour queries ("what is within 6 tiles of me?") are the most frequent operation. Checking every creature against every other is quadratic, so the engine uses a **uniform bucket grid**:

- The 64 × 64 map is divided into 16 × 16 buckets of 4 × 4 tiles.
- At the start of perception each tick, mobile entities are inserted into their bucket in ascending id order (so bucket contents are already in a stable order). Rebuilding from scratch is cheaper and simpler than incremental updates at this population.
- A query visits the buckets overlapping the search radius and filters by exact distance. With perception ranges up to 8 tiles, that is at most 5 × 5 buckets.
- Flora does not move: it is indexed per tile once, and updated only when a plant spawns or dies.

Query results are always returned sorted by `(distance, id)`, so "nearest" has a deterministic tie-break.

## 6. Utility AI

Every decision, a creature computes a **score** for each canon action (`forage`, `hunt`, `flee`, `drink`, `rest`, `mate`, `flock`, `wander`) and takes the highest. A score is a product of a few factors, each scaled 0–1000 (integers, see section 7):

`score(action) = needCurve(need) × opportunity(perceived targets) × speciesWeight(action) × context(day phase, weather)`

- **Need curve** turns a need (0–100) into urgency. Most are quadratic, so a need of 90 matters much more than twice a need of 45.
- **Opportunity** is how good the best perceived target is (distance, amount, risk). No target means zero, except `wander`, which has a small constant score so there is always something to do.
- **Species weight** and **context** come from the catalog: jaguars weight `hunt` up at night; capybaras weight `flock` up always.
- **Commitment bonus:** the current action gets +100 so creatures do not flip between two near-equal choices every half second.
- Ties are broken by the fixed order of the action list above.

### Worked example

A capybara with `hunger` 70, `thirst` 40, `energy` 55, `fear` 10, grazing in daylight with grass next to it and its herd nearby:

| Action | Calculation | Score |
|---|---|---|
| `forage` | hunger 0.70² = 0.49 × grass adjacent 0.9 | 441 (+100 commitment = 541) |
| `drink` | thirst 0.40² = 0.16 × water in range 1.0 | 160 |
| `rest` | (1 − 0.55)² = 0.20 × daytime factor 0.5 | 101 |
| `flock` | herd weight, already near the herd | 300 |
| `flee` | fear 0.10 × no threat perceived 0 | 0 |

It keeps foraging. Half a second later a jaguar comes within 5 tiles and is perceived; `fear` jumps to 85:

| Action | Calculation | Score |
|---|---|---|
| `flee` | fear 0.85 × threat proximity 1.0 × herbivore flee weight 1.2 | 1,020 |
| `forage` | unchanged | 541 |

`flee` wins and the target becomes the tile that maximises distance from the jaguar (water is preferred: capybaras swim). The numbers are illustrative; the real curves and weights are tuned with the harness and stored in the species catalog in `@ecofight/shared`.

The score table of the last decision is kept on the creature, so the client can show "why is it doing that?" in the stat panel.

## 7. Determinism rules

These are enforced by review, by tests, and by the `sim-determinism-guard` hook that rejects forbidden calls in `packages/sim/**`.

1. **No ambient inputs.** No `Math.random`, `Date.now`, `new Date`, `performance.now`, no environment variables, no file, network or console I/O. Everything the engine knows arrives through `createWorld` and `step`.
2. **Seeded PRNG with named streams.** A small integer PRNG (for example `sfc32`) seeded from `WORLD_SEED`. Each subsystem gets its own stream derived from the seed and a stream name (`worldgen`, `decisions`, `interactions`, `flora`, `weather`, `drops`), so adding a random call to flora growth does not shift the numbers the hunt code sees. All stream states are part of the world state and therefore of every snapshot.
3. **Stable iteration order.** Iterate entity arrays in ascending id order. Never let logic depend on the iteration order of a `Map`, `Set` or object keys. Sort with an explicit comparator that ends in an id tie-break; never rely on sort stability across mixed keys.
4. **Integer or fixed-point math where results accumulate.** Positions are stored in fixed-point sub-tile units (integers), needs and scores as integers. Plain floating-point `+ − × ÷` and `Math.sqrt` are reproducible across machines, but `Math.sin`, `Math.pow`, `Math.exp` and friends can differ between JavaScript engine versions: use lookup tables or integer formulas instead.
5. **Fixed step.** One call to `step` is always exactly one tick. The engine never receives a "delta time".
6. **No hidden state.** Caches (the spatial index, flora index) must be rebuildable from the world state and must not change results. Restoring a snapshot and continuing must give the same hashes as never having stopped.

Tests in `@ecofight/sim` that guard this: run the same seed twice and compare `hashWorld` every 1,000 ticks; run N ticks, serialize, deserialize, run M more, and compare with a straight run of N + M.

## 8. External inputs: commands

Spectators and the director change the world only through commands. The engine never pulls input; the caller pushes it.

| Field | Meaning |
|---|---|
| `seq` | Sequence number assigned by the game server, strictly increasing |
| `applyAtTick` | The tick at whose start the command is applied; the server uses the next tick |
| `type` | `place-drop`, `director-event`, `start-flood`, `rename-creature`, `set-contender-sponsor-flag` (list grows with features) |
| `payload` | Type-specific data, already validated by the game server |

Rules:

- Commands are applied only at stage 0 of the tick they are stamped for, in `seq` order. Nothing changes the world between ticks.
- The game server validates and charges for a command **before** queueing it (limits, cooldowns, price). The engine assumes a command is legitimate, but still checks that its target exists and ignores it with a `command-rejected` event if not.
- Randomness caused by a command (the 10–30 second delivery delay of a drop) is drawn inside the engine from the `drops` stream, not by the server.
- The game server writes each command to the database before queueing it (see [data-model.md](data-model.md#sim_events)). A snapshot plus the commands logged after it reproduces the world exactly, which is how crash recovery works and how a production bug can be replayed locally.

## 9. Snapshot format and restore

`serialize(world)` returns a single plain structure with no class instances, functions or cycles:

| Section | Contents |
|---|---|
| Header | `schemaVersion` (layout of this structure), `simVersion` (rules version), `seed`, `tick`, `nextEntityId` |
| `rng` | All PRNG stream states |
| `env` | Weather, active events, flood level |
| `tiles` | The typed arrays, as binary |
| `creatures`, `colonies`, `flora`, `items` | Entity arrays in id order |
| `pendingCommands` | Commands not yet applied |

The game server encodes it with msgpack, compresses it, and stores it in `world_snapshots` with the `hashWorld` checksum. Compression and storage are the server's job; the engine stays I/O-free.

Restore: `deserialize` checks `schemaVersion`, runs any registered upgrade steps (each step converts version `n` to `n + 1`), rebuilds derived indexes, and verifies the checksum. **Every change to the world state layout must bump `schemaVersion` and add an upgrade step**, otherwise a deploy in the middle of a season cannot load the running world. A `simVersion` change (rules changed, layout did not) needs no upgrade step, but replaying old commands across it is no longer exact; the game server therefore snapshots on shutdown so a normal deploy has nothing to replay.

## 10. Performance budget

Live play is 10 ticks per second, so a tick has 100 ms of wall time. The budget leaves most of it free for the network, the database and garbage collection:

| Measure | Budget | Notes |
|---|---|---|
| Hard ceiling per tick (live, p99) | under 20 ms | Above this the game server logs a warning; sustained breaches are an alert. |
| Target average per tick | under 1 ms at canon starting populations | Not for live play, but for the harness: a season is 4,320,000 ticks, so 1 ms per tick is already 72 minutes per season per seed. |
| Design population | up to 3× the canon starting fauna (about 600 creatures) and 2× flora | The budget must hold here, since booms happen. |
| Snapshot serialize | under 20 ms, off the tick's critical path | Runs between ticks every 30 real seconds. |
| Allocation | no per-tick allocation in hot loops | Reuse scratch arrays for query results; avoid creating closures per creature. |

How the pipeline stays inside it: decisions are staggered (only one fifth of creatures per tick); the spatial index bounds neighbour queries; flora, fungi and soil are processed in a rotating slice (each plant about once per in-game hour) because they change slowly; colonies are single entities with a population number instead of thousands of insects.

The engine exposes per-stage timings through an optional callback supplied by the caller (the engine itself cannot read a clock). The game server exports them in logs; the harness prints them.

## 11. How the harness uses the engine

`@ecofight/sim-harness` (`web-app/tools/sim-harness`) is a command-line tool with no database and no network. For each seed in a list it calls `createWorld`, then `step` in a tight loop for a whole season, optionally injecting a scripted set of commands (a "typical spectator" profile of drops and director events), and records:

- population per species over time (CSV), extinctions with the in-game day they happened;
- predator/prey ratio, births and deaths by cause, Contender survival times and legacy points;
- average and worst tick time per stage;
- the final `hashWorld`, so two runs of the same seed can be compared.

It writes a balance report (JSON and CSV) and exits non-zero when a threshold is broken, for example a species extinct before a configured in-game day or the predator/prey ratio outside its range. Because worlds are independent objects, seeds run in parallel worker threads. A `--season-hours` option allows short runs while iterating. The full specification, thresholds and output format are in `documentation/claude/harness/sim-harness-spec.md`.

**Every change to simulation rules or tuning numbers gets a harness run before it is merged**, and the canon numbers are updated when tuning changes them.
