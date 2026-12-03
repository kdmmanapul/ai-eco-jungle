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

The engine exposes five functions from `packages/sim/src/index.ts`:

| Function | Purpose |
|---|---|
| `createWorld(config)` | Generates terrain, regions, flora and the starting populations from `config.seed`. Picks the 12 Contenders. |
| `step(world, commands, probe?)` | Advances exactly one tick, mutating `world` in place, and returns that tick's sim events. The optional `probe` is called as each stage begins (section 10). |
| `serialize(world)` / `deserialize(data)` | Snapshot and restore (section 9). |
| `hashWorld(world)` | A checksum of the whole state, used by determinism tests and stored with each snapshot. |

`step` mutates in place for speed. Callers must not hold references into the world across ticks or modify it; the game server reads it only to build network messages.

`world.meta.tick` is the last tick that has been simulated (0 for a new world). A call to `step` simulates tick `meta.tick + 1`, so a command meant for the next tick is stamped `applyAtTick: world.meta.tick + 1`. The clock starts at 08:00 on day 1.

`createWorld(config)` takes a `size` (default 500; small worlds are for tests), an optional `populationScale`, `seasonTicks`, and `tuning` overrides. Every tuning number lives in one object, `TUNING` in `@ecofight/shared`; the world keeps its own copy in `world.tuning`, so a snapshot carries the numbers it was run with.

## 3. World state layout

One plain object holds everything. Nothing lives in module-level variables, so several worlds can exist in one process (the harness relies on this).

| Part | Contents | Storage |
|---|---|---|
| `meta` | `schemaVersion`, `simVersion`, `seed`, `tick`, `nextEntityId`, `size`, season length and Flood start in ticks, the Flood's top level, starting counts | plain fields |
| `rng` | One PRNG state per stream (section 7) | four whole numbers per stream |
| `env` | Weather per region and when it ends, flood level, phase and timetable, active director events, heatwave and bloom end ticks, season end and winner | plain fields |
| `tiles` | 500 × 500 = 250,000 tiles: terrain, elevation 0–3, region, distance to water, flood order, soil fertility, the plant on the tile and the food on it, grass cover, blocked (landmark), distance to the last dry land | one typed array per field (`Uint8Array`, `Uint16Array`, `Uint32Array`), indexed `y * size + x` |
| `creatures` | Fauna: species, fixed-point position and velocity, heading, needs, traits, action, goal and target, activity, age, sex, parents, body mass, unborn young, status effects, Contender index | array of plain objects, ascending id |
| `colonies` | `ant-colony` and `bee-swarm`: one entity each with a position and a population number | array of plain objects, ascending id |
| `items` | Drops (in the air or landed) and carcasses, with the food energy left in them | array of plain objects, ascending id |
| `zones` | Smoke and hornet swarms left by drops | array of plain objects, ascending id |
| `contenders`, `landmarks` | The season's cast and the eight landmarks | arrays of plain objects |
| `pendingCommands` | Commands accepted but not yet due | array sorted by `(applyAtTick, seq)` |
| `census`, `ledger` | Live counts per species (and unborn young); every movement of food energy across the edge of the world | plain fields |
| `tuning` | The tuning numbers this world runs with | plain object |

**Flora lives in the tile arrays, not in an entity list.** A tile holds at most one plant or fungus: `tiles.flora` is its species (fixed for the season, so the ground can be sent to a browser once), `tiles.floraFood` the portions on it, `tiles.floraRegrowTick` when an eaten one is back. Where it stands inside its tile comes from `floraOffset(seed, tileIndex)` in `@ecofight/shared` and is not stored. About 48,000 plants cost three small arrays this way instead of 48,000 objects.

**Positions are fixed-point:** 256 units per tile, headings 0 to 1,023, needs in hundredths (0 to 10,000). Sine, cosine and the heading of a vector come from whole-number tables in `fixed.ts`.

**Flood order.** `tiles.floodKey` is 0 on water and `elevation × 60 + min(waterDist, 59)` on land. A tile is under water when its key is at or below `env.floodLevel`, so a whole elevation level goes under, nearest the water first, before the next begins.

### Entity storage: plain objects in id-ordered arrays (recommended)

Two options were considered:

