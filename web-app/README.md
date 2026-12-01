# web-app

The EcoFight code: a pnpm workspace in TypeScript.

**Status:** layout only. Each folder holds a `CLAUDE.md` describing what belongs there; the code is scaffolded in Phase 1 (see [the roadmap](../documentation/product/roadmap.md)).

## Layout

```
web-app/
├─ apps/
│  ├─ web/            @ecofight/web          Next.js site and the isometric spectator view
│  └─ game-server/    @ecofight/game-server  The authoritative server: simulation loop, sockets, ledger, narrator
├─ packages/
│  ├─ sim/            @ecofight/sim          The deterministic simulation engine (pure, no I/O)
│  ├─ shared/         @ecofight/shared       Catalogs, message schemas, shared types
│  └─ db/             @ecofight/db           Database schema, migrations, queries
└─ tools/
   └─ sim-harness/    @ecofight/sim-harness  Headless balance and determinism tester
```

What may import what:

| Package       | May import                 |
| ------------- | -------------------------- |
| `shared`      | nothing from the workspace |
| `sim`         | `shared`                   |
| `db`          | `shared`                   |
| `sim-harness` | `sim`, `shared`            |
| `game-server` | `sim`, `shared`, `db`      |
| `web`         | `shared`, `db` (read-only) |

How the pieces work together is in [architecture/overview.md](../documentation/architecture/overview.md). The technology choices are in [architecture/tech-stack.md](../documentation/architecture/tech-stack.md).

## Phase 1 scaffold, in order

Phase 1 builds the simulation and its harness first, with no server and no interface, because everything else depends on a jungle that stays alive.

1. Workspace root: `package.json`, `pnpm-workspace.yaml`, a shared `tsconfig.base.json` (strict), Biome config, Vitest. Pin exact versions at this point.
2. `packages/shared`: the catalogs from [canon](../documentation/canon.md) and the id types generated from them.
3. `packages/sim`: seeded random generator, world generation, the tick pipeline, creature needs and decisions, flora and fungi, events, snapshots.
4. `tools/sim-harness`: the tool described in [sim-harness-spec.md](../documentation/claude/harness/sim-harness-spec.md).
5. Tune until the harness passes on the standard seeds, and update canon with the tuned numbers.

`apps/game-server`, `apps/web` and `packages/db` follow in Phases 2 and 3.

## Commands (available once step 1 is done)

Run from the repo root:

```
pnpm -C web-app install
pnpm -C web-app typecheck
pnpm -C web-app test
pnpm -C web-app lint
pnpm -C web-app sim:harness run
```

Node 24 is pinned in the repo's `.node-version`.