- **Struct-of-arrays** (one typed array per field, e.g. `hunger: Float32Array`): the fastest layout and the cheapest to serialize, but every rule reads as index arithmetic, adding a field means touching allocation, growth and snapshot code, and mistakes are silent.
- **Plain entity objects** in dense arrays kept in ascending id order, with a derived id-to-slot table used only for lookup by id.

**Use plain objects for entities, typed arrays for the tile grid.** The canon starting population is about 3,300 creatures and 350 colonies. At that size the object layout is well inside the performance budget (section 10: 0.6 ms per tick measured), and it is far easier for people and coding agents to read, change and test. Every creature is built by one function (`blankCreature`) with its fields in one order, which keeps the JavaScript engine on its fast path. The tile grid is the opposite case: dense, fixed-size and numeric, so typed arrays are the natural fit there.

Revisit this only if the harness shows the average tick above the target in section 10, or if a later design multiplies the population by ten. Keeping all entity access behind small helper functions (`spawnCreature`, `removeCreature`, `forEachCreature`) keeps that change contained.

Rules that follow from the choice:

- Ids are integers from `meta.nextEntityId`, never reused within a season.
- Arrays stay in ascending id order: new entities are appended; removal compacts the array at the end of the tick, preserving order.
- Game logic iterates the arrays, never a lookup table and never object keys.
- A creature that dies stays in the array, with health 0, until the end of the tick, so nothing shifts under the loops.
- Derived data (the spatial grid, id look-ups, per-species tables worked out from the tuning) is kept per world in `runtime.ts`, outside the world object, and rebuilt on first use after a restore.

## 4. The tick pipeline

`step` runs these stages in this fixed order. Changing the order changes the world, so it is part of the engine's contract.

| # | Stage | What it does |
|---|---|---|
| 0 | **Apply commands** | Takes every command with `applyAtTick == tick`, in `seq` order, and applies it (section 8). |
| 1 | **Environment** | Advances the clock; updates day phase, weather per region, active director events, and the flood level during The Flood. |
| 2 | **Needs decay** | Every creature: hunger and thirst rise, energy falls with activity, fear decays, `mateUrge` rises in adults, health changes from starvation, dehydration, poison and resting. |
| 3 | **Perception** | For creatures due a decision this tick: collect what they can sense (food, water, threats, herd members, items) using the spatial index, limited by `perception`, the target's `stealth`, darkness and fog. |
| 4 | **Decision** | The same creatures score their actions with the utility AI (section 6) and set an action and target. |
| 5 | **Movement** | Every creature moves toward its target by its speed, subject to terrain cost and elevation; flyers ignore terrain cost. |
| 6 | **Interactions** | Resolves contact: attacks and kills, eating and drinking, item claims, mating, stings, poisoning. |
| 7 | **Births and deaths** | Spawns offspring (traits inherited with small mutation), removes the dead and leaves carcasses, updates Contender status and legacy points. |
| 8 | **Flora, fungi and soil** | Growth, fruiting cycles, seed spread, fungal spread on carcasses and litter, colony population changes, soil fertility. Runs for a rotating slice of tiles and plants each tick (section 10). |
| 9 | **Event emission** | Returns the tick's sim events and compacts entity arrays. |

Creatures decide 2 times per second, not 10. Each creature is due a decision when `(tick + id) % 5 == 0`, which spreads the work evenly across ticks. Needs are updated once a second, spread the same way, and a female thinks of mating once an in-game hour. A creature that is attacked, startled by smoke or lightning, or caught in a hornet swarm is sent running at that moment, without waiting for its turn.

Three details of how the stages are built:

- **The spatial index is rebuilt once, at the start of the tick**, from where everything stood at the end of the last one, because stages 0 to 2 already need it (a lightning strike, a mate search).
- **Perception and decision run back to back for each creature**, in id order, not as two passes over everyone. A creature therefore sees what its elders decided a moment ago, which is how alarm runs through a herd within a tick or two.
- **Movement notes contacts; interactions settle them.** When a creature reaches what it was after (prey, a plant, the bank, a carcass, a mate), stage 5 records the contact and stage 6 resolves all of them in id order.

## 5. Spatial partitioning

Neighbour queries ("what is within 6 tiles of me?") are the most frequent operation. Checking every creature against every other is quadratic, so the engine uses a **uniform bucket grid**:

- The 500 × 500 map is divided into 63 × 63 buckets of 8 × 8 tiles (about one creature per bucket at the starting population).
- At the start of each tick, creatures are sorted into their buckets by a counting sort, in ascending id order (so bucket contents are already in a stable order). Rebuilding from scratch is cheaper and simpler than incremental updates at this population. Colonies, which barely move, have a coarser grid of their own that is rebuilt only when one is added, removed or drifts.
- A query visits the buckets overlapping the search radius and filters by exact distance. With perception ranges up to 8 tiles, that is usually 3 × 3 buckets. One pass answers every question a decision has (nearest threat, bolting herd mate, nearest of its kind, nearest prey worth going for, a rival), so a creature scans its surroundings once.
- Flora does not move and needs no index: it is in the tile arrays, so "the nearest plant with food within 4 tiles" is a scan of 81 tiles.

"Nearest" always has a deterministic tie-break: buckets are visited in a fixed order, and a candidate replaces the current best only when it is strictly closer.

## 6. Utility AI

Every decision, a creature scores what it could do under each canon action (`forage`, `hunt`, `flee`, `drink`, `rest`, `mate`, `flock`, `wander`) and takes the highest. Scores are whole numbers; the weights are in the `ai` group of the tuning object.

- **Need curve.** Hunger and thirst score nothing below the species' onset (48 to 70 points), `needBaseScore` (150) at the onset, and rise with the square of the excess to `needMaxScore` (1,000) at 100. Thirst is weighted 25% above an equal hunger, because it kills sooner.
- **Opportunity.** A need only scores when there is something to do about it: a plant on the menu within reach that can be walked to, grass underfoot, a colony in range, a carcass, prey worth launching at. With nothing in reach, a hungry creature sets off in a straight line to look (still `forage`); an ambusher (python, crocodile) stays put instead until it is close to starving.
- **Fixed scores.** `flee` 1,500 scaled down by aggression; a wanted drop 700; a glowcap when hurt 650; resting after a sprint 600; a mate 350; sleep in the species' sleeping hours 140 (and it holds once asleep); following a parent 130; flocking 120; `wander` 100, so there is always something to do.
- **Traits and context.** Aggression lowers `flee` and raises `hunt`; perception and the target's stealth set what is noticed at all; night, fog, rain and storm shorten sight; a hunter's reach widens with its hunger.
- **Commitment bonus:** the action already under way gets +100 so creatures do not flip between two near-equal choices every half second. A plant being walked to is kept while it still has food.
- Ties are broken by the fixed order of the action list above: a candidate replaces the best so far only with a strictly higher score.

Two things sit outside the scores because they must not lose: rising flood water within a few levels of a land animal's tile sends it to high ground before anything else is considered, and a chase, once started, runs until the movement stage ends it (a strike, exhaustion, prey out of reach or up a tree).

### Worked example

A capybara with `hunger` 70, `thirst` 40, `energy` 100, grazing in daylight with grass under it and its herd nearby:

| Action | Calculation | Score |
|---|---|---|
| `forage` | hunger 70 against an onset of 48: 150 + 850 × (22 / 52)² | 302 (+100 commitment = 402) |
| `drink` | thirst 40 is below the onset of 62 | 0 |
| `rest` | not spent, not night | 0 |
| `flock` | already within a couple of tiles of the herd | 0 |
| `wander` | constant | 100 |
| `flee` | no hunter in sight | 0 |

It keeps grazing. Half a second later a jaguar starts a hunt 5 tiles away; the capybara can see 6:

| Action | Calculation | Score |
|---|---|---|
| `flee` | 1,500 × (150 − aggression 20) / 100 | 1,950 |
| `forage` | unchanged | 402 |

`flee` wins: it bolts away from the jaguar for 2.5 to 4.5 seconds, and its neighbors, seeing one of their own bolt, go the same way. The curves and weights were tuned with the harness and are recorded in canon section 4.

The scores of the last decision are not stored on the creature (they would be state to snapshot and hash for every animal). `decide.ts` is a function of the world and the creature, so the server can recompute them for the one creature a spectator is inspecting when the stat panel needs "why is it doing that?".

## 7. Determinism rules

These are enforced by review, by tests, and by the `sim-determinism-guard` hook that rejects forbidden calls in `packages/sim/**`.

1. **No ambient inputs.** No `Math.random`, `Date.now`, `new Date`, `performance.now`, no environment variables, no file, network or console I/O. Everything the engine knows arrives through `createWorld` and `step`.
2. **Seeded PRNG with named streams.** A small integer PRNG (`sfc32`) seeded from `WORLD_SEED`. Each subsystem gets its own stream derived from the seed and a stream name (`worldgen`, `decisions`, `interactions`, `life`, `flora`, `weather`, `drops`, `director`), so adding a random call to flora growth does not shift the numbers the hunt code sees. All stream states are part of the world state and therefore of every snapshot.
3. **Stable iteration order.** Iterate entity arrays in ascending id order. Never let logic depend on the iteration order of a `Map`, `Set` or object keys. Sort with an explicit comparator that ends in an id tie-break; never rely on sort stability across mixed keys.
4. **Integer or fixed-point math where results accumulate.** Positions are stored in fixed-point sub-tile units (integers), needs and scores as integers. Plain floating-point `+ − × ÷` and `Math.sqrt` are reproducible across machines, but `Math.sin`, `Math.pow`, `Math.exp` and friends can differ between JavaScript engine versions: use lookup tables or integer formulas instead.
5. **Fixed step.** One call to `step` is always exactly one tick. The engine never receives a "delta time".
6. **No hidden state.** Caches (the spatial index, flora index) must be rebuildable from the world state and must not change results. Restoring a snapshot and continuing must give the same hashes as never having stopped.

Tests that guard this: `determinism.test.ts` in `@ecofight/sim` runs the same seed twice and compares `hashWorld` at checkpoints, runs N ticks, serializes, deserializes, runs M more and compares with a straight run of N + M, and checks that the energy ledger balances; `sim-purity.test.ts` in the harness scans the engine's source for forbidden calls and imports.

## 8. External inputs: commands

Spectators and the director change the world only through commands. The engine never pulls input; the caller pushes it.

| Field | Meaning |
|---|---|
| `seq` | Sequence number assigned by the game server, strictly increasing |
| `applyAtTick` | The tick at whose start the command is applied; the server uses the next tick, `world.meta.tick + 1` |
| `type` | `place-drop`, `director-event`, `start-flood`, `rename-creature`, `set-contender-sponsor-flag` (list grows with features) |
| `payload` | Type-specific data, already validated by the game server |

Rules:

- Commands are applied only at stage 0 of the tick they are stamped for, in `seq` order. Nothing changes the world between ticks. A command may be handed to `step` early; it waits in `world.pendingCommands`, which is part of every snapshot. One handed over after its tick has passed is applied at the start of that `step` rather than lost.
- The game server validates and charges for a command **before** queueing it (limits, cooldowns, price). The engine assumes a command is legitimate, but still checks that its target exists and ignores it with a `command-rejected` event if not. The reasons are `unknown-creature`, `out-of-bounds` (a drop off the map), `flood-active` (a surge or a second Flood while one is running) and `no-room` (a migration with nowhere to arrive).
- The Flood starts by itself at `meta.floodStartTick`; `start-flood` brings it forward.
- Randomness caused by a command (the 10–30 second delivery delay of a drop) is drawn inside the engine from the `drops` stream, not by the server.
- The game server writes each command to the database before queueing it (see [data-model.md](data-model.md#sim_events)). A snapshot plus the commands logged after it reproduces the world exactly, which is how crash recovery works and how a production bug can be replayed locally.

## 9. Snapshot format and restore

`serialize(world)` returns a deep copy of the world: a single plain structure with no class instances, functions or cycles, sharing nothing with the world that goes on ticking.

| Section | Contents |
|---|---|
| Header | `schemaVersion` (layout of this structure), `simVersion` (rules version), `seed`, `tick`, `nextEntityId` |
| `rng` | All PRNG stream states |
| `env` | Weather, active events, flood level |
| `tiles` | The typed arrays, as binary |
| `creatures`, `colonies`, `items`, `zones`, `contenders`, `landmarks` | Entity arrays in id order |
| `census`, `ledger`, `tuning` | Live counts, the energy ledger, the tuning numbers |
| `pendingCommands` | Commands not yet applied |

The game server encodes it with msgpack, compresses it, and stores it in `world_snapshots` with the `hashWorld` checksum. Compression and storage are the server's job; the engine stays I/O-free.

Restore: `deserialize` checks `schemaVersion` and runs any registered upgrade steps (each step converts version `n` to `n + 1`); derived indexes are rebuilt on the first `step`. The caller compares `hashWorld` of the restored world with the checksum it stored. The typed arrays must come back as the same kinds of typed array they went out as. The first real layout is schema version 1, so there are no upgrade steps yet. **Every change to the world state layout must bump `schemaVersion` and add an upgrade step**, otherwise a deploy in the middle of a season cannot load the running world. A `simVersion` change (rules changed, layout did not) needs no upgrade step, but replaying old commands across it is no longer exact; the game server therefore snapshots on shutdown so a normal deploy has nothing to replay.

## 10. Performance budget

Live play is 10 ticks per second, so a tick has 100 ms of wall time. The budget leaves most of it free for the network, the database and garbage collection:

| Measure | Budget | Measured (Phase 1) |
|---|---|---|
| Hard ceiling per tick (live, p99) | under 20 ms | 99% of ticks under 0.94 ms and the slowest about 10 ms on a seed run alone; 99% under 8 ms when 14 seeds share the machine's 16 threads, and under 14 ms during The Flood, when the survivors crowd together. Above 20 ms the game server logs a warning; sustained breaches are an alert. |
| Target average per tick | under 1.5 ms at canon populations | 0.50 ms on the 500 × 500 world with about 3,700 animals (the populations settle a little above their starting counts); 1.05 ms when 14 seeds share the machine. This matters for the harness more than for live play: a season is 4,320,000 ticks. |
| Design population | up to 2.5× the canon starting fauna | Tick time grows roughly in step with the population; no stage is quadratic. |
| Snapshot serialize | under 20 ms, off the tick's critical path | Runs between ticks every 30 real seconds. |
| Allocation | no per-tick allocation in hot loops | The per-creature path reuses the runtime's scratch fields and typed arrays; a tick allocates its event list and little else. |

Measured with the harness (`sim:harness run --seeds 1 --days 5 --quick --workers 1`) on the development machine (AMD Ryzen 7 7800X3D, Node 23) on 2 December 2026. By stage, per tick: decisions 0.27 ms, movement 0.15 ms, needs 0.04 ms, the spatial index and commands 0.03 ms, flora and colonies 0.01 ms, the rest under 0.01 ms. A 30-in-game-day run of one seed (432,000 ticks) takes about 4 minutes of processor time, and about 10 minutes with the second run and the snapshot round trip; a full season is ten times that.

How the pipeline stays inside it: decisions are staggered (only one fifth of creatures per tick) and needs are updated once a second per creature; the spatial index bounds neighbour queries and one pass answers all of a decision's questions; flora, fungi and soil are processed in a rotating slice (each tile once per in-game hour) because they change slowly; colonies are single entities with a population number, updated every ten seconds, instead of thousands of insects.

The engine cannot read a clock, so per-stage timings come through the optional third argument of `step`: a `probe` function the engine calls with the stage's name as each stage begins, and once more with `"end"`. The caller reads its own clock inside it. The harness uses it for the numbers above; the game server can export them in logs.

## 11. How the harness uses the engine

`@ecofight/sim-harness` (`web-app/tools/sim-harness`) is a command-line tool with no database and no network. For each seed in a list it calls `createWorld`, then `step` in a tight loop for a number of in-game days or a whole season, optionally injecting a scripted set of commands (drops and director events from a JSON file), and records:

- population per species over time (CSV), extinctions with the in-game day they happened;
- predator/prey ratio, births and deaths by cause, Contender survival times and legacy points;
- average and worst tick time per stage;
- the final `hashWorld`, so two runs of the same seed can be compared.

It writes a balance report (JSON, Markdown and CSV) and exits non-zero when a threshold is broken, for example a species extinct before a configured in-game day or the predator/prey ratio outside its range. It also adds up the food energy stored in the world from the state itself and compares it with the engine's ledger, runs every seed a second time to compare hashes, and restores a mid-run snapshot to check it ends in the same state. Because worlds are independent objects, seeds run in parallel worker threads. A `--season-hours` option allows short full-season runs while iterating, and `--config` tries tuning changes without editing code. The full specification, thresholds and output format are in `documentation/claude/harness/sim-harness-spec.md`.

**Every change to simulation rules or tuning numbers gets a harness run before it is merged**, and the canon numbers are updated when tuning changes them.
